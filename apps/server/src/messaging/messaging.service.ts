import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SOCKET_EVENTS, type IncomingEnvelope, type SendResult } from '@connect/protocol';
import type { z } from 'zod';
import type { SendMessageSchema } from '@connect/protocol';
import { CONFIG, type Config } from '../config';
import { DB, type Db } from '../db/db';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import type { AccessClaims } from '../auth/tokens';
import { RealtimeBus } from './realtime';
import { PushService } from '../push/push';

type Send = z.output<typeof SendMessageSchema>;

type EnvelopeRow = {
  id: string;
  message_id: string;
  sender_user_id: string;
  sender_device_id: string;
  type: number;
  body: string;
  priority: 'normal' | 'emergency' | 'silent';
  created_at: Date;
  recipient_device_id?: string;
};

const toIncoming = (r: EnvelopeRow): IncomingEnvelope => ({
  id: r.id,
  messageId: r.message_id,
  senderUserId: r.sender_user_id,
  senderDeviceId: r.sender_device_id,
  type: r.type as 1 | 3,
  body: r.body,
  priority: r.priority,
  serverTimestamp: new Date(r.created_at).getTime(),
});

const MAX_SCHEDULE_MS = 366 * 24 * 3600 * 1000;

/**
 * Store-and-forward relay for Signal ciphertext. The server routes opaque
 * per-device envelopes; it cannot read them. An envelope is kept until the
 * recipient device acknowledges it, until it expires, or (scheduled messages)
 * held back until its delivery time.
 */
