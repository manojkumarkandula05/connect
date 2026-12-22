import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { AuthTokens } from '@connect/protocol';
import { CONFIG, type Config } from '../config';
import { DB, type Db } from '../db/db';

export interface AccessClaims {
  userId: string;
  deviceId: string;
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const REFRESH_RETRY_SEC = 60;

/**
 * Short-lived JWT access tokens + rotating opaque refresh tokens.
 * Refresh tokens are stored only as SHA-256 hashes. Re-use of a rotated
 * refresh token is treated as theft: the whole token family is revoked.
 *
 * One exception: when the answer to a renewal is lost on a bad connection, the device still has the old token.
 * For REFRESH_RETRY_SEC it may renew with it again, but only while the replacement was never used. The lost
 * replacement is cancelled then, so anyone presenting it later still sets off the theft check.
 */
@Injectable()
export class TokenService {
  private key: Uint8Array;
  constructor(
    @Inject(CONFIG) private cfg: Config,
    @Inject(DB) private db: Db,
  ) {
    this.key = new TextEncoder().encode(cfg.JWT_SECRET);
  }

  async issue(userId: string, deviceId: string, familyId: string = randomUUID(), q: Pick<Db, 'query'> = this.db): Promise<AuthTokens> {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + this.cfg.ACCESS_TOKEN_TTL_SEC;
    const accessToken = await new SignJWT({ did: deviceId, typ: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(this.key);
    const refreshToken = randomBytes(32).toString('base64url');
    await q.query(
      `INSERT INTO refresh_tokens (id, device_id, family_id, token_hash, expires_at) VALUES ($1,$2,$3,$4, now() + ($5 || ' days')::interval)`,
      [randomUUID(), deviceId, familyId, sha256(refreshToken), String(this.cfg.REFRESH_TOKEN_TTL_DAYS)],
    );
    return { accessToken, refreshToken, accessExpiresAt: exp * 1000 };
  }

  async verifyAccess(token: string): Promise<AccessClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] });
      if (payload.typ !== 'access' || typeof payload.sub !== 'string' || typeof payload.did !== 'string') return null;
      return { userId: payload.sub, deviceId: payload.did };
    } catch {
      return null;
    }
  }

  /** Returns new tokens, or `reuse` when a rotated token was presented again. */
  async rotate(refreshToken: string): Promise<{ tokens: AuthTokens; userId: string; deviceId: string } | { error: 'invalid' | 'reuse'; deviceId?: string; userId?: string }> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string; device_id: string; family_id: string; used_at: Date | null; revoked_at: Date | null; expired: boolean; user_id: string; device_revoked: Date | null; recent: boolean | null }>(
        `SELECT t.id, t.device_id, t.family_id, t.used_at, t.revoked_at, t.expires_at < now() AS expired, d.user_id, d.revoked_at AS device_revoked,
                t.used_at > now() - ($2 || ' seconds')::interval AS recent
           FROM refresh_tokens t JOIN devices d ON d.id = t.device_id WHERE t.token_hash = $1 FOR UPDATE OF t`,
        [sha256(refreshToken), String(REFRESH_RETRY_SEC)],
      );
      const t = rows[0];
      if (!t || t.revoked_at || t.expired || t.device_revoked) return { error: 'invalid' as const };
      if (t.used_at && !(t.recent && (await this.cancelUnused(t, tx)))) {
        await tx.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1', [t.family_id]);
        return { error: 'reuse' as const, deviceId: t.device_id, userId: t.user_id };
      }
      await tx.query('UPDATE refresh_tokens SET used_at = COALESCE(used_at, now()) WHERE id = $1', [t.id]);
      const tokens = await this.issue(t.user_id, t.device_id, t.family_id, tx);
      return { tokens, userId: t.user_id, deviceId: t.device_id };
    });
  }

  /** Cancels the replacement of a renewed token. False when that replacement was already used, so it did arrive. */
  private async cancelUnused(t: { id: string; family_id: string }, tx: Pick<Db, 'query'>) {
    const { rows } = await tx.query<{ id: string; used: boolean }>(
      `SELECT n.id, COALESCE(n.used_at > 'epoch', false) AS used FROM refresh_tokens n JOIN refresh_tokens o ON o.id = $1
        WHERE n.family_id = $2 AND n.id <> o.id AND n.created_at >= o.used_at FOR UPDATE OF n`,
      [t.id, t.family_id],
    );
    if (rows.some((r) => r.used)) return false;
    // "Used" long ago: presenting it from now on counts as theft.
    for (const r of rows) await tx.query(`UPDATE refresh_tokens SET used_at = 'epoch' WHERE id = $1`, [r.id]);
    return true;
  }

  async revokeDevice(deviceId: string, q: Pick<Db, 'query'> = this.db) {
    await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL', [deviceId]);
  }
}
