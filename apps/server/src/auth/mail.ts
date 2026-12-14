import { Logger } from '@nestjs/common';
import type { Config } from '../config';

export type CodePurpose = 'signup' | 'login' | 'reset';

/**
 * Sends sign-in emails. Codes are generated and checked by CONNECT (only an HMAC is stored);
 * the provider just delivers the message.
 */
export interface MailProvider {
  /** True when mail really leaves this machine. */
  readonly delivers: boolean;
  sendCode(to: string, code: string, purpose: CodePurpose): Promise<void>;
  /** Sent instead of a sign-up code when the address already has an account (no account enumeration). */
  sendAlreadyRegistered(to: string): Promise<void>;
}

export const MAIL = Symbol('MAIL');

const SUBJECT: Record<CodePurpose, string> = {
  signup: 'Confirm your email for CONNECT',
  login: 'Your CONNECT sign-in code',
  reset: 'Reset your CONNECT password',
};

const INTRO: Record<CodePurpose, string> = {
  signup: 'Enter this code in CONNECT to confirm your email and finish creating your account.',
  login: 'Enter this code in CONNECT to sign in.',
  reset: 'Enter this code in CONNECT to choose a new password.',
};

function codeEmail(code: string, purpose: CodePurpose) {
  const text = `${INTRO[purpose]}\n\n${code}\n\nThe code expires in 10 minutes. If you didn't ask for it, ignore this email: nobody can sign in without the code.\n\nCONNECT never asks for this code by phone or chat.`;
  const html = `<!doctype html><html><body style="margin:0;background:#f6f7f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:440px;background:#fff;border:1px solid #e7ebe7;border-radius:20px" cellpadding="0" cellspacing="0"><tr><td style="padding:32px">
<div style="font-size:20px;font-weight:600;margin-bottom:8px">${SUBJECT[purpose]}</div>
<div style="font-size:15px;line-height:1.5;color:#555;margin-bottom:24px">${INTRO[purpose]}</div>
<div style="font-size:34px;font-weight:600;letter-spacing:10px;text-align:center;background:#eef8ec;border-radius:14px;padding:18px 0;color:#1f6b22">${code}</div>
<div style="font-size:13px;line-height:1.5;color:#888;margin-top:24px">The code expires in 10 minutes. If you didn't ask for it, ignore this email: nobody can sign in without the code. CONNECT never asks for this code by phone or chat.</div>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: SUBJECT[purpose], text, html };
}

const ALREADY = {
  subject: 'You already have a CONNECT account',
  text: 'Someone (hopefully you) tried to create a CONNECT account with this email, but it already has one.\n\nOpen CONNECT and sign in instead. If you forgot your password, choose "Forgot password?".\n\nIf this wasn\'t you, you can ignore this email.',
};

export class SmtpMailProvider implements MailProvider {
  readonly delivers = true;
  private transport: Promise<import('nodemailer').Transporter>;

  constructor(private cfg: Config) {
    this.transport = import('nodemailer').then((nm) =>
      nm.createTransport({
        host: cfg.SMTP_HOST,
        port: cfg.SMTP_PORT,
        secure: cfg.SMTP_SECURE,
        auth: cfg.SMTP_USER ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS } : undefined,
        // Fail fast instead of hanging the sign-up screen when a host blocks mail ports.
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      }),
    );
  }

  private async send(to: string, m: { subject: string; text: string; html?: string }) {
    await (await this.transport).sendMail({ from: this.cfg.MAIL_FROM, to, ...m });
  }

  sendCode(to: string, code: string, purpose: CodePurpose) {
    return this.send(to, codeEmail(code, purpose));
  }

  sendAlreadyRegistered(to: string) {
    return this.send(to, ALREADY);
  }

  /** Used by `pnpm check:server`: connects and authenticates without sending anything. */
  async verify() {
    await (await this.transport).verify();
  }
}

/** Splits `Name <address>` (or a bare address) for providers that want them separately. */
export function parseFrom(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || undefined, email: m[2]!.trim() } : { email: from.trim() };
}

type Fetch = typeof fetch;

/**
 * Brevo transactional email over HTTPS (port 443). For hosts that block SMTP ports, such as
 * Render's free plan. Free Brevo plan: 300 emails/day; MAIL_FROM must be a verified Brevo sender.
 */
export class BrevoMailProvider implements MailProvider {
  readonly delivers = true;
  static readonly API = 'https://api.brevo.com/v3';

  constructor(
    private cfg: Config,
    private fetchFn: Fetch = fetch,
  ) {}

  private async call(path: string, init: RequestInit = {}) {
    const res = await this.fetchFn(`${BrevoMailProvider.API}${path}`, {
      ...init,
      headers: { 'api-key': this.cfg.BREVO_API_KEY ?? '', accept: 'application/json', 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${typeof body.message === 'string' ? body.message : 'unknown error'}`);
    return body;
  }

  private async send(to: string, m: { subject: string; text: string; html?: string }) {
    await this.call('/smtp/email', {
      method: 'POST',
      body: JSON.stringify({ sender: parseFrom(this.cfg.MAIL_FROM), to: [{ email: to }], subject: m.subject, textContent: m.text, ...(m.html ? { htmlContent: m.html } : {}) }),
    });
  }

  sendCode(to: string, code: string, purpose: CodePurpose) {
    return this.send(to, codeEmail(code, purpose));
  }

  sendAlreadyRegistered(to: string) {
    return this.send(to, ALREADY);
  }

  /** Used by `pnpm check:server`: checks the key and that MAIL_FROM is a verified sender, without sending. */
  async verify(): Promise<{ senderVerified: boolean | null }> {
    await this.call('/account');
    const from = parseFrom(this.cfg.MAIL_FROM).email.toLowerCase();
    try {
      const { senders } = (await this.call('/senders')) as { senders?: { email: string; active: boolean }[] };
      return { senderVerified: !!senders?.some((s) => s.email.toLowerCase() === from && s.active) };
    } catch {
      return { senderVerified: null };
    }
  }
}

/**
 * DEVELOPMENT ONLY. Prints codes to the server console instead of emailing them.
 * Config validation refuses this provider when NODE_ENV=production.
 */
export class ConsoleMailProvider implements MailProvider {
  readonly delivers = false;
  private log = new Logger('DevMail');
  /** Tests read codes from here instead of the console. */
  readonly outbox: { to: string; code?: string; purpose?: CodePurpose; kind: 'code' | 'already' }[] = [];

  async sendCode(to: string, code: string, purpose: CodePurpose) {
    this.outbox.push({ to, code, purpose, kind: 'code' });
    if (process.env.NODE_ENV !== 'test') this.log.warn(`[DEV ONLY — no email sent] ${purpose} code for ${to}: ${code}`);
  }

  async sendAlreadyRegistered(to: string) {
    this.outbox.push({ to, kind: 'already' });
    if (process.env.NODE_ENV !== 'test') this.log.warn(`[DEV ONLY — no email sent] ${to} already has an account`);
  }
}

export function createMailProvider(cfg: Config): MailProvider {
  if (cfg.MAIL_PROVIDER === 'smtp') return new SmtpMailProvider(cfg);
  if (cfg.MAIL_PROVIDER === 'brevo') return new BrevoMailProvider(cfg);
  return new ConsoleMailProvider();
}
