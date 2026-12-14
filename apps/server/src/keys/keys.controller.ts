import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { PreKeySchema, SignedPreKeySchema, type PreKeyBundle } from '@connect/protocol';
import { DB, type Db } from '../db/db';
import { ApiError, ZodPipe, rateLimit } from '../common/http';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { Auth, AuthGuard } from '../auth/auth.guard';
import { insertPreKeys } from '../auth/auth.service';
import type { AccessClaims } from '../auth/tokens';

const PreKeyUpload = z.object({ preKeys: z.array(PreKeySchema).min(1).max(200) });
const SignedUpload = z.object({ signedPreKey: SignedPreKeySchema });

/** Public key directory (X3DH). Only public keys are ever accepted or served. */
@Controller('keys')
@UseGuards(AuthGuard)
export class KeysController {
  constructor(
    @Inject(DB) private db: Db,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
  ) {}

  /**
   * Returns one prekey bundle per active device of `userId` (excluding the caller's own device).
   * Each call consumes one one-time prekey per device, atomically.
   */
  @Get(':userId')
  async bundles(@Auth() a: AccessClaims, @Param('userId', new ParseUUIDPipe()) userId: string, @Query('deviceIds') deviceIds?: string): Promise<PreKeyBundle[]> {
    await rateLimit(this.kv, `keys:${a.deviceId}`, 300, 60 * 60, 'Too many key requests.');
    const filter = deviceIds ? deviceIds.split(',').filter((d) => /^[0-9a-f-]{36}$/i.test(d)) : null;
    // Blocks are NOT applied here: refusing keys would reveal the block. Blocked messages are dropped at delivery.
    return this.db.transaction(async (tx) => {
      const { rows: devices } = await tx.query<{ id: string; registration_id: number; identity_key: string; key_id: number; public_key: string; signature: string }>(
        `SELECT d.id, d.registration_id, d.identity_key, s.key_id, s.public_key, s.signature
           FROM devices d JOIN signed_prekeys s ON s.device_id = d.id
          WHERE d.user_id = $1 AND d.revoked_at IS NULL AND d.id <> $2 ${filter ? 'AND d.id = ANY($3::uuid[])' : ''}`,
        filter ? [userId, a.deviceId, filter] : [userId, a.deviceId],
      );
      const out: PreKeyBundle[] = [];
      for (const d of devices) {
        const { rows: pk } = await tx.query<{ key_id: number; public_key: string }>(
          `DELETE FROM one_time_prekeys WHERE (device_id, key_id) IN
             (SELECT device_id, key_id FROM one_time_prekeys WHERE device_id = $1 ORDER BY key_id LIMIT 1 FOR UPDATE SKIP LOCKED)
           RETURNING key_id, public_key`,
          [d.id],
        );
        out.push({
          userId,
          deviceId: d.id,
          registrationId: d.registration_id,
          identityKey: d.identity_key,
          signedPreKey: { keyId: d.key_id, publicKey: d.public_key, signature: d.signature },
          preKey: pk[0] ? { keyId: pk[0].key_id, publicKey: pk[0].public_key } : null,
        });
      }
      return out;
    });
  }

  @Get('me/count')
  async count(@Auth() a: AccessClaims) {
    const { rows } = await this.db.query<{ n: number }>('SELECT count(*)::int AS n FROM one_time_prekeys WHERE device_id = $1', [a.deviceId]);
    return { remaining: rows[0]?.n ?? 0 };
  }

  @Post('me/prekeys')
  @HttpCode(204)
  async upload(@Auth() a: AccessClaims, @Body(new ZodPipe(PreKeyUpload)) body: z.infer<typeof PreKeyUpload>) {
    const { remaining } = await this.count(a);
    if (remaining + body.preKeys.length > 500) throw new ApiError(HttpStatus.BAD_REQUEST, 'too_many_prekeys', 'Too many prekeys stored for this device.');
    await insertPreKeys(this.db, a.deviceId, body.preKeys);
  }

  @Put('me/signed')
  @HttpCode(204)
  async rotateSigned(@Auth() a: AccessClaims, @Body(new ZodPipe(SignedUpload)) body: z.infer<typeof SignedUpload>) {
    await this.db.query('UPDATE signed_prekeys SET key_id = $2, public_key = $3, signature = $4, updated_at = now() WHERE device_id = $1', [
      a.deviceId,
      body.signedPreKey.keyId,
      body.signedPreKey.publicKey,
      body.signedPreKey.signature,
    ]);
  }
}
