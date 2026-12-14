import { Inject, Injectable, Logger } from '@nestjs/common';
import { DB, type Db } from '../db/db';

export type AuditAction =
  | 'auth.code_sent'
  | 'auth.code_failed'
  | 'auth.code_locked'
  | 'auth.code_unknown_email'
  | 'auth.signup_existing'
  | 'auth.login'
  | 'auth.login_code'
  | 'auth.login_failed'
  | 'auth.password_reset'
  | 'auth.password_changed'
  | 'auth.password_change_failed'
  | 'auth.register'
  | 'auth.refresh_reuse'
  | 'auth.logout'
  | 'device.revoked'
  | 'account.deleted';

/** Security audit log. Must never receive message content, sign-in codes, passwords or tokens. */
@Injectable()
export class AuditService {
  private log = new Logger('Audit');
  constructor(@Inject(DB) private db: Db) {}

  async record(action: AuditAction, who: { userId?: string | null; deviceId?: string | null; ip?: string | null }, meta?: Record<string, string | number | boolean>) {
    try {
      await this.db.query('INSERT INTO audit_log (user_id, device_id, action, ip, meta) VALUES ($1,$2,$3,$4,$5)', [
        who.userId ?? null,
        who.deviceId ?? null,
        action,
        who.ip ?? null,
        meta ? JSON.stringify(meta) : null,
      ]);
    } catch (e) {
      this.log.error(`Failed to write audit record ${action}: ${(e as Error).message}`);
    }
  }
}
