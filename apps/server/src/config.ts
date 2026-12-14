import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(4000),
    /** Postgres connection string. When absent, an embedded PGlite database is used (dev/test only). */
    DATABASE_URL: z.string().optional(),
    PGLITE_DIR: z.string().default('./.data/pglite'),
    REDIS_URL: z.string().optional(),
    /** HMAC secret for access tokens; >= 32 random bytes. */
    JWT_SECRET: z.string().min(32),
    /** Pepper for hashing emailed sign-in codes; >= 32 random bytes. Never reuse JWT_SECRET. */
    OTP_PEPPER: z.string().min(32),
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().default(15 * 60),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(60),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    TRUST_PROXY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Sign-in email delivery: "console" prints codes to the log (development only); "smtp" sends real email. */
    /** console: dev only. smtp: any SMTP server. brevo: Brevo's HTTPS API, for hosts that block SMTP ports (Render free). */
    MAIL_PROVIDER: z.enum(['console', 'smtp', 'brevo']).default('console'),
    BREVO_API_KEY: z.string().optional(),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    /** true for port 465 (implicit TLS); false for 587 (STARTTLS). */
    SMTP_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    /** Sender shown to users, e.g. "CONNECT <no-reply@example.com>". */
    MAIL_FROM: z.string().default('CONNECT <no-reply@localhost>'),
    /** Development: show the emailed code in the app when no mail provider is configured. Never active in production. */
    OTP_DEV_ECHO: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    /** Minimum seconds between emailed codes for one address. */
    OTP_RESEND_COOLDOWN_SEC: z.coerce.number().int().min(0).default(30),
    ENVELOPE_TTL_DAYS: z.coerce.number().int().default(30),
    /** Encrypted attachment storage: local filesystem (single node / dev) or any S3-compatible service. */
    /** Folder with the built web app (apps/web/dist). When set, this server also serves the website, on the same address as the API. */
    WEB_DIR: z.string().optional(),
    MEDIA_STORE: z.enum(['fs', 's3']).default('fs'),
    MEDIA_DIR: z.string().default('./.data/media'),
    /** Largest attachment accepted (plaintext bytes). */
    MEDIA_MAX_BYTES: z.coerce.number().int().positive().default(100 * 1024 * 1024),
    /** Attachments are deleted from the server this many days after upload. */
    MEDIA_TTL_DAYS: z.coerce.number().int().positive().default(30),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    /** Custom endpoint for MinIO, Cloudflare R2, Backblaze B2, etc. */
    S3_ENDPOINT: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    /** 'true' for MinIO and Supabase Storage. Parsed as text: z.coerce.boolean() would read "false" as true. */
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Comma-separated STUN URLs offered to clients (e.g. your coturn). Empty = host candidates only. */
    STUN_URLS: z.string().default(''),
    /** Comma-separated TURN URLs (coturn) and its static-auth-secret for time-limited REST credentials. */
    TURN_URLS: z.string().default(''),
    TURN_SECRET: z.string().optional(),
    /** LiveKit SFU for group calls. All three are required to enable group calls. */
    LIVEKIT_URL: z.string().optional(),
    LIVEKIT_API_KEY: z.string().optional(),
    LIVEKIT_API_SECRET: z.string().optional(),
    /** Web Push (VAPID). Generate with `npx web-push generate-vapid-keys`. Optional. */
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().default('mailto:admin@example.org'),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV === 'production') {
      if (c.MAIL_PROVIDER === 'console') ctx.addIssue({ code: 'custom', message: 'MAIL_PROVIDER=console is not allowed in production' });
      if (!c.DATABASE_URL) ctx.addIssue({ code: 'custom', message: 'DATABASE_URL is required in production' });
      if (c.JWT_SECRET === c.OTP_PEPPER) ctx.addIssue({ code: 'custom', message: 'JWT_SECRET and OTP_PEPPER must differ' });
    }
    if (c.TURN_URLS && !c.TURN_SECRET) ctx.addIssue({ code: 'custom', message: 'TURN_URLS requires TURN_SECRET' });
    if (c.MEDIA_STORE === 's3' && !c.S3_BUCKET) ctx.addIssue({ code: 'custom', message: 'MEDIA_STORE=s3 requires S3_BUCKET' });
    if (c.MEDIA_STORE === 's3' && c.S3_ENDPOINT && !(c.S3_ACCESS_KEY_ID && c.S3_SECRET_ACCESS_KEY)) ctx.addIssue({ code: 'custom', message: 'A custom S3_ENDPOINT needs S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY' });
    if (c.MAIL_PROVIDER === 'brevo' && !c.BREVO_API_KEY) ctx.addIssue({ code: 'custom', message: 'MAIL_PROVIDER=brevo requires BREVO_API_KEY' });
    if (c.MAIL_PROVIDER === 'smtp' && !c.SMTP_HOST) ctx.addIssue({ code: 'custom', message: 'MAIL_PROVIDER=smtp requires SMTP_HOST (plus SMTP_USER / SMTP_PASS for most providers)' });
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join('.') || 'config'}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${details}`);
  }
  return parsed.data;
}

export const CONFIG = Symbol('CONFIG');
