/**
 * `pnpm check:server`: checks this server's configuration and tells you what is still missing
 * for a fully working deployment. It never sends an email and never prints a secret.
 */
import { loadConfig, type Config } from '../src/config';
import { BrevoMailProvider, SmtpMailProvider, parseFrom } from '../src/auth/mail';

type Level = 'ok' | 'warn' | 'fail' | 'info';
const results: { level: Level; area: string; text: string; fix?: string }[] = [];
const add = (level: Level, area: string, text: string, fix?: string) => results.push({ level, area, text, fix });

const color = (c: number, s: string) => (process.stdout.isTTY ? `\x1b[${c}m${s}\x1b[0m` : s);
const icon: Record<Level, string> = { ok: color(32, '✓'), warn: color(33, '!'), fail: color(31, '✗'), info: color(36, 'i') };

async function checkDatabase(cfg: Config) {
  if (!cfg.DATABASE_URL) {
    add(
      cfg.NODE_ENV === 'production' ? 'fail' : 'warn',
      'Database',
      'Using the embedded development database (PGlite in apps/server/.data). Fine for testing on this PC; not for real users.',
      'Create a PostgreSQL 15+ database (Neon, Supabase, Railway, AWS RDS, or Docker) and set DATABASE_URL in apps/server/.env.',
    );
    return;
  }
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 8000 });
  try {
    await client.connect();
    const v = (await client.query<{ v: string }>("SELECT current_setting('server_version') AS v")).rows[0]!.v;
    const major = Number(v.split('.')[0]);
    add(major >= 15 ? 'ok' : 'warn', 'Database', `Connected to PostgreSQL ${v}.`, major >= 15 ? undefined : 'Use PostgreSQL 15 or newer.');
    const has = (await client.query<{ t: string | null }>(`SELECT to_regclass('public.schema_migrations') AS t`)).rows[0]!.t;
    if (has) {
      const n = (await client.query<{ n: string }>('SELECT count(*)::text AS n FROM schema_migrations')).rows[0]!.n;
      add('ok', 'Database', `${n} migrations applied (new ones apply automatically when the server starts).`);
    } else {
      add('info', 'Database', 'Empty database: tables are created automatically the first time the server starts.');
    }
  } catch (e) {
    add('fail', 'Database', `Cannot connect with DATABASE_URL: ${(e as Error).message}`, 'Check host, port, user, password and database name. Hosted databases usually need ?sslmode=require at the end.');
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function checkMail(cfg: Config) {
  const area = 'Sign-in (email)';
  if (cfg.MAIL_PROVIDER === 'console') {
    add(
      cfg.NODE_ENV === 'production' ? 'fail' : 'warn',
      area,
      'No email provider: sign-up and sign-in codes are NOT emailed. They appear in the server log and, in development, on the sign-in screen.',
      'Set MAIL_PROVIDER=smtp plus SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM in apps/server/.env (free: a Gmail App Password, or Brevo). See docs/GO-LIVE.md step 1.',
    );
    return;
  }
  if (cfg.MAIL_PROVIDER === 'brevo') {
    try {
      const { senderVerified } = await new BrevoMailProvider(cfg).verify();
      add('ok', area, `Brevo API key works; codes are sent over HTTPS from ${cfg.MAIL_FROM}.`);
      if (senderVerified === false)
        add('fail', area, `${parseFrom(cfg.MAIL_FROM).email} is not a verified sender in Brevo, so emails will be refused.`, 'In Brevo: Settings → Senders, domains & dedicated IPs → Senders → Add a sender with this exact address, then click the link Brevo emails you.');
    } catch (e) {
      add('fail', area, `Brevo check failed: ${(e as Error).message}`, 'Create a new API key in Brevo (Settings → SMTP & API → API Keys) and set BREVO_API_KEY.');
    }
    return;
  }
  // Logs in to the SMTP server without sending anything.
  try {
    await new SmtpMailProvider(cfg).verify();
    add('ok', area, `SMTP login to ${cfg.SMTP_HOST}:${cfg.SMTP_PORT} works; codes will be sent from ${cfg.MAIL_FROM}.`);
    if (/@(gmail|googlemail)\.com/i.test(cfg.SMTP_USER ?? '') && !(cfg.MAIL_FROM ?? '').toLowerCase().includes((cfg.SMTP_USER ?? '').toLowerCase()))
      add('warn', area, 'Gmail rewrites the From address to your Gmail account unless MAIL_FROM uses that same address.', 'Set MAIL_FROM=CONNECT <your Gmail address>.');
    if (/localhost$/i.test(cfg.MAIL_FROM ?? '')) add('warn', area, 'MAIL_FROM ends in @localhost, so many inboxes will reject or spam the codes.', 'Use an address on a real domain you send from.');
  } catch (e) {
    const msg = (e as Error).message;
    const auth = /auth|535|534|credentials|username and password/i.test(msg);
    add(
      'fail',
      area,
      `SMTP check failed: ${msg.replace(cfg.SMTP_PASS ?? '\u0000', '***')}`,
      auth
        ? 'The username or password was refused. For Gmail, SMTP_PASS must be a 16-character App Password (Google Account → Security → 2-Step Verification → App passwords), not your normal password.'
        : 'Check SMTP_HOST and SMTP_PORT (587 with SMTP_SECURE=false, or 465 with SMTP_SECURE=true), and that this network allows outgoing mail ports.',
    );
  }
}

async function checkRest(cfg: Config) {
  add(cfg.NODE_ENV === 'production' ? 'ok' : 'info', 'Mode', `NODE_ENV=${cfg.NODE_ENV}${cfg.NODE_ENV === 'production' ? '' : ' (set NODE_ENV=production on the real server)'}.`);
  if (cfg.JWT_SECRET === cfg.OTP_PEPPER) add('fail', 'Secrets', 'JWT_SECRET and OTP_PEPPER are identical.', 'Generate two different random values.');
  else add('ok', 'Secrets', 'JWT_SECRET and OTP_PEPPER are set and different.');
  if (cfg.NODE_ENV === 'production' && cfg.OTP_DEV_ECHO) add('info', 'Secrets', 'OTP_DEV_ECHO is ignored in production; codes are never shown in the app there.');

  const origins = cfg.CORS_ORIGINS.split(',').map((o) => o.trim());
  const web = origins.filter((o) => /^https:\/\/(?!localhost)/.test(o));
  if (cfg.NODE_ENV === 'production' && !web.length) add('warn', 'Web access', 'No https:// website origin in CORS_ORIGINS.', 'Add your web app address, e.g. https://chat.example.com.');
  else add('ok', 'Web access', `${origins.length} allowed origins${web.length ? ` (incl. ${web.join(', ')})` : ''}.`);
  if (!origins.some((o) => o.includes('tauri'))) add('warn', 'Web access', 'Desktop app origins missing from CORS_ORIGINS.', 'Add http://tauri.localhost,tauri://localhost.');
  if (!origins.some((o) => o.startsWith('capacitor://') || o === 'https://localhost' || o === 'http://localhost')) add('warn', 'Web access', 'Mobile app origins missing from CORS_ORIGINS.', 'Add https://localhost,capacitor://localhost,http://localhost.');

  if (cfg.MEDIA_STORE === 's3') {
    // Lists at most one object: proves the endpoint, keys and bucket without writing anything.
    try {
      const { S3Client, ListObjectsV2Command } = await import('@aws-sdk/client-s3');
      const s3 = new S3Client({
        region: cfg.S3_REGION,
        endpoint: cfg.S3_ENDPOINT,
        forcePathStyle: cfg.S3_FORCE_PATH_STYLE,
        credentials: cfg.S3_ACCESS_KEY_ID && cfg.S3_SECRET_ACCESS_KEY ? { accessKeyId: cfg.S3_ACCESS_KEY_ID, secretAccessKey: cfg.S3_SECRET_ACCESS_KEY } : undefined,
      });
      await s3.send(new ListObjectsV2Command({ Bucket: cfg.S3_BUCKET, MaxKeys: 1 }));
      add('ok', 'Media', `Connected to bucket "${cfg.S3_BUCKET}"${cfg.S3_ENDPOINT ? ` at ${new URL(cfg.S3_ENDPOINT).host}` : ''}. Files are encrypted on the device before upload.`);
    } catch (e) {
      const err = e as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
      const status = err.$metadata?.httpStatusCode;
      add(
        'fail',
        'Media',
        `Cannot use bucket "${cfg.S3_BUCKET}": ${err.name ?? 'error'}${status ? ` (HTTP ${status})` : ''}${err.message && err.message !== 'UnknownError' ? ` ${err.message}` : ''}`,
        status === 403 || /signature|accessdenied|invalidaccesskey/i.test(`${err.name} ${err.message}`)
          ? 'The access key or secret was refused. Create a new S3 access key in Supabase → Storage → S3 Configuration and copy both values again.'
          : status === 404 || /nosuchbucket/i.test(`${err.name}`)
            ? 'No bucket with that name. Check S3_BUCKET matches the bucket name in Supabase → Storage exactly.'
            : 'Check S3_ENDPOINT, S3_REGION and S3_FORCE_PATH_STYLE=true.',
      );
    }
  } else add(cfg.NODE_ENV === 'production' ? 'warn' : 'info', 'Media', `Encrypted files are stored on this machine (${cfg.MEDIA_DIR}).`, cfg.NODE_ENV === 'production' ? 'Fine for one server with a backed-up disk; use MEDIA_STORE=s3 (R2, S3, B2, MinIO) to scale.' : undefined);

  if (cfg.TURN_URLS) add('ok', 'Calls', 'TURN relay configured: calls work across mobile data and strict networks.');
  else add('warn', 'Calls', 'No TURN server: 1:1 calls only connect when both sides can reach each other directly (often fails on mobile data).', 'Run coturn (included in docker-compose.yml) and set TURN_URLS and TURN_SECRET.');
  if (cfg.LIVEKIT_URL && cfg.LIVEKIT_API_KEY && cfg.LIVEKIT_API_SECRET) add('ok', 'Calls', 'LiveKit configured: group calls enabled.');
  else add('info', 'Calls', 'Group calls are off (no LiveKit).', 'Optional: set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.');

  if (cfg.VAPID_PUBLIC_KEY && cfg.VAPID_PRIVATE_KEY) add('ok', 'Notifications', 'Web Push configured.');
  else add('info', 'Notifications', 'Background web notifications are off (no VAPID keys).', 'Optional: run `npx web-push generate-vapid-keys` and set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY.');
  if (!cfg.REDIS_URL) add('info', 'Scaling', 'No Redis: fine for a single server instance.');
  if (cfg.NODE_ENV === 'production' && !cfg.TRUST_PROXY) add('info', 'Scaling', 'TRUST_PROXY=false. Set it to true when running behind nginx/Caddy/a load balancer.');
}

async function main() {
  let cfg: Config;
  try {
    cfg = loadConfig();
  } catch (e) {
    console.log(`${icon.fail} ${(e as Error).message}`);
    console.log('\nFix apps/server/.env (see .env.example), then run `pnpm check:server` again.');
    process.exit(1);
  }
  await checkRest(cfg);
  await checkDatabase(cfg);
  await checkMail(cfg);

  console.log(color(1, '\nCONNECT server check\n'));
  let area = '';
  for (const r of results) {
    if (r.area !== area) console.log(color(1, `${r.area}`));
    area = r.area;
    console.log(`  ${icon[r.level]} ${r.text}`);
    if (r.fix && r.level !== 'ok') console.log(`      → ${r.fix}`);
  }
  const fails = results.filter((r) => r.level === 'fail').length;
  const warns = results.filter((r) => r.level === 'warn').length;
  console.log(`\n${fails ? color(31, `${fails} problem(s) block real use.`) : color(32, 'Nothing blocks startup.')}${warns ? ` ${warns} thing(s) to set up before real users.` : ''}\n`);
  process.exit(fails ? 1 : 0);
}

void main();
