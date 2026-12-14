import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { EmailCodePurpose, EmailCodeResponse } from '@connect/protocol';
import { CONFIG, type Config } from '../config';
import { DB, type Db } from '../db/db';
import { AuditService } from '../common/audit';
import { ApiError, rateLimit } from '../common/http';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { MAIL, type MailProvider } from './mail';
import { hashPassword } from './passwords';

const CODE_TTL_SEC = 10 * 60;
const MAX_ATTEMPTS = 5;

/**
 * Emailed 6-digit codes for sign-up confirmation, passwordless sign-in and password reset.
 * Only an HMAC of each code is stored, codes are single-use, and responses never reveal
 * whether an address has an account.
 */
@Injectable()
export class EmailCodeService {
  constructor(
    @Inject(CONFIG) private cfg: Config,
    @Inject(DB) private db: Db,
    @Inject(MAIL) private mail: MailProvider,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
    @Inject(AuditService) private audit: AuditService,
  ) {}

  /** Development only: with no mail provider, the code is returned so the app can show it. */
  private get devEcho() {
    return !this.mail.delivers && this.cfg.NODE_ENV !== 'production' && this.cfg.OTP_DEV_ECHO;
  }

  private hash(email: string, purpose: EmailCodePurpose, code: string) {
    return createHmac('sha256', this.cfg.OTP_PEPPER).update(`${purpose}:${email}:${code}`).digest('hex');
  }

  async request(email: string, purpose: EmailCodePurpose, password: string | undefined, ip: string | null): Promise<EmailCodeResponse> {
    const cooldown = this.cfg.OTP_RESEND_COOLDOWN_SEC;
    if (cooldown > 0) await rateLimit(this.kv, `code:cooldown:${purpose}:${email}`, 1, cooldown, `Please wait ${cooldown} seconds before requesting another code.`);
    await rateLimit(this.kv, `code:email:${email}`, 8, 60 * 60, 'Too many codes requested for this email. Try again in an hour.');
    if (ip) await rateLimit(this.kv, `code:ip:${ip}`, 30, 60 * 60);

    const { rows } = await this.db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    const exists = !!rows[0];
    const response: EmailCodeResponse = { expiresInSec: CODE_TTL_SEC, delivery: this.mail.delivers ? 'email' : 'development' };

    // Same response either way: an address's account status is only ever told to its inbox.
    if (purpose === 'signup' && exists) {
      await this.mail.sendAlreadyRegistered(email);
      await this.audit.record('auth.signup_existing', { ip });
      return response;
    }
    if (purpose !== 'signup' && !exists) {
      await this.audit.record('auth.code_unknown_email', { ip });
      return response;
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const pendingPassword = purpose === 'signup' ? await hashPassword(password!) : null;
    await this.db.query(
      `INSERT INTO email_challenges (email, purpose, code_hash, password_hash, expires_at, attempts)
       VALUES ($1, $2, $3, $4, now() + interval '${CODE_TTL_SEC} seconds', 0)
       ON CONFLICT (email, purpose) DO UPDATE SET code_hash = EXCLUDED.code_hash, password_hash = EXCLUDED.password_hash,
         expires_at = EXCLUDED.expires_at, attempts = 0, created_at = now()`,
      [email, purpose, this.hash(email, purpose, code), pendingPassword],
    );
    try {
      await this.mail.sendCode(email, code, purpose);
    } catch (e) {
      await this.db.query('DELETE FROM email_challenges WHERE email = $1 AND purpose = $2', [email, purpose]);
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'mail_failed', `We couldn't send the email right now. Try again in a minute.${this.cfg.NODE_ENV === 'production' ? '' : ` (${(e as Error).message})`}`);
    }
    await this.audit.record('auth.code_sent', { ip }, { purpose });
    return this.devEcho ? { ...response, devCode: code } : response;
  }

  /**
   * Consumes a code. Throws on failure; on success returns the pending sign-up password hash (if any).
   * Wrong guesses are counted, and the challenge is destroyed after MAX_ATTEMPTS.
   */
  async verify(email: string, purpose: EmailCodePurpose, code: string, ip: string | null): Promise<{ passwordHash: string | null }> {
    if (ip) await rateLimit(this.kv, `code:verify-ip:${ip}`, 60, 60 * 60);
    const { rows } = await this.db.query<{ code_hash: string; password_hash: string | null; attempts: number; expired: boolean }>(
      `UPDATE email_challenges SET attempts = attempts + 1 WHERE email = $1 AND purpose = $2
       RETURNING code_hash, password_hash, attempts, expires_at < now() AS expired`,
      [email, purpose],
    );
    const ch = rows[0];
    const invalid = () => new ApiError(HttpStatus.UNAUTHORIZED, 'invalid_code', 'That code is incorrect or has expired.');
    if (!ch || ch.expired) throw invalid();
    if (ch.attempts > MAX_ATTEMPTS) {
      await this.db.query('DELETE FROM email_challenges WHERE email = $1 AND purpose = $2', [email, purpose]);
      await this.audit.record('auth.code_locked', { ip });
      throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'too_many_attempts', 'Too many incorrect attempts. Request a new code.');
    }
    const expected = Buffer.from(ch.code_hash, 'hex');
    const actual = Buffer.from(this.hash(email, purpose, code), 'hex');
    if (!(expected.length === actual.length && timingSafeEqual(expected, actual))) {
      await this.audit.record('auth.code_failed', { ip });
      throw invalid();
    }
    await this.db.query('DELETE FROM email_challenges WHERE email = $1 AND purpose = $2', [email, purpose]);
    return { passwordHash: ch.password_hash };
  }
}
