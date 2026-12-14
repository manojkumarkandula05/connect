import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  EmailCodeRequestSchema,
  EmailCodeVerifySchema,
  PasswordChangeSchema,
  PasswordLoginSchema,
  RefreshSchema,
  type DeviceInfo,
  type EmailCodeRequest,
  type EmailCodeVerifyRequest,
  type PasswordLoginRequest,
} from '@connect/protocol';
import { DB, type Db } from '../db/db';
import { ZodPipe } from '../common/http';
import { Auth, AuthGuard, clientIp } from './auth.guard';
import { AuthService } from './auth.service';
import { EmailCodeService } from './email-code.service';
import type { AccessClaims } from './tokens';

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(EmailCodeService) private codes: EmailCodeService,
    @Inject(AuthService) private auth: AuthService,
  ) {}

  /** Emails a 6-digit code (sign-up confirmation, passwordless sign-in, or password reset). */
  @Post('email/code')
  @HttpCode(202)
  requestCode(@Body(new ZodPipe(EmailCodeRequestSchema)) body: EmailCodeRequest, @Req() req: Request) {
    return this.codes.request(body.email, body.purpose, body.password, clientIp(req));
  }

  @Post('email/verify')
  verifyCode(@Body(new ZodPipe(EmailCodeVerifySchema)) body: EmailCodeVerifyRequest, @Req() req: Request) {
    return this.auth.verifyEmailCode(body, clientIp(req));
  }

  @Post('login')
  login(@Body(new ZodPipe(PasswordLoginSchema)) body: PasswordLoginRequest, @Req() req: Request) {
    return this.auth.loginWithPassword(body, clientIp(req));
  }

  @Post('password')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async changePassword(@Auth() a: AccessClaims, @Body(new ZodPipe(PasswordChangeSchema)) body: { currentPassword: string; newPassword: string }, @Req() req: Request) {
    await this.auth.changePassword(a.userId, a.deviceId, body.currentPassword, body.newPassword, clientIp(req));
  }

  @Post('refresh')
  refresh(@Body(new ZodPipe(RefreshSchema)) body: { refreshToken: string }, @Req() req: Request) {
    return this.auth.refresh(body.refreshToken, clientIp(req));
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async logout(@Auth() a: AccessClaims, @Req() req: Request) {
    await this.auth.logout(a.userId, a.deviceId, clientIp(req));
  }
}

@Controller('devices')
@UseGuards(AuthGuard)
export class DevicesController {
  constructor(
    @Inject(DB) private db: Db,
    @Inject(AuthService) private auth: AuthService,
  ) {}

  @Get()
  async list(@Auth() a: AccessClaims): Promise<DeviceInfo[]> {
    const { rows } = await this.db.query<{ id: string; name: string; platform: string; created_at: Date; last_seen_at: Date | null }>(
      'SELECT id, name, platform, created_at, last_seen_at FROM devices WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at',
      [a.userId],
    );
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      platform: d.platform as DeviceInfo['platform'],
      createdAt: new Date(d.created_at).toISOString(),
      lastSeenAt: d.last_seen_at ? new Date(d.last_seen_at).toISOString() : null,
      current: d.id === a.deviceId,
    }));
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    await this.auth.revokeDevice(a.userId, a.deviceId, id, clientIp(req), id === a.deviceId ? 'logout' : 'revoked');
  }
}
