import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SOCKET_EVENTS, type AuthResult, type DeviceEvent, type DeviceKeys, type DeviceRegistration, type EmailCodeVerifyRequest, type PasswordLoginRequest, type PublicUser } from '@connect/protocol';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { DB, type Db } from '../db/db';
import { AuditService } from '../common/audit';
import { ApiError, rateLimit } from '../common/http';
import { RealtimeBus } from '../messaging/realtime';
import { EmailCodeService } from './email-code.service';
import { hashPassword, verifyPassword } from './passwords';
import { TokenService } from './tokens';

export const MAX_DEVICES_PER_USER = 10;

type UserRow = { id: string; email: string | null; phone: string | null; display_name: string | null; about: string | null };

export async function storeDeviceKeys(q: Pick<Db, 'query'>, deviceId: string, keys: DeviceKeys) {
  await q.query(
    `INSERT INTO signed_prekeys (device_id, key_id, public_key, signature) VALUES ($1,$2,$3,$4)
     ON CONFLICT (device_id) DO UPDATE SET key_id = EXCLUDED.key_id, public_key = EXCLUDED.public_key, signature = EXCLUDED.signature, updated_at = now()`,
    [deviceId, keys.signedPreKey.keyId, keys.signedPreKey.publicKey, keys.signedPreKey.signature],
  );
  await insertPreKeys(q, deviceId, keys.preKeys);
}

