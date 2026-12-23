import { Inject, Logger } from '@nestjs/common';
import { type OnGatewayConnection, type OnGatewayDisconnect, type OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { ActivitySchema, ReceiptSchema, SeenSchema, SendMessageSchema, SOCKET_EVENTS, TypingSchema, type PrivacySettings } from '@connect/protocol';
import { DB, type Db } from '../db/db';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { TokenService, type AccessClaims } from '../auth/tokens';
import { isDeviceActive } from '../auth/auth.guard';
import { MessagingService } from './messaging.service';
import { RealtimeBus, deviceRoom, presenceRoom, userRoom } from './realtime';

type AuthedSocket = Socket & { data: { auth: AccessClaims } };
type Ack = (r: unknown) => void;

const BACKLOG_BATCH = 200;
const AckSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });
const CancelSchema = z.object({ messageId: z.string().uuid() });
const PresenceSubSchema = z.object({ userIds: z.array(z.string().uuid()).max(200) });

/**
 * Real-time transport. Handlers are registered manually (instead of
 * @SubscribeMessage) so every payload passes zod validation and every
 * handler replies through an ack callback with a typed result.
 */
@WebSocketGateway({ cors: { origin: (process.env.CORS_ORIGINS ?? 'http://localhost:5173').split(','), credentials: true }, maxHttpBufferSize: 1_000_000, pingInterval: 15_000, pingTimeout: 10_000 })
export class MessagingGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private log = new Logger('Gateway');
  /** Game each user is playing right now (in memory: it is only meaningful while they are connected). */
  private activity = new Map<string, string>();

  constructor(
    @Inject(TokenService) private tokens: TokenService,
    @Inject(MessagingService) private messaging: MessagingService,
    @Inject(RealtimeBus) private bus: RealtimeBus,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
    @Inject(DB) private db: Db,
  ) {}

  afterInit(io: Server) {
    this.bus.attach(io);
    io.use(async (socket, next) => {
      const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
      const claims = token ? await this.tokens.verifyAccess(token) : null;
      if (!claims || !(await isDeviceActive(this.db, claims))) return next(new Error('unauthorized'));
      socket.data.auth = claims;
      next();
    });
  }

  async handleConnection(socket: AuthedSocket) {
    const me = socket.data.auth;
    if (!me) return socket.disconnect(true);
    // Register handlers synchronously, before any await, so no early event is dropped.
    this.on(socket, SOCKET_EVENTS.send, SendMessageSchema, (body) => this.messaging.send(me, body));
    this.on(socket, SOCKET_EVENTS.cancel, CancelSchema, async ({ messageId }) => ({ ok: true, cancelled: await this.messaging.cancel(me, messageId) }));
    let backlog = 0;
    /** Sends the queue of messages that arrived while this device was away, a batch at a time (the next one once this one is confirmed). */
    const drain = async () => {
      const pending = await this.messaging.pending(me.deviceId, BACKLOG_BATCH);
      backlog = pending.length === BACKLOG_BATCH ? BACKLOG_BATCH : 0;
      for (const env of pending) socket.emit(SOCKET_EVENTS.envelope, env);
    };
    this.on(socket, SOCKET_EVENTS.ack, AckSchema, async ({ ids }) => {
      const deleted = await this.messaging.ack(me, ids);
      if (backlog > 0 && (backlog -= deleted) <= 0) await drain();
      return { ok: true, deleted };
    });
    // Sent again if they were not confirmed within a few seconds: the first copy may have been lost with a dying connection.
    this.on(socket, SOCKET_EVENTS.pull, z.object({}), async () => {
      for (const env of await this.messaging.pending(me.deviceId, BACKLOG_BATCH, 4)) socket.emit(SOCKET_EVENTS.envelope, env);
      return { ok: true, now: Date.now() };
    });
    this.on(socket, SOCKET_EVENTS.seen, SeenSchema, async ({ messageIds }) => {
      await this.messaging.seen(me, messageIds);
      return { ok: true };
    });
    this.on(socket, SOCKET_EVENTS.receipt, ReceiptSchema, async (r) => {
      if (r.status === 'read' && !(await this.privacy(me.userId)).readReceipts) return { ok: true };
      if (await this.messaging.isBlocked(r.toUserId, me.userId)) return { ok: true };
      await this.messaging.relayReceipt(r.toUserId, { messageIds: r.messageIds, fromUserId: me.userId, status: r.status, at: Date.now() });
      return { ok: true };
    });
    this.on(socket, SOCKET_EVENTS.typing, TypingSchema, async (t) => {
      if (!(await this.privacy(me.userId)).typingIndicators) return { ok: true };
      if (t.groupId) {
        const { rows } = await this.db.query<{ user_id: string }>('SELECT user_id FROM group_members WHERE group_id = $1', [t.groupId]);
        if (!rows.some((r) => r.user_id === me.userId)) return { ok: true };
        for (const r of rows) if (r.user_id !== me.userId) this.bus.toUser(r.user_id, SOCKET_EVENTS.typing, { fromUserId: me.userId, groupId: t.groupId, typing: t.typing });
        return { ok: true };
      }
      if (await this.messaging.isBlocked(t.toUserId, me.userId)) return { ok: true };
      this.bus.toUser(t.toUserId, SOCKET_EVENTS.typing, { fromUserId: me.userId, typing: t.typing });
      return { ok: true };
    });
    this.on(socket, SOCKET_EVENTS.activity, ActivitySchema, async ({ game }) => {
      if (game) this.activity.set(me.userId, game);
      else this.activity.delete(me.userId);
      await this.broadcastPresence(me.userId, true);
      return { ok: true };
    });
    this.on(socket, SOCKET_EVENTS.presenceSubscribe, PresenceSubSchema, async ({ userIds }) => {
      const out: Record<string, { online: boolean; lastSeen: number | null }> = {};
      for (const id of userIds) {
        if (!(await this.messaging.isBlocked(id, me.userId))) await socket.join(presenceRoom(id));
        out[id] = await this.presenceOf(id, me.userId);
      }
      return { ok: true, presence: out };
    });

    await socket.join([userRoom(me.userId), deviceRoom(me.deviceId)]);
    // Waiting messages first: nothing else may delay them.
    await drain();
    const online = await this.kv.setAdd(`online:${me.userId}`, socket.id);
    // It may have disconnected meanwhile, in which case its removal already ran.
    if (!socket.connected) return void (await this.kv.setRemove(`online:${me.userId}`, socket.id));
    if (online === 1) void this.broadcastPresence(me.userId, true);
    void this.db.query('UPDATE devices SET last_seen_at = now() WHERE id = $1', [me.deviceId]).catch(() => undefined);
    // Ticks that changed while this device was away or asleep.
    for (const r of await this.messaging.pendingReceipts(me.deviceId)) socket.emit(SOCKET_EVENTS.receipt, r);
  }

  async handleDisconnect(socket: AuthedSocket) {
    const me = socket.data.auth;
    if (!me) return;
    const remaining = await this.kv.setRemove(`online:${me.userId}`, socket.id);
    await this.db.query('UPDATE devices SET last_seen_at = now() WHERE id = $1', [me.deviceId]).catch(() => undefined);
    if (remaining === 0) {
      this.activity.delete(me.userId);
      await this.db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [me.userId]).catch(() => undefined);
      await this.broadcastPresence(me.userId, false);
    }
  }

  private on<S extends z.ZodType>(socket: Socket, event: string, schema: S, handler: (body: z.output<S>) => Promise<unknown>) {
    socket.on(event, async (raw: unknown, ack?: Ack) => {
      const reply = typeof ack === 'function' ? ack : () => undefined;
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return reply({ ok: false, error: 'validation_failed', message: parsed.error.issues[0]?.message });
      try {
        reply(await handler(parsed.data));
      } catch (e) {
        this.log.error(`${event} failed: ${(e as Error).message}`);
        reply({ ok: false, error: 'server_error', message: 'Something went wrong. It will be retried.' });
      }
    });
  }

  private async privacy(userId: string): Promise<PrivacySettings> {
    const { rows } = await this.db.query<{ privacy: PrivacySettings }>('SELECT privacy FROM users WHERE id = $1', [userId]);
    return rows[0]!.privacy;
  }

  private async presenceOf(userId: string, viewer: string) {
    const { rows } = await this.db.query<{ privacy: PrivacySettings; last_seen_at: Date | null }>('SELECT privacy, last_seen_at FROM users WHERE id = $1', [userId]);
    const u = rows[0];
    if (!u || (viewer !== userId && (await this.messaging.isBlocked(userId, viewer)))) return { online: false, lastSeen: null, activity: null };
    const online = u.privacy.online !== 'nobody' && (await this.kv.setSize(`online:${userId}`)) > 0;
    const lastSeen = u.privacy.lastSeen !== 'nobody' && u.last_seen_at ? new Date(u.last_seen_at).getTime() : null;
    const activity = online && u.privacy.activity !== 'nobody' ? (this.activity.get(userId) ?? null) : null;
    return { online, lastSeen, activity };
  }

  private async broadcastPresence(userId: string, online: boolean) {
    const p = await this.privacy(userId).catch(() => null);
    if (!p || p.online === 'nobody') return;
    const activity = online && p.activity !== 'nobody' ? (this.activity.get(userId) ?? null) : null;
    this.bus.toRoom(presenceRoom(userId), SOCKET_EVENTS.presence, { userId, online, lastSeen: online || p.lastSeen === 'nobody' ? null : Date.now(), activity });
  }
}
