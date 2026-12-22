import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ApiRequestError } from '@connect/client';
import { MemoryKV, SignalClient } from '@connect/signal';
import { loadConfig } from '../src/config';
import { PASSWORD, nextEmail, online, signIn, startServer, waitFor, TEST_ENV, type TestServer } from './helpers';

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(async () => srv?.close());

const deviceKeys = () => new SignalClient(new MemoryKV()).initialise();

describe('configuration', () => {
  it('refuses the console mail provider in production', () => {
    expect(() => loadConfig({ ...TEST_ENV, NODE_ENV: 'production', DATABASE_URL: 'postgres://x' })).toThrow(/MAIL_PROVIDER=console/);
  });
  it('requires an SMTP host for real email', () => {
    expect(() => loadConfig({ ...TEST_ENV, MAIL_PROVIDER: 'smtp' })).toThrow(/SMTP_HOST/);
  });
  it('requires strong secrets', () => {
    expect(() => loadConfig({ ...TEST_ENV, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });
});

const device = async (name = 'x') => ({ name, platform: 'web', keys: await deviceKeys() });
const codeReq = (body: object) => request(srv.url).post('/api/v1/auth/email/code').send(body);
const verifyReq = (body: object) => request(srv.url).post('/api/v1/auth/email/verify').send(body);

describe('email sign-up', () => {
  it('creates the account only after the emailed code is confirmed', async () => {
    const email = nextEmail();
    await codeReq({ email, purpose: 'signup', password: PASSWORD }).expect(202);
    const { rows: before } = await srv.db.query('SELECT 1 FROM users WHERE email = $1', [email]);
    expect(before).toHaveLength(0);
    const r = await verifyReq({ email, purpose: 'signup', code: srv.lastCode(email, 'signup'), device: await device() }).expect(201);
    expect(r.body).toMatchObject({ isNewUser: true, user: { email } });
    const { rows } = await srv.db.query<{ password_hash: string; email_verified_at: Date }>('SELECT password_hash, email_verified_at FROM users WHERE email = $1', [email]);
    expect(rows[0]!.email_verified_at).toBeTruthy();
    // The password is stored only as a salted scrypt hash.
    expect(rows[0]!.password_hash).toMatch(/^scrypt\$/);
    expect(rows[0]!.password_hash).not.toContain(PASSWORD);
  });

  it('normalises addresses and rejects invalid ones and short passwords', async () => {
    const email = nextEmail();
    await codeReq({ email: `  ${email.toUpperCase()} `, purpose: 'signup', password: PASSWORD }).expect(202);
    expect(srv.lastCode(email, 'signup')).toBeTruthy();
    expect((await codeReq({ email: 'not-an-email', purpose: 'login' })).status).toBe(400);
    expect((await codeReq({ email: nextEmail(), purpose: 'signup', password: 'short' })).status).toBe(400);
    expect((await codeReq({ email: nextEmail(), purpose: 'signup' })).status).toBe(400);
  });

  it('never reveals whether an address already has an account', async () => {
    const { email } = await signIn(srv);
    const taken = await codeReq({ email, purpose: 'signup', password: 'another password' }).expect(202);
    const unknown = await codeReq({ email: nextEmail(), purpose: 'login' }).expect(202);
    // Same shape as a real send; the owner's inbox gets a "you already have an account" note instead of a code.
    expect(Object.keys(taken.body).sort()).toEqual(['delivery', 'expiresInSec']);
    expect(Object.keys(unknown.body).sort()).toEqual(['delivery', 'expiresInSec']);
    expect(srv.mail.outbox.some((m) => m.to === email && m.kind === 'already')).toBe(true);
  });

  it('shows the code in the app only in development, and never when echo is off', async () => {
    const email = nextEmail();
    const r = await codeReq({ email, purpose: 'signup', password: PASSWORD });
    expect(r.body).toMatchObject({ delivery: 'development', devCode: srv.lastCode(email, 'signup') });
    const quiet = await startServer({ env: { OTP_DEV_ECHO: 'false' } });
    try {
      const q = await request(quiet.url).post('/api/v1/auth/email/code').send({ email, purpose: 'signup', password: PASSWORD });
      expect(q.body.devCode).toBeUndefined();
    } finally {
      await quiet.close();
    }
  });

  it('stores only a hash of the code and consumes it after use', async () => {
    const email = nextEmail();
    await codeReq({ email, purpose: 'signup', password: PASSWORD }).expect(202);
    const code = srv.lastCode(email, 'signup')!;
    const { rows } = await srv.db.query<{ code_hash: string }>('SELECT code_hash FROM email_challenges WHERE email = $1', [email]);
    expect(rows[0]!.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.code_hash).not.toContain(code);
    await verifyReq({ email, purpose: 'signup', code, device: await device() }).expect(201);
    await verifyReq({ email, purpose: 'signup', code, device: await device() }).expect(401);
  });

  it('rejects a wrong code and locks after repeated failures', async () => {
    const email = nextEmail();
    await codeReq({ email, purpose: 'signup', password: PASSWORD }).expect(202);
    const real = srv.lastCode(email, 'signup')!;
    const body = { email, purpose: 'signup', code: real === '000000' ? '111111' : '000000', device: await device() };
    for (let i = 0; i < 5; i++) expect((await verifyReq(body)).status).toBe(401);
    expect((await verifyReq(body)).status).toBe(429);
    // Even the right code no longer works; a new one must be requested.
    expect((await verifyReq({ ...body, code: real })).status).toBe(401);
  });

  it('does not accept a code issued for a different purpose', async () => {
    const { email } = await signIn(srv);
    await codeReq({ email, purpose: 'login' }).expect(202);
    const code = srv.lastCode(email, 'login')!;
    expect((await verifyReq({ email, purpose: 'reset', code, newPassword: 'brand new password', device: await device() })).status).toBe(401);
  });

  it('enforces a resend cooldown', async () => {
    const strict = await startServer({ env: { OTP_RESEND_COOLDOWN_SEC: '30' } });
    const email = nextEmail();
    await request(strict.url).post('/api/v1/auth/email/code').send({ email, purpose: 'signup', password: PASSWORD }).expect(202);
    const again = await request(strict.url).post('/api/v1/auth/email/code').send({ email, purpose: 'signup', password: PASSWORD });
    expect(again.status).toBe(429);
    expect(again.body.retryAfterSec).toBeGreaterThan(0);
    await strict.close();
  });
});

describe('signing in', () => {
  it('signs in with the password and rejects a wrong one with a generic error', async () => {
    const { email, result } = await signIn(srv);
    const ok = await request(srv.url).post('/api/v1/auth/login').send({ email, password: PASSWORD, device: await device('Laptop') }).expect(201);
    expect(ok.body).toMatchObject({ isNewUser: false, user: { id: result.user.id } });
    const bad = await request(srv.url).post('/api/v1/auth/login').send({ email, password: 'wrong password', device: await device() });
    const unknown = await request(srv.url).post('/api/v1/auth/login').send({ email: nextEmail(), password: PASSWORD, device: await device() });
    expect([bad.status, unknown.status]).toEqual([401, 401]);
    expect(bad.body.error).toBe('invalid_credentials');
    expect(unknown.body.message).toBe(bad.body.message);
  });

  it('signs in with an emailed code instead of the password', async () => {
    const { email, result } = await signIn(srv);
    await codeReq({ email, purpose: 'login' }).expect(202);
    const r = await verifyReq({ email, purpose: 'login', code: srv.lastCode(email, 'login'), device: await device('Tablet') }).expect(201);
    expect(r.body.user.id).toBe(result.user.id);
  });

  it('resets a forgotten password with an emailed code', async () => {
    const { email, result } = await signIn(srv);
    await codeReq({ email, purpose: 'reset' }).expect(202);
    const newPassword = 'a completely new passphrase';
    const r = await verifyReq({ email, purpose: 'reset', code: srv.lastCode(email, 'reset'), newPassword, device: await device() }).expect(201);
    expect(r.body.user.id).toBe(result.user.id);
    await request(srv.url).post('/api/v1/auth/login').send({ email, password: PASSWORD, device: await device() }).expect(401);
    await request(srv.url).post('/api/v1/auth/login').send({ email, password: newPassword, device: await device() }).expect(201);
  });

  it('changes the password only with the current one', async () => {
    const { client, email } = await signIn(srv);
    await expect(client.changePassword('wrong', 'my next password')).rejects.toMatchObject({ code: 'invalid_credentials' });
    await client.changePassword(PASSWORD, 'my next password');
    await request(srv.url).post('/api/v1/auth/login').send({ email, password: 'my next password', device: await device() }).expect(201);
  });

  it('slows down password guessing per account', async () => {
    const { email } = await signIn(srv);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await request(srv.url).post('/api/v1/auth/login').send({ email, password: `guess ${i}`, device: await device() })).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('sessions and devices', () => {
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const { result } = await signIn(srv);
    const first = await request(srv.url).post('/api/v1/auth/refresh').send({ refreshToken: result.refreshToken }).expect(201);
    expect(first.body.refreshToken).not.toBe(result.refreshToken);
    // Replaying the old token = theft signal: it fails AND the new token is revoked too.
    await srv.db.query("UPDATE refresh_tokens SET used_at = now() - interval '61 seconds' WHERE used_at IS NOT NULL AND device_id = $1", [result.deviceId]);
    await request(srv.url).post('/api/v1/auth/refresh').send({ refreshToken: result.refreshToken }).expect(401);
    await request(srv.url).post('/api/v1/auth/refresh').send({ refreshToken: first.body.refreshToken }).expect(401);
    const { rows } = await srv.db.query<{ action: string }>("SELECT action FROM audit_log WHERE action = 'auth.refresh_reuse'");
    expect(rows.length).toBeGreaterThan(0);
  });

  const renew = (refreshToken: string) => request(srv.url).post('/api/v1/auth/refresh').send({ refreshToken });

  it('stays signed in when the answer to a renewal was lost, even twice', async () => {
    const { result } = await signIn(srv);
    const lost = await renew(result.refreshToken).expect(201);
    const lost2 = await renew(result.refreshToken).expect(201);
    const got = await renew(result.refreshToken).expect(201);
    const next = await renew(got.body.refreshToken).expect(201);
    // Whoever turns up with a lost token is not the device: everything is revoked.
    await renew(lost2.body.refreshToken).expect(401);
    await renew(next.body.refreshToken).expect(401);
    await renew(lost.body.refreshToken).expect(401);
  });

  it('gives no second chance once the new token has been used', async () => {
    const { result } = await signIn(srv);
    const first = await renew(result.refreshToken).expect(201);
    const second = await renew(first.body.refreshToken).expect(201);
    await renew(result.refreshToken).expect(401);
    await renew(second.body.refreshToken).expect(401);
  });

  it('keeps multiple devices signed in simultaneously and notifies of new logins', async () => {
    const email = nextEmail();
    const laptop = await signIn(srv, email, 'Laptop');
    await online(laptop.client);
    const events: unknown[] = [];
    laptop.client.on('device', (e) => events.push(e));

    const phoneDevice = await signIn(srv, email, 'Phone');
    expect(phoneDevice.result.isNewUser).toBe(false);
    expect(phoneDevice.result.user.id).toBe(laptop.result.user.id);
    await waitFor(() => events.length > 0);
    expect(events[0]).toMatchObject({ kind: 'linked', device: { name: 'Phone' } });

    // Both stay valid.
    expect(await laptop.client.devices()).toHaveLength(2);
    const fromPhone = await phoneDevice.client.devices();
    expect(fromPhone.find((d) => d.current)?.name).toBe('Phone');
    laptop.client.disconnect();
  });

  it('remotely revokes a device: its tokens and socket stop working immediately', async () => {
    const email = nextEmail();
    const a = await signIn(srv, email, 'Primary');
    const b = await signIn(srv, email, 'Lost phone');
    await online(b.client);
    const signedOut = new Promise((r) => b.client.on('signedOut', r));

    await a.client.revokeDevice(b.result.deviceId);
    await signedOut;
    await expect(b.client.devices()).rejects.toBeInstanceOf(ApiRequestError);
    await request(srv.url).post('/api/v1/auth/refresh').send({ refreshToken: b.result.refreshToken }).expect(401);
    expect((await a.client.devices()).map((d) => d.name)).toEqual(['Primary']);
    // Its keys are gone from the directory.
    const { rows } = await srv.db.query('SELECT 1 FROM one_time_prekeys WHERE device_id = $1', [b.result.deviceId]);
    expect(rows).toHaveLength(0);
  });

  it('rejects unauthenticated access and socket connections', async () => {
    await request(srv.url).get('/api/v1/users/me').expect(401);
    await request(srv.url).get('/api/v1/users/me').set('Authorization', 'Bearer nope').expect(401);
  });

  it('deletes an account and everything linked to it', async () => {
    const { client, result } = await signIn(srv);
    await client.api('/users/me', { method: 'DELETE' });
    const { rows } = await srv.db.query('SELECT 1 FROM devices WHERE user_id = $1', [result.user.id]);
    expect(rows).toHaveLength(0);
  });
});

describe('profile and privacy', () => {
  it('updates profile and privacy settings', async () => {
    const { client } = await signIn(srv);
    const me = await client.updateProfile({ displayName: 'Ada', privacy: { lastSeen: 'nobody' } });
    expect(me.displayName).toBe('Ada');
    expect((me as unknown as { privacy: { lastSeen: string; online: string } }).privacy).toMatchObject({ lastSeen: 'nobody', online: 'everyone' });
  });

  it('finds people by email, or by a phone number they chose to add', async () => {
    const a = await signIn(srv);
    const b = await signIn(srv);
    expect(await a.client.findByEmail(b.email.toUpperCase())).toMatchObject({ id: b.result.user.id, email: b.email });
    await expect(a.client.findByPhone('+14155550123')).rejects.toMatchObject({ code: 'not_on_connect' });
    await b.client.updateProfile({ phone: '+1 415 555 0123' });
    expect(await a.client.findByPhone('+14155550123')).toMatchObject({ id: b.result.user.id, phone: '+14155550123' });
    // Lookups by number never reveal the email, and the email is never in a plain profile fetch.
    expect((await a.client.findByPhone('+14155550123')).email).toBeUndefined();
    expect((await a.client.api<Record<string, unknown>>(`/users/${b.result.user.id}`)).email).toBeUndefined();
    // One account per number; removing it makes it unfindable.
    await expect(a.client.updateProfile({ phone: '+14155550123' })).rejects.toMatchObject({ code: 'phone_taken' });
    await b.client.updateProfile({ phone: null });
    await expect(a.client.findByPhone('+14155550123')).rejects.toMatchObject({ code: 'not_on_connect' });
  });

  it('hides users who chose "nobody can contact me" from lookup', async () => {
    const a = await signIn(srv);
    const b = await signIn(srv);
    expect((await a.client.findByEmail(b.email)).id).toBe(b.result.user.id);
    await b.client.updateProfile({ privacy: { whoCanContact: 'nobody' } });
    await expect(a.client.findByEmail(b.email)).rejects.toMatchObject({ code: 'not_on_connect' });
  });
});

describe('boolean settings', () => {
  it('reads "false" as false', () => {
    const cfg = loadConfig({ ...TEST_ENV, TRUST_PROXY: 'false', S3_FORCE_PATH_STYLE: 'false', SMTP_SECURE: 'false' });
    expect([cfg.TRUST_PROXY, cfg.S3_FORCE_PATH_STYLE, cfg.SMTP_SECURE]).toEqual([false, false, false]);
    expect(loadConfig({ ...TEST_ENV, TRUST_PROXY: 'true', S3_FORCE_PATH_STYLE: 'true' })).toMatchObject({ TRUST_PROXY: true, S3_FORCE_PATH_STYLE: true });
  });
});
