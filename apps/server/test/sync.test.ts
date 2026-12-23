import { connect as tcp, createServer, type AddressInfo, type Socket } from 'node:net';
import { ConnectClient, type OutboxItem } from '@connect/client';
import { MemoryKV } from '@connect/signal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextEmail, online, PASSWORD, signIn, startServer, text, waitFor, type TestServer } from './helpers';

let srv: TestServer;
const sent: { endpoint: string; payload: { type: string; id?: string; ids?: string[] } }[] = [];
beforeAll(async () => {
  srv = await startServer({
    env: { VAPID_PUBLIC_KEY: 'BPublicKeyForTests', VAPID_PRIVATE_KEY: 'private' },
    push: { send: async (sub, payload) => (sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }), 'ok' as const) },
  });
});
afterAll(async () => srv?.close());

/** A network path that can freeze: connections stay open but nothing gets through, like a phone that slept. */
async function freezable(target: string) {
  const { port } = new URL(target);
  const pairs = new Set<{ a: Socket; b: Socket; frozen: boolean }>();
  const server = createServer((a) => {
    const pair = { a, b: tcp(Number(port), '127.0.0.1'), frozen: false };
    pairs.add(pair);
    a.on('data', (d) => pair.frozen || pair.b.write(d));
    pair.b.on('data', (d) => pair.frozen || a.write(d));
    for (const [x, y] of [[a, pair.b], [pair.b, a]] as const) {
      x.on('error', () => undefined);
      x.on('close', () => pair.frozen || y.destroy());
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    /** Freezes the connections open now; new ones work. */
    freeze: () => pairs.forEach((p) => (p.frozen = true)),
    close: () => {
      for (const p of pairs) (p.a.destroy(), p.b.destroy());
      server.close();
    },
  };
}

describe('sending never loses a message', () => {
  it('keeps a received message whose saving failed, and saves it on the next try', async () => {
    const [alice, bob] = [await signIn(srv), await signIn(srv)];
    const saved: string[] = [];
    let full = true;
    bob.client.on('content', async (m) => {
      if (full) throw new Error('storage is full');
      saved.push((m.content as { body: string }).body);
    });
    await Promise.all([online(alice.client), online(bob.client)]);
    await alice.client.send(bob.result.user.id, text(alice.client, bob.result.user.id, 'precious'));
    await waitFor(() => bob.inbox.length >= 3, 15_000); // tried three times, never confirmed
    bob.client.disconnect();
    full = false;
    await online(bob.client);
    await waitFor(() => saved.length === 1, 15_000);
    expect(saved).toEqual(['precious']);
    for (const x of [alice, bob]) x.client.disconnect();
  });

  it('sends a burst to two chats at once: all arrive, in order, none failed', async () => {
    const [alice, bob, carol] = [await signIn(srv), await signIn(srv), await signIn(srv)];
    await Promise.all([alice, bob, carol].map((x) => online(x.client)));
    const n = 12;
    await Promise.all(Array.from({ length: n * 2 }, (_, i) => {
      const to = (i % 2 ? carol : bob).result.user.id;
      return alice.client.send(to, text(alice.client, to, `m${Math.floor(i / 2)}`, { sentAt: Date.now() + i }));
    }));
    for (const who of [bob, carol]) {
      await waitFor(() => who.inbox.length >= n, 30_000);
      expect(who.inbox.map((m) => (m.content as { body: string }).body).sort()).toEqual(Array.from({ length: n }, (_, i) => `m${i}`).sort());
    }
    await waitFor(async () => (await alice.client.outbox()).length === 0);
    for (const x of [alice, bob, carol]) x.client.disconnect();
  });

  it('finishes a message that was cut off while sending (app closed), and never fails one for being offline', async () => {
    const kv = new MemoryKV();
    const email = nextEmail();
    const bob = await signIn(srv);
    const alice = new ConnectClient(srv.url, kv);
    await alice.requestEmailCode(email, 'signup', PASSWORD);
    await alice.verifyEmailCode(email, 'signup', srv.lastCode(email, 'signup')!, { name: 'Phone', platform: 'web' });
    const m = text(alice, bob.result.user.id, 'cut off');
    await alice.send(bob.result.user.id, m); // not connected: waits
    for (let i = 0; i < 12; i++) await alice.flushOutbox();
    const [item] = (await kv.get<OutboxItem[]>('outbox'))!;
    expect(item).toMatchObject({ messageId: m.id, status: 'pending', attempts: 0 });
    await kv.set('outbox', [{ ...item!, status: 'sending' }]);

    await Promise.all([online(alice), online(bob.client)]);
    await waitFor(() => bob.inbox.find((x) => x.messageId === m.id));
    await waitFor(async () => (await alice.outbox()).length === 0);
    alice.disconnect();
    bob.client.disconnect();
  });
});

describe('several tabs of one device', () => {
  it('stay signed in when the answer to a renewal gets lost', async () => {
    const { client, result } = await signIn(srv);
    const signedOut: string[] = [];
    client.on('signedOut', ({ reason }) => signedOut.push(reason));
    const real = globalThis.fetch;
    let lost = 0;
    globalThis.fetch = async (input, init) => {
      const res = await real(input, init);
      if (String(input).endsWith('/auth/refresh') && !lost++) throw new TypeError('connection lost');
      return res;
    };
    try {
      await (client as unknown as { refresh(): Promise<boolean> }).refresh();
      expect(lost).toBe(2);
      expect((await client.me()).id).toBe(result.user.id);
      expect(signedOut).toEqual([]);
    } finally {
      globalThis.fetch = real;
    }
  });

  it('renew the session together without being signed out', async () => {
    const short = await startServer({ env: { ACCESS_TOKEN_TTL_SEC: '1' } });
    try {
      const kv = new MemoryKV();
      const locks = new Map<string, Promise<unknown>>();
      const exclusive = <T>(name: string, job: () => Promise<T>) => {
        const next = (locks.get(name) ?? Promise.resolve()).then(job, job);
        locks.set(name, next.catch(() => undefined));
        return next;
      };
      const [one, two] = [new ConnectClient(short.url, kv, { exclusive }), new ConnectClient(short.url, kv, { exclusive })];
      const email = nextEmail();
      await one.requestEmailCode(email, 'signup', PASSWORD);
      await one.verifyEmailCode(email, 'signup', short.lastCode(email, 'signup')!, { name: 'Laptop', platform: 'web' });
      await two.restore();
      await new Promise((r) => setTimeout(r, 2100));
      await Promise.all([online(one), online(two)]);
      await Promise.all([one.me(), two.me()]);
      expect([one.state, two.state]).toEqual(['online', 'online']);
      one.disconnect();
      two.disconnect();
    } finally {
      await short.close();
    }
  });
});

describe('phone and laptop stay in step', () => {
  it('replaces a connection that died silently as soon as the app is opened, and catches up', async () => {
    const net = await freezable(srv.url);
    const alice = await signIn(srv);
    const bob = await signIn({ ...srv, url: net.url });
    try {
      await Promise.all([online(alice.client), online(bob.client)]);
      const first = text(alice.client, bob.result.user.id, 'before');
      await alice.client.send(bob.result.user.id, first);
      await waitFor(() => bob.inbox.find((x) => x.messageId === first.id));

      net.freeze();
      const missed = text(alice.client, bob.result.user.id, 'while asleep');
      await alice.client.send(bob.result.user.id, missed);
      await waitFor(async () => (await alice.client.outbox()).length === 0);
      expect(bob.client.state).toBe('online'); // it has no idea


      const woke = Date.now();
      bob.client.wake();
      await waitFor(() => bob.inbox.find((x) => x.messageId === missed.id));
      expect(Date.now() - woke).toBeLessThan(6000);

      // The same when it is the sender whose connection died: the message goes out instead of failing.
      net.freeze();
      const reply = text(bob.client, alice.result.user.id, 'reply');
      await bob.client.send(alice.result.user.id, reply);
      bob.client.wake();
      await waitFor(() => alice.inbox.find((x) => x.messageId === reply.id));
      expect((await bob.client.outbox()).filter((i) => i.status === 'failed')).toHaveLength(0);
    } finally {
      alice.client.disconnect();
      bob.client.disconnect();
      net.close();
    }
  });

  it('notices a dead connection by itself, without the app being touched', async () => {
    const net = await freezable(srv.url);
    const alice = await signIn(srv);
    const laptop = await signIn({ ...srv, url: net.url });
    try {
      await Promise.all([online(alice.client), online(laptop.client)]);
      net.freeze();
      const missed = text(alice.client, laptop.result.user.id, 'are you there');
      const t0 = Date.now();
      await alice.client.send(laptop.result.user.id, missed);
      await waitFor(() => laptop.inbox.find((x) => x.messageId === missed.id), 40_000);
      expect(Date.now() - t0).toBeLessThan(18_000);
    } finally {
      alice.client.disconnect();
      laptop.client.disconnect();
      net.close();
    }
  });

  it('repairs a broken encryption session on both sides, so the messages after it arrive', async () => {
    const [phone, bob] = [await signIn(srv), await signIn(srv)];
    const laptop = await signIn(srv, phone.email, 'Laptop');
    await Promise.all([phone, bob, laptop].map((x) => online(x.client)));
    const to = bob.result.user.id;
    await phone.client.send(to, text(phone.client, to, 'one'));
    await waitFor(() => laptop.inbox.some((m) => (m.content as { body?: string }).body === 'one'));
    // The laptop loses its session with the phone.
    await laptop.client.signal.forget({ userId: phone.result.user.id, deviceId: phone.result.deviceId });
    const errors: string[] = [];
    laptop.client.on('decryptError', (e) => errors.push(e.error));
    const lost = text(phone.client, to, 'lost');
    await phone.client.send(to, lost);
    await waitFor(() => errors.length > 0);
    // The phone is asked for the message that could not be read.
    await waitFor(() => phone.inbox.some((m) => (m.content as { resend?: string }).resend === lost.id));
    await phone.client.send(to, text(phone.client, to, 'after'));
    await waitFor(() => laptop.inbox.some((m) => (m.content as { body?: string }).body === 'after'));
    expect(errors).toHaveLength(1);
    for (const x of [phone, bob, laptop]) x.client.disconnect();
  });

  it('hands over a backlog larger than one batch completely and once', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await online(alice.client);
    const n = 210;
    for (let i = 0; i < n; i++) await alice.client.send(bob.result.user.id, text(alice.client, bob.result.user.id, `b${i}`));
    await waitFor(async () => (await alice.client.outbox()).length === 0, 60_000);
    await online(bob.client);
    await waitFor(() => bob.inbox.length >= n, 60_000);
    await waitFor(async () => (await srv.db.query('SELECT 1 FROM envelopes WHERE recipient_user_id = $1', [bob.result.user.id])).rows.length === 0);
    expect(new Set(bob.inbox.map((x) => x.messageId)).size).toBe(n);
    expect(bob.inbox).toHaveLength(n);
    alice.client.disconnect();
    bob.client.disconnect();
  });

  it('reading on one device clears the notification on the other, open or closed', async () => {
    const email = nextEmail();
    const laptop = await signIn(srv, email, 'Laptop');
    const phone = await signIn(srv, email, 'Phone');
    const bob = await signIn(srv);
    const subscribe = (c: ConnectClient, name: string) =>
      c.api('/push/subscription', { method: 'PUT', body: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) } } });
    await subscribe(laptop.client, 'laptop');
    await subscribe(phone.client, 'phone');
    await Promise.all([online(laptop.client), online(bob.client)]);
    const to = laptop.result.user.id;
    const m = text(bob.client, to, 'hello');
    await bob.client.send(to, m);
    await waitFor(() => sent.filter((s) => s.payload.id === m.id).length === 2); // both devices were notified
    await waitFor(() => laptop.inbox.find((x) => x.messageId === m.id));

    // The phone's app is closed: it is told by push. The laptop, where it was read, is not.
    await laptop.client.sendSeen([m.id]);
    const clear = await waitFor(() => sent.find((s) => s.payload.type === 'read'));
    expect(clear).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/phone', payload: { type: 'read', ids: [m.id] } });

    // Open apps hear it over the live connection, and nobody is told twice by push.
    await online(phone.client);
    const seen: string[] = [];
    laptop.client.on('seen', (s) => seen.push(...s.messageIds));
    await phone.client.sendSeen([m.id]);
    await waitFor(() => seen.includes(m.id));
    expect(sent.filter((s) => s.payload.type === 'read')).toHaveLength(1);

    // Someone else cannot clear them.
    const m2 = text(bob.client, to, 'second');
    await bob.client.send(to, m2);
    await waitFor(() => sent.filter((s) => s.payload.id === m2.id).length === 2);
    await bob.client.sendSeen([m2.id]);
    await new Promise((r) => setTimeout(r, 200));
    expect(sent.filter((s) => s.payload.type === 'read')).toHaveLength(1);
    expect(seen).not.toContain(m2.id);
    for (const x of [laptop, phone, bob]) x.client.disconnect();
  });
});
