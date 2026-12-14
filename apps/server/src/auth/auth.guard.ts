import { type CanActivate, type ExecutionContext, Inject, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import type { Request } from 'express';
import { DB, type Db } from '../db/db';
import { TokenService, type AccessClaims } from './tokens';

export type AuthedRequest = Request & { auth: AccessClaims };

/** Validates the bearer token AND that the device has not been revoked (revocation is immediate). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(TokenService) private tokens: TokenService,
    @Inject(DB) private db: Db,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const claims = token ? await this.tokens.verifyAccess(token) : null;
    if (!claims || !(await isDeviceActive(this.db, claims))) {
      throw new UnauthorizedException({ error: 'unauthorized', message: 'Your session has expired. Please sign in again.' });
    }
    req.auth = claims;
    return true;
  }
}

export async function isDeviceActive(db: Db, c: AccessClaims) {
  const { rows } = await db.query('SELECT 1 FROM devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [c.deviceId, c.userId]);
  return rows.length === 1;
}

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AccessClaims => ctx.switchToHttp().getRequest<AuthedRequest>().auth);

export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? null;
