import type { AddressInfo } from 'node:net';
import { ConnectClient, type ReceivedContent } from '@connect/client';
import { MemoryKV } from '@connect/signal';
import { createApp, type CreateAppOptions } from '../src/bootstrap';
import { ConsoleMailProvider } from '../src/auth/mail';
import { FsBlobStore } from '../src/media/blob-store';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TEST_ENV = {
  NODE_ENV: 'test',
  JWT_SECRET: 'test-jwt-secret-0123456789abcdef0123456789',
  OTP_PEPPER: 'test-otp-pepper-0123456789abcdef0123456789',
  MAIL_PROVIDER: 'console',
  OTP_RESEND_COOLDOWN_SEC: '0',
};

export async function startServer(opts: Omit<CreateAppOptions, 'env' | 'memoryDb'> & { env?: Record<string, string> } = {}) {
  const mail = new ConsoleMailProvider();
  const mediaDir = mkdtempSync(join(tmpdir(), 'connect-media-'));
  const ctx = await createApp({ ...opts, env: { ...TEST_ENV, ...opts.env }, memoryDb: true, mail, logger: false, blobs: new FsBlobStore(mediaDir) });
  await ctx.app.listen(0, '127.0.0.1');
  const { port } = ctx.app.getHttpServer().address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  return {
    ...ctx,
    mail,
    url,
    mediaDir,
    lastCode: (email: string, purpose?: string) => [...mail.outbox].reverse().find((m) => m.to === email && m.kind === 'code' && (!purpose || m.purpose === purpose))?.code,
    close: async () => {
      await ctx.app.close();
      await ctx.db.close();
      rmSync(mediaDir, { recursive: true, force: true });
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof startServer>>;

let emailSeq = 0;
export const nextEmail = () => `user${Date.now().toString(36)}${emailSeq++}@example.test`;
export const PASSWORD = 'correct horse battery staple';

/**
 * Registers a new account through the real emailed-code sign-up, or links another
 * device to an existing one with its password.
 */
export async function signIn(srv: TestServer, email = nextEmail(), name = 'Test device') {
  const client = new ConnectClient(srv.url, new MemoryKV());
  const device = { name, platform: 'web' as const };
  let result;
  if (srv.lastCode(email, 'signup')) {
    result = await client.loginWithPassword(email, PASSWORD, device);
  } else {
    await client.requestEmailCode(email, 'signup', PASSWORD);
    result = await client.verifyEmailCode(email, 'signup', srv.lastCode(email, 'signup')!, device);
  }
  const inbox: ReceivedContent[] = [];
  client.on('content', (c) => inbox.push(c));
  return { client, result, email, inbox };
}

export async function online(client: ConnectClient) {
  if (client.state === 'online') return;
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('connect timeout')), 10_000);
    const off = client.on('connection', (s) => {
      if (s === 'online') {
        clearTimeout(t);
        off();
        resolve();
      }
    });
    client.connect();
  });
}

export async function waitFor<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, timeoutMs = 10_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

export const text = (client: ConnectClient, to: string, body: string, extra: Record<string, unknown> = {}) => ({
  t: 'text' as const,
  id: client.newId(),
  conversationWith: to,
  body,
  sentAt: Date.now(),
  ...extra,
});
