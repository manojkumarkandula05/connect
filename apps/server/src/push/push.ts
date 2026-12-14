import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Injectable, Logger, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CONFIG, type Config } from '../config';
import { DB, type Db } from '../db/db';
import { ApiError, ZodPipe } from '../common/http';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { Auth, AuthGuard } from '../auth/auth.guard';
import type { AccessClaims } from '../auth/tokens';

export interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}
/** Delivers one push. Returns 'gone' when the subscription no longer exists. */
export interface PushSender {
  send(sub: PushSubscriptionRow, payload: string): Promise<'ok' | 'gone'>;
}
export const PUSH_SENDER = Symbol('PUSH_SENDER');

/**
 * Only the browsers' own push services are allowed as endpoints; otherwise a
 * client could make the server send requests to arbitrary hosts (SSRF).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/];

export const PushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine((u) => {
      try {
        const url = new URL(u);
        return url.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(url.hostname));
      } catch {
        return false;
      }
    }, 'Unsupported push service'),
  keys: z.object({ p256dh: z.string().min(16).max(256), auth: z.string().min(8).max(64) }),
});

export function webPushSender(cfg: Config): PushSender | null {
  if (!cfg.VAPID_PUBLIC_KEY || !cfg.VAPID_PRIVATE_KEY) return null;
  return {
    async send(sub, payload) {
      // web-push 4 is ESM with named exports only (no default export in the production bundle).
      const { sendNotification } = await import('web-push');
      try {
        await sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, {
          TTL: 3600,
          urgency: 'high',
          vapidDetails: { subject: cfg.VAPID_SUBJECT, publicKey: cfg.VAPID_PUBLIC_KEY!, privateKey: cfg.VAPID_PRIVATE_KEY! },
        });
        return 'ok';
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return 'gone';
        throw e;
      }
    },
  };
}

@Injectable()
export class PushService {
  private log = new Logger('Push');
  constructor(
    @Inject(DB) private db: Db,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
    @Inject(PUSH_SENDER) private sender: PushSender | null,
  ) {}

  get enabled() {
    return !!this.sender;
  }

  /**
   * Wakes the given devices. Every subscribed device gets the push, even when the user is
   * connected elsewhere (a laptop being open must not silence the phone); the app's service
   * worker hides it while CONNECT is on screen. The payload says only "new message"
   * (or "emergency"): never the sender or content. Every message gets its own push (so its own sound);
   * a flood guard caps it at 40 a minute per device.
   */
  async wake(deviceIds: string[], emergency = false, type?: 'test') {
    if (!this.sender || !deviceIds.length) return;
    try {
      const { rows } = await this.db.query<PushSubscriptionRow & { device_id: string; user_id: string }>(
        'SELECT p.device_id, p.endpoint, p.p256dh, p.auth, d.user_id FROM push_subscriptions p JOIN devices d ON d.id = p.device_id WHERE p.device_id = ANY($1::uuid[]) AND d.revoked_at IS NULL',
        [deviceIds],
      );
      for (const r of rows) {
        if (!emergency && !type && (await this.kv.incr(`push:${r.device_id}`, 60)).count > 40) continue;
        const result = await this.sender.send(r, JSON.stringify({ type: type ?? (emergency ? 'emergency' : 'message') })).catch((e: Error) => {
          this.log.warn(`Push failed: ${e.message}`);
          return 'error' as const;
        });
        if (type === 'test' && result !== 'ok') throw new ApiError(HttpStatus.BAD_GATEWAY, 'push_failed', 'The push service refused this device. Turn notifications off and on again.');
        if (result === 'gone') await this.db.query('DELETE FROM push_subscriptions WHERE device_id = $1', [r.device_id]);
      }
      if (type === 'test' && !rows.length) throw new ApiError(HttpStatus.NOT_FOUND, 'not_subscribed', 'This device is not subscribed. Turn on “When CONNECT is closed” first.');
    } catch (e) {
      if (e instanceof ApiError) throw e;
      this.log.error(`Push wake failed: ${(e as Error).message}`);
    }
  }
}

@Controller('push')
@UseGuards(AuthGuard)
export class PushController {
  constructor(
    @Inject(CONFIG) private cfg: Config,
    @Inject(DB) private db: Db,
    @Inject(PushService) private push: PushService,
  ) {}

  @Get('config')
  config() {
    return { publicKey: this.push.enabled ? this.cfg.VAPID_PUBLIC_KEY : null };
  }

  /** Sends a test push to this device after a few seconds, so it can be checked with the app closed. */
  @Post('test')
  @HttpCode(202)
  async test(@Auth() a: AccessClaims) {
    if (!this.push.enabled) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'push_not_configured', 'Push notifications are not configured on this server.');
    const { rows } = await this.db.query('SELECT 1 FROM push_subscriptions WHERE device_id = $1', [a.deviceId]);
    if (!rows.length) throw new ApiError(HttpStatus.NOT_FOUND, 'not_subscribed', 'This device is not subscribed yet.');
    setTimeout(() => void this.push.wake([a.deviceId], false, 'test').catch(() => undefined), 6000);
    return { inSeconds: 6 };
  }

  @Put('subscription')
  @HttpCode(204)
  async subscribe(@Auth() a: AccessClaims, @Body(new ZodPipe(PushSubscriptionSchema)) body: z.infer<typeof PushSubscriptionSchema>) {
    if (!this.push.enabled) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'push_not_configured', 'Push notifications are not configured on this server.');
    await this.db.query(
      `INSERT INTO push_subscriptions (device_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4)
       ON CONFLICT (device_id) DO UPDATE SET endpoint = EXCLUDED.endpoint, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, created_at = now()`,
      [a.deviceId, body.endpoint, body.keys.p256dh, body.keys.auth],
    );
  }

  @Delete('subscription')
  @HttpCode(204)
  async unsubscribe(@Auth() a: AccessClaims) {
    await this.db.query('DELETE FROM push_subscriptions WHERE device_id = $1', [a.deviceId]);
  }
}