@Injectable()
export class MessagingService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Messaging');
  private sweeper?: NodeJS.Timeout;
  private scheduler?: NodeJS.Timeout;

  constructor(
    @Inject(CONFIG) private cfg: Config,
    @Inject(DB) private db: Db,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
    @Inject(RealtimeBus) private bus: RealtimeBus,
    @Inject(PushService) private push: PushService,
  ) {}

  onModuleInit() {
    this.sweeper = setInterval(() => void this.sweep(), 10 * 60 * 1000);
    this.sweeper.unref();
    this.scheduler = setInterval(() => void this.releaseDue(), 1000);
    this.scheduler.unref();
  }
  onModuleDestroy() {
    clearInterval(this.sweeper);
    clearInterval(this.scheduler);
  }

  async send(from: AccessClaims, msg: Send): Promise<SendResult> {
    const { count } = await this.kv.incr(`send:${from.deviceId}`, 60);
    if (count > 600) return { ok: false, error: 'rate_limited', message: 'You are sending messages too quickly.' };
    if (msg.deliverAt && (msg.deliverAt < Date.now() - 60_000 || msg.deliverAt > Date.now() + MAX_SCHEDULE_MS)) {
      return { ok: false, error: 'invalid_schedule', message: 'Messages can be scheduled up to one year ahead.' };
    }

    // Who must receive this: the 1:1 recipient or every group member, plus the sender's other devices.
    // One query (the database is a network trip away, so every query saved is delivery time saved): each member of
    // the audience with their devices, and whether they accept messages from the sender.
    const { rows: people } = await this.db.query<{ user_id: string; id: string | null; muted: boolean }>(
      `SELECT u.id AS user_id, d.id,
              (u.id <> $1 AND (EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = u.id AND b.blocked_user_id = $1)
                OR (u.privacy->>'whoCanContact' = 'nobody' AND $3::uuid IS NULL))) AS muted
         FROM users u LEFT JOIN devices d ON d.user_id = u.id AND d.revoked_at IS NULL AND d.id <> $2
        WHERE CASE WHEN $3::uuid IS NULL THEN u.id = $1 OR u.id = $4::uuid
                   ELSE u.id IN (SELECT user_id FROM group_members WHERE group_id = $3::uuid) END`,
      [from.userId, from.deviceId, msg.groupId ?? null, msg.recipientUserId ?? null],
    );
    if (msg.groupId) {
      if (!people.some((r) => r.user_id === from.userId)) return { ok: false, error: 'not_a_member', message: 'You are no longer a member of this group.' };
    } else if (!people.some((r) => r.user_id === msg.recipientUserId)) return { ok: false, error: 'recipient_not_found', message: 'This user is no longer on CONNECT.' };
    const devs = people.filter((r): r is typeof r & { id: string } => !!r.id);
    const required = new Map(devs.map((d) => [d.id, d.user_id]));
    const provided = new Set(msg.envelopes.map((e) => e.deviceId));
    const missingDevices = [...required.keys()].filter((id) => !provided.has(id));
    const extraDevices = [...provided].filter((id) => !required.has(id));
    if (missingDevices.length || extraDevices.length || provided.size !== msg.envelopes.length) {
      const missingByUser: Record<string, string[]> = {};
      for (const id of missingDevices) (missingByUser[required.get(id)!] ??= []).push(id);
      return { ok: false, error: 'mismatched_devices', missingDevices, extraDevices, missingByUser };
    }

    // Recipients who blocked the sender (or accept no contact) silently get nothing; the block is not revealed.
    const muted = new Set(people.filter((r) => r.muted).map((r) => r.user_id));

    const now = new Date();
    const deliverAt = msg.deliverAt && msg.deliverAt > now.getTime() + 1000 ? new Date(msg.deliverAt) : null;
    const expiresAt = msg.ttlSec
      ? new Date(now.getTime() + msg.ttlSec * 1000)
      : new Date((deliverAt ?? now).getTime() + this.cfg.ENVELOPE_TTL_DAYS * 86_400_000);

    const rows = msg.envelopes
      .filter((e) => !muted.has(required.get(e.deviceId)!))
      .map((e) => {
        const owner = required.get(e.deviceId)!;
        // The sender's own devices see a scheduled message immediately (so it can be shown and cancelled).
        const held = !!deliverAt && owner !== from.userId;
        return {
          id: randomUUID(),
          recipient_device_id: e.deviceId,
          recipient_user_id: owner,
          message_id: msg.messageId,
          sender_user_id: from.userId,
          sender_device_id: from.deviceId,
          type: e.type,
          body: e.body,
          priority: msg.priority,
          created_at: held ? deliverAt! : now,
          held,
        };
      });
    // Remembering the message id and storing its envelopes is one statement: it happens completely or not at all.
    const { rows: stored } = await this.db.query<{ fresh: number }>(
      `WITH d AS (INSERT INTO message_dedup (sender_device_id, message_id) VALUES ($1::uuid,$2::uuid) ON CONFLICT DO NOTHING RETURNING message_id),
            e AS (INSERT INTO envelopes (id, recipient_device_id, recipient_user_id, sender_user_id, sender_device_id, message_id, type, body, priority, created_at, expires_at, deliver_at, group_id)
                  SELECT x.id, x.device, x.owner, $3::uuid, $1::uuid, $2::uuid, x.type, x.body, $4::text, $5::timestamptz, $6::timestamptz, CASE WHEN x.held THEN $7::timestamptz END, $8::uuid
                    FROM jsonb_to_recordset($9::jsonb) AS x(id uuid, device uuid, owner uuid, type smallint, body text, held boolean)
                   WHERE EXISTS (SELECT 1 FROM d)
                  RETURNING 1)
       SELECT (SELECT count(*)::int FROM d) AS fresh`,
      [from.deviceId, msg.messageId, from.userId, msg.priority, now, expiresAt, deliverAt, msg.groupId ?? null, JSON.stringify(rows.map((r) => ({ id: r.id, device: r.recipient_device_id, owner: r.recipient_user_id, type: r.type, body: r.body, held: r.held })))],
    );
    if (!stored[0]?.fresh) return { ok: true, serverTimestamp: now.getTime(), duplicate: true };
    const inserted = rows;
    for (const row of inserted) if (!row.held) this.bus.toDevice(row.recipient_device_id, SOCKET_EVENTS.envelope, toIncoming(row));
    // Short-lived traffic other than calls (ttl) is not worth waking a device for; calls are.
    const wake = inserted.filter((r) => !r.held && r.sender_user_id !== required.get(r.recipient_device_id)).map((r) => r.recipient_device_id);
    if (msg.priority !== 'silent') void this.push.wake(wake, msg.priority === 'emergency', msg.ttlSec ? 'call' : undefined, msg.messageId);
    return { ok: true, serverTimestamp: now.getTime() };
  }

  /** Cancels a scheduled message that has not been released yet. Returns how many envelopes were withdrawn. */
  async cancel(from: AccessClaims, messageId: string) {
    const { rows } = await this.db.query(
      'DELETE FROM envelopes WHERE sender_device_id = $1 AND message_id = $2 AND deliver_at IS NOT NULL AND deliver_at > now() RETURNING id',
      [from.deviceId, messageId],
    );
    return rows.length;
  }

  /** Pushes scheduled envelopes whose time has come to connected devices. */
  private async releaseDue() {
    try {
      const { rows } = await this.db.query<EnvelopeRow & { recipient_device_id: string }>(
        `UPDATE envelopes SET deliver_at = NULL, created_at = now() WHERE id IN (SELECT id FROM envelopes WHERE deliver_at IS NOT NULL AND deliver_at <= now() LIMIT 500)
         RETURNING id, recipient_device_id, message_id, sender_user_id, sender_device_id, type, body, priority, created_at`,
      );
      for (const r of rows) this.bus.toDevice(r.recipient_device_id, SOCKET_EVENTS.envelope, toIncoming(r));
      const due = new Map<string, string[]>();
      for (const r of rows) if (r.priority !== 'silent') due.set(r.message_id, [...(due.get(r.message_id) ?? []), r.recipient_device_id]);
      for (const [messageId, devices] of due) void this.push.wake(devices, false, undefined, messageId);
    } catch (e) {
      this.log.error(`Scheduler failed: ${(e as Error).message}`);
    }
  }

  /** Queued envelopes for a device, emergency traffic first. Scheduled ones are held back until due. */
  async pending(deviceId: string, limit = 500, olderThanSec = 0): Promise<IncomingEnvelope[]> {
    const { rows } = await this.db.query<EnvelopeRow>(
      `SELECT id, message_id, sender_user_id, sender_device_id, type, body, priority, created_at FROM envelopes
        WHERE recipient_device_id = $1 AND expires_at > now() AND (deliver_at IS NULL OR deliver_at <= now())
          AND ($3::int = 0 OR created_at < now() - make_interval(secs => $3::int))
        ORDER BY (priority = 'emergency') DESC, created_at ASC LIMIT $2`,
      [deviceId, limit, olderThanSec],
    );
    return rows.map(toIncoming);
  }

  /** Deletes acknowledged envelopes and emits "delivered" receipts to the senders. */
  async ack(me: AccessClaims, envelopeIds: string[]) {
    if (!envelopeIds.length) return 0;
    const { rows } = await this.db.query<{ message_id: string; sender_user_id: string }>(
      'DELETE FROM envelopes WHERE recipient_device_id = $1 AND id = ANY($2::uuid[]) RETURNING message_id, sender_user_id',
      [me.deviceId, envelopeIds],
    );
    const bySender = new Map<string, string[]>();
    for (const r of rows) {
      if (r.sender_user_id === me.userId) continue; // own-device sync copies need no receipt
      bySender.set(r.sender_user_id, [...(bySender.get(r.sender_user_id) ?? []), r.message_id]);
    }
    for (const [sender, messageIds] of bySender) await this.relayReceipt(sender, { messageIds, fromUserId: me.userId, status: 'delivered', at: Date.now() });
    return rows.length;
  }

  /**
   * Sends a receipt to every device of `toUserId` right away, and also queues it per device: a phone whose
   * app was in the background (socket asleep) gets it the moment it reconnects, so all devices show the same ticks.
   */
  async relayReceipt(toUserId: string, payload: { messageIds: string[]; fromUserId: string; status: 'delivered' | 'read'; at: number }) {
    this.bus.toUser(toUserId, SOCKET_EVENTS.receipt, payload);
    await this.db.query(
      `INSERT INTO receipt_queue (device_id, payload) SELECT id, $2::jsonb FROM devices WHERE user_id = $1 AND revoked_at IS NULL`,
      [toUserId, JSON.stringify(payload)],
    );
  }

  /** Receipts queued for this device (oldest first); they are removed as they are handed over. */
  async pendingReceipts(deviceId: string) {
    const { rows } = await this.db.query<{ payload: unknown }>('DELETE FROM receipt_queue WHERE device_id = $1 RETURNING id, payload', [deviceId]);
    return (rows as { id: string; payload: unknown }[]).sort((a, b) => Number(a.id) - Number(b.id)).map((r) => r.payload);
  }

  /** Messages read on one of the user's devices: the others clear them at once (open apps by socket, closed ones by push). */
  async seen(me: AccessClaims, messageIds: string[]) {
    this.bus.toUser(me.userId, SOCKET_EVENTS.seen, { messageIds }, me.deviceId);
    void this.push.clear(me.userId, me.deviceId, messageIds);
  }

  async isBlocked(owner: string, other: string) {
    const { rows } = await this.db.query('SELECT 1 FROM blocks WHERE user_id = $1 AND blocked_user_id = $2', [owner, other]);
    return rows.length > 0;
  }

  private async sweep() {
    try {
      await this.db.query('DELETE FROM envelopes WHERE expires_at < now()');
      await this.db.query(`DELETE FROM push_notified WHERE created_at < now() - interval '7 days'`);
      await this.db.query(`DELETE FROM receipt_queue WHERE created_at < now() - interval '7 days'`);
      await this.db.query(`DELETE FROM message_dedup WHERE created_at < now() - interval '${this.cfg.ENVELOPE_TTL_DAYS + 367} days'`);
      await this.db.query(`DELETE FROM email_challenges WHERE expires_at < now() - interval '1 hour'`);
      await this.db.query(`DELETE FROM refresh_tokens WHERE expires_at < now() OR revoked_at < now() - interval '7 days'`);
    } catch (e) {
      this.log.error(`Sweep failed: ${(e as Error).message}`);
    }
  }
}
