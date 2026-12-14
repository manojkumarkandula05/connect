import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { EmailSchema, PrivacySettingsSchema, UpdateProfileSchema, toE164, type PrivacySettings, type PublicUser } from '@connect/protocol';
import { DB, type Db } from '../db/db';
import { AuditService } from '../common/audit';
import { ApiError, ZodPipe, rateLimit } from '../common/http';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { Auth, AuthGuard, clientIp } from '../auth/auth.guard';
import type { AccessClaims } from '../auth/tokens';
import { RealtimeBus } from '../messaging/realtime';
import { MediaService } from '../media/media.controller';

type UserRow = { id: string; email: string | null; phone: string | null; display_name: string | null; about: string | null; privacy: PrivacySettings; avatar_updated_at: Date | null };
const USER_COLS = 'id, email, phone, display_name, about, privacy, avatar_updated_at';

const AVATAR_MAX = 300 * 1024;
const AvatarSchema = z.object({ image: z.string().max(Math.ceil((AVATAR_MAX * 4) / 3) + 64).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Use a JPEG, PNG or WebP image.') });
/** Checks the bytes really are the image type they claim to be. */
function imageMime(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

@Controller('users')
@UseGuards(AuthGuard)
export class UsersController {
  constructor(
    @Inject(DB) private db: Db,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
    @Inject(AuditService) private audit: AuditService,
    @Inject(RealtimeBus) private bus: RealtimeBus,
    @Inject(MediaService) private media: MediaService,
  ) {}

  @Get('me')
  async me(@Auth() a: AccessClaims) {
    const { rows } = await this.db.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [a.userId]);
    const u = rows[0];
    if (!u) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'Account not found');
    return { id: u.id, email: u.email ?? undefined, phone: u.phone ?? undefined, displayName: u.display_name, about: u.about, privacy: u.privacy, avatarAt: u.avatar_updated_at?.getTime() ?? null };
  }

  @Patch('me')
  async update(@Auth() a: AccessClaims, @Body(new ZodPipe(UpdateProfileSchema)) body: z.infer<typeof UpdateProfileSchema>) {
    if (body.phone !== undefined) {
      // Self-declared and unverified: only lets others find you by number. One account per number.
      const phone = body.phone === null || body.phone.trim() === '' ? null : toE164(body.phone);
      if (body.phone && !phone) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_phone', 'Enter a valid phone number including the country code.');
      if (phone) {
        const { rows } = await this.db.query<{ id: string }>('SELECT id FROM users WHERE phone = $1 AND id <> $2', [phone, a.userId]);
        if (rows[0]) throw new ApiError(HttpStatus.CONFLICT, 'phone_taken', 'Another account already uses this number.');
      }
      await this.db.query('UPDATE users SET phone = $2 WHERE id = $1', [a.userId, phone]);
    }
    await this.db.query(
      `UPDATE users SET display_name = COALESCE($2, display_name), about = COALESCE($3, about),
              privacy = privacy || COALESCE($4::jsonb, '{}'::jsonb) WHERE id = $1`,
      [a.userId, body.displayName ?? null, body.about ?? null, body.privacy ? JSON.stringify(body.privacy) : null],
    );
    return this.me(a);
  }

  /** Account deletion: removes the user, all devices, keys, queued messages and blocks (cascade). */
  @Delete('me')
  @HttpCode(204)
  async deleteAccount(@Auth() a: AccessClaims, @Req() req: Request) {
    const { rows } = await this.db.query<{ id: string }>('SELECT id FROM devices WHERE user_id = $1', [a.userId]);
    await this.media.expireForOwner(a.userId);
    await this.db.transaction(async (tx) => {
      await tx.query('DELETE FROM envelopes WHERE sender_user_id = $1', [a.userId]);
      await tx.query('DELETE FROM users WHERE id = $1', [a.userId]);
    });
    await this.audit.record('account.deleted', { userId: a.userId, deviceId: a.deviceId, ip: clientIp(req) });
    for (const d of rows) this.bus.disconnectDevice(d.id, 'This account was deleted.');
  }

  /** Finds a registered user by exact email address. Rate limited to slow enumeration; respects "who can contact me". */
  @Get('by-email/:email')
  async byEmail(@Auth() a: AccessClaims, @Param('email') raw: string): Promise<PublicUser> {
    await rateLimit(this.kv, `lookup:${a.userId}`, 120, 60 * 60, 'Too many lookups. Try again later.');
    const parsed = EmailSchema.safeParse(raw);
    const notFound = new ApiError(HttpStatus.NOT_FOUND, 'not_on_connect', 'Nobody on CONNECT uses this email yet.');
    if (!parsed.success) throw notFound;
    return this.findOne('email', parsed.data, a.userId, notFound);
  }

  /** Finds a user by the phone number they added to their profile (self-declared, not verified). */
  @Get('by-phone/:phone')
  async byPhone(@Auth() a: AccessClaims, @Param('phone') raw: string): Promise<PublicUser> {
    await rateLimit(this.kv, `lookup:${a.userId}`, 120, 60 * 60, 'Too many lookups. Try again later.');
    const phone = toE164(raw);
    const notFound = new ApiError(HttpStatus.NOT_FOUND, 'not_on_connect', 'Nobody on CONNECT has added this number yet.');
    if (!phone) throw notFound;
    return this.findOne('phone', phone, a.userId, notFound);
  }

  private async findOne(column: 'email' | 'phone', value: string, me: string, notFound: ApiError): Promise<PublicUser> {
    const { rows } = await this.db.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE ${column} = $1`, [value]);
    const u = rows[0];
    if (!u || (u.privacy.whoCanContact === 'nobody' && u.id !== me)) throw notFound;
    // Only the identifier the searcher already knew is echoed back.
    return { id: u.id, ...(column === 'email' ? { email: value } : { phone: value }), displayName: u.display_name, about: u.about, avatarAt: this.avatarAt(u, me) };
  }

  @Get(':id')
  async profile(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string): Promise<PublicUser> {
    const { rows } = await this.db.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [id]);
    const u = rows[0];
    if (!u) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'User not found');
    return { id: u.id, displayName: u.display_name, about: u.privacy.profilePhoto === 'nobody' && u.id !== a.userId ? null : u.about, avatarAt: this.avatarAt(u, a.userId) };
  }

  /** The photo's version for this viewer: hidden when the owner chose "nobody". */
  private avatarAt(u: UserRow, viewer: string) {
    if (!u.avatar_updated_at) return null;
    return u.privacy.profilePhoto === 'nobody' && u.id !== viewer ? null : u.avatar_updated_at.getTime();
  }

  /** Sets the profile photo (a data URL of a small JPEG, PNG or WebP, cropped on the device). */
  @Put('me/avatar')
  async setAvatar(@Auth() a: AccessClaims, @Body(new ZodPipe(AvatarSchema)) body: z.infer<typeof AvatarSchema>) {
    await rateLimit(this.kv, `avatar:${a.userId}`, 30, 60 * 60, 'Too many photo changes. Try again later.');
    const buf = Buffer.from(body.image.slice(body.image.indexOf(',') + 1), 'base64');
    const mime = imageMime(buf);
    if (!mime || buf.length > AVATAR_MAX) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_image', 'Use a JPEG, PNG or WebP photo under 300 KB.');
    await this.db.query('UPDATE users SET avatar = $2, avatar_mime = $3, avatar_updated_at = now() WHERE id = $1', [a.userId, buf, mime]);
    return this.me(a);
  }

  @Delete('me/avatar')
  async removeAvatar(@Auth() a: AccessClaims) {
    await this.db.query('UPDATE users SET avatar = NULL, avatar_mime = NULL, avatar_updated_at = NULL WHERE id = $1', [a.userId]);
    return this.me(a);
  }

  /** The photo itself; respects privacy and blocks. Cached by version (`?v=avatarAt`). */
  @Get(':id/avatar')
  async avatar(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const { rows } = await this.db.query<{ avatar: Buffer | null; avatar_mime: string | null; privacy: PrivacySettings }>('SELECT avatar, avatar_mime, privacy FROM users WHERE id = $1', [id]);
    const u = rows[0];
    const blocked = id !== a.userId && (await this.db.query('SELECT 1 FROM blocks WHERE user_id = $1 AND blocked_user_id = $2', [id, a.userId])).rows.length > 0;
    if (!u?.avatar || blocked || (u.privacy.profilePhoto === 'nobody' && id !== a.userId)) throw new ApiError(HttpStatus.NOT_FOUND, 'no_avatar', 'No profile photo.');
    res.setHeader('Content-Type', u.avatar_mime ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(u.avatar));
  }

  @Get('me/blocks')
  async blocks(@Auth() a: AccessClaims) {
    const { rows } = await this.db.query<{ blocked_user_id: string }>('SELECT blocked_user_id FROM blocks WHERE user_id = $1', [a.userId]);
    return rows.map((r) => r.blocked_user_id);
  }

  @Put('me/blocks/:id')
  @HttpCode(204)
  async block(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    if (id === a.userId) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid', 'You cannot block yourself.');
    await this.db.query('INSERT INTO blocks (user_id, blocked_user_id) SELECT $1, id FROM users WHERE id = $2 ON CONFLICT DO NOTHING', [a.userId, id]);
  }

  @Delete('me/blocks/:id')
  @HttpCode(204)
  async unblock(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.db.query('DELETE FROM blocks WHERE user_id = $1 AND blocked_user_id = $2', [a.userId, id]);
  }
}

export const PrivacyDefaults: PrivacySettings = PrivacySettingsSchema.parse({
  lastSeen: 'everyone',
  online: 'everyone',
  profilePhoto: 'everyone',
  readReceipts: true,
  typingIndicators: true,
  whoCanContact: 'everyone',
});