export async function insertPreKeys(q: Pick<Db, 'query'>, deviceId: string, preKeys: { keyId: number; publicKey: string }[]) {
  if (!preKeys.length) return;
  const values: string[] = [];
  const params: unknown[] = [deviceId];
  preKeys.forEach((k, i) => {
    values.push(`($1, $${i * 2 + 2}, $${i * 2 + 3})`);
    params.push(k.keyId, k.publicKey);
  });
  await q.query(`INSERT INTO one_time_prekeys (device_id, key_id, public_key) VALUES ${values.join(',')} ON CONFLICT DO NOTHING`, params);
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private db: Db,
    @Inject(EmailCodeService) private codes: EmailCodeService,
    @Inject(TokenService) private tokens: TokenService,
    @Inject(AuditService) private audit: AuditService,
    @Inject(RealtimeBus) private bus: RealtimeBus,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
  ) {}

  /** Confirms an emailed code: creates the account (signup), signs in (login) or sets a new password (reset). */
  async verifyEmailCode(req: EmailCodeVerifyRequest, ip: string | null): Promise<AuthResult> {
    const { passwordHash } = await this.codes.verify(req.email, req.purpose, req.code, ip);
    const newHash = req.purpose === 'reset' ? await hashPassword(req.newPassword!) : null;
    const result = await this.db.transaction(async (tx) => {
      let user = (await tx.query<UserRow>('SELECT id, email, phone, display_name, about FROM users WHERE email = $1', [req.email])).rows[0];
      let isNewUser = false;
      if (req.purpose === 'signup') {
        if (user) throw new ApiError(HttpStatus.CONFLICT, 'email_taken', 'This email already has an account. Sign in instead.');
        user = { id: randomUUID(), email: req.email, phone: null, display_name: null, about: null };
        await tx.query('INSERT INTO users (id, email, email_verified_at, password_hash, password_changed_at) VALUES ($1, $2, now(), $3, now())', [user.id, req.email, passwordHash]);
        isNewUser = true;
      } else if (!user) {
        throw new ApiError(HttpStatus.UNAUTHORIZED, 'invalid_code', 'That code is incorrect or has expired.');
      } else if (req.purpose === 'reset') {
        await tx.query('UPDATE users SET password_hash = $2, password_changed_at = now(), email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [user.id, newHash]);
      } else {
        await tx.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [user.id]);
      }
      return this.linkDevice(tx, user, req.device, isNewUser);
    });
    await this.audit.record(result.isNewUser ? 'auth.register' : req.purpose === 'reset' ? 'auth.password_reset' : 'auth.login_code', { userId: result.user.id, deviceId: result.deviceId, ip }, { platform: req.device.platform });
    this.announce(result, req.device);
    return result;
  }

  async loginWithPassword(req: PasswordLoginRequest, ip: string | null): Promise<AuthResult> {
    // Slows guessing per account and per network without locking the real owner out for long.
    await rateLimit(this.kv, `login:email:${req.email}`, 10, 15 * 60, 'Too many sign-in attempts for this email. Wait 15 minutes or sign in with an emailed code.');
    if (ip) await rateLimit(this.kv, `login:ip:${ip}`, 50, 15 * 60, 'Too many sign-in attempts. Try again in 15 minutes.');
    const row = (await this.db.query<UserRow & { password_hash: string | null }>('SELECT id, email, phone, display_name, about, password_hash FROM users WHERE email = $1', [req.email])).rows[0];
    const ok = await verifyPassword(req.password, row?.password_hash);
    if (!row || !ok) {
      await this.audit.record('auth.login_failed', { userId: row?.id ?? null, ip });
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'invalid_credentials', 'Email or password is incorrect.');
    }
    const result = await this.db.transaction((tx) => this.linkDevice(tx, row, req.device, false));
    await this.audit.record('auth.login', { userId: result.user.id, deviceId: result.deviceId, ip }, { platform: req.device.platform });
    this.announce(result, req.device);
    return result;
  }

  async changePassword(userId: string, deviceId: string, current: string, next: string, ip: string | null) {
    await rateLimit(this.kv, `pwchange:${userId}`, 10, 60 * 60, 'Too many attempts. Try again later.');
    const row = (await this.db.query<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = $1', [userId])).rows[0];
    if (!(await verifyPassword(current, row?.password_hash))) {
      await this.audit.record('auth.password_change_failed', { userId, deviceId, ip });
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'invalid_credentials', 'Your current password is incorrect.');
    }
    await this.db.query('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [userId, await hashPassword(next)]);
    await this.audit.record('auth.password_changed', { userId, deviceId, ip });
  }

  /** Registers a new device with its own keys and issues its tokens (inside the caller's transaction). */
  private async linkDevice(tx: Pick<Db, 'query'>, user: UserRow, device: DeviceRegistration, isNewUser: boolean) {
    const { rows: active } = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM devices WHERE user_id = $1 AND revoked_at IS NULL', [user.id]);
    if ((active[0]?.n ?? 0) >= MAX_DEVICES_PER_USER) {
      throw new ApiError(HttpStatus.CONFLICT, 'too_many_devices', `You can link up to ${MAX_DEVICES_PER_USER} devices. Remove one in Settings → Linked devices first.`);
    }
    const deviceId = randomUUID();
    await tx.query('INSERT INTO devices (id, user_id, name, platform, registration_id, identity_key, last_seen_at) VALUES ($1,$2,$3,$4,$5,$6, now())', [
      deviceId,
      user.id,
      device.name,
      device.platform,
      device.keys.registrationId,
      device.keys.identityKey,
    ]);
    await storeDeviceKeys(tx, deviceId, device.keys);
    const tokens = await this.tokens.issue(user.id, deviceId, undefined, tx);
    const publicUser: PublicUser = { id: user.id, email: user.email ?? undefined, phone: user.phone ?? undefined, displayName: user.display_name, about: user.about };
    return { ...tokens, user: publicUser, deviceId, isNewUser };
  }

  /** Tells the account's other devices that a new one was linked. */
  private announce(result: AuthResult, device: DeviceRegistration) {
    if (result.isNewUser) return;
    const event: DeviceEvent = { kind: 'linked', device: { id: result.deviceId, name: device.name, platform: device.platform }, at: Date.now() };
    this.bus.toUser(result.user.id, SOCKET_EVENTS.deviceEvent, event, result.deviceId);
  }

  async refresh(refreshToken: string, ip: string | null) {
    const r = await this.tokens.rotate(refreshToken);
    if ('error' in r) {
      if (r.error === 'reuse') {
        await this.audit.record('auth.refresh_reuse', { userId: r.userId, deviceId: r.deviceId, ip });
        if (r.deviceId) this.bus.disconnectDevice(r.deviceId, 'Security check: please sign in again.');
      }
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'invalid_refresh', 'Your session has expired. Please sign in again.');
    }
    return r.tokens;
  }

  async logout(userId: string, deviceId: string, ip: string | null) {
    await this.revokeDevice(userId, deviceId, deviceId, ip, 'logout');
  }

  /** Revokes a device: tokens, keys and queued ciphertext are destroyed and live sockets dropped. */
  async revokeDevice(userId: string, actingDeviceId: string, targetDeviceId: string, ip: string | null, reason: 'logout' | 'revoked' = 'revoked') {
    const device = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string; name: string; platform: string }>(
        'UPDATE devices SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id, name, platform',
        [targetDeviceId, userId],
      );
      if (!rows[0]) return null;
      await this.tokens.revokeDevice(targetDeviceId, tx);
      await tx.query('DELETE FROM one_time_prekeys WHERE device_id = $1', [targetDeviceId]);
      await tx.query('DELETE FROM signed_prekeys WHERE device_id = $1', [targetDeviceId]);
      await tx.query('DELETE FROM envelopes WHERE recipient_device_id = $1', [targetDeviceId]);
      return rows[0];
    });
    if (!device) throw new ApiError(HttpStatus.NOT_FOUND, 'device_not_found', 'That device is not linked to your account.');
    await this.audit.record(reason === 'logout' ? 'auth.logout' : 'device.revoked', { userId, deviceId: actingDeviceId, ip }, { target: targetDeviceId });
    this.bus.disconnectDevice(targetDeviceId, reason === 'logout' ? 'Signed out' : 'This device was removed from your account.');
    const event: DeviceEvent = { kind: 'revoked', device: { id: device.id, name: device.name, platform: device.platform as never }, at: Date.now() };
    this.bus.toUser(userId, SOCKET_EVENTS.deviceEvent, event);
  }
}
