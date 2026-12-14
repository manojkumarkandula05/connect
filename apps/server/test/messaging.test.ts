import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { nextEmail, online, signIn, startServer, text, waitFor, type TestServer } from './helpers';

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(async () => srv?.close());

describe('end-to-end encrypted messaging', () => {
  it('delivers a message in real time; the server only ever holds ciphertext', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await Promise.all([online(alice.client), online(bob.client)]);

    const secret = 'meet at the north gate at 7';
    const receipts: unknown[] = [];
    alice.client.on('receipt', (r) => receipts.push(r));

    // Spy on what the server stores while the message is in flight.
    const stored: string[] = [];
    const origQuery = srv.db.query.bind(srv.db);
    srv.db.query = (async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT INTO envelopes')) stored.push(JSON.stringify(params));
      return origQuery(sql, params);
    }) as typeof srv.db.query;
    const origTx = srv.db.transaction.bind(srv.db);
    srv.db.transaction = ((fn) =>
      origTx((tx) =>
        fn({
          query: (sql: string, params?: unknown[]) => {
            if (sql.includes('INSERT INTO envelopes')) stored.push(JSON.stringify(params));
            return tx.query(sql, params);
          },
        } as never),
      )) as typeof srv.db.transaction;

    const msg = text(alice.client, bob.result.user.id, secret);
    await alice.client.send(bob.result.user.id, msg);
    const got = await waitFor(() => bob.inbox.find((m) => m.messageId === msg.id));
    srv.db.query = origQuery;
    srv.db.transaction = origTx;

    expect(got.content).toMatchObject({ t: 'text', body: secret });
    expect(got.peerUserId).toBe(alice.result.user.id);
    expect(stored.length).toBeGreaterThan(0);
    for (const s of stored) expect(s).not.toContain(secret);

    // Delivery receipt flows back once Bob's device acknowledged it, and the envelope is deleted.
    await waitFor(() => receipts.find((r) => (r as { messageIds: string[] }).messageIds.includes(msg.id)));
    const { rows } = await srv.db.query('SELECT 1 FROM envelopes WHERE message_id = $1', [msg.id]);
    expect(rows).toHaveLength(0);

    // Reply direction + read receipt.
    const reply = text(bob.client, alice.result.user.id, 'on my way');
    await bob.client.send(alice.result.user.id, reply);
    await waitFor(() => alice.inbox.find((m) => m.messageId === reply.id));
    await alice.client.sendReceipt(bob.result.user.id, [reply.id], 'read');
    alice.client.disconnect();
    bob.client.disconnect();
  });

  it('hands read receipts to a device that was offline when they were sent, so all devices show the same ticks', async () => {
    const email = nextEmail();
    const laptop = await signIn(srv, email, 'Laptop');
    const phone = await signIn(srv, email, 'Phone');
    const bob = await signIn(srv);
    await Promise.all([online(laptop.client), online(bob.client)]);

    const msg = text(laptop.client, bob.result.user.id, 'are you there?');
    await laptop.client.send(bob.result.user.id, msg);
    await waitFor(() => bob.inbox.find((m) => m.messageId === msg.id));

    const laptopTicks: { status: string; messageIds: string[] }[] = [];
    laptop.client.on('receipt', (r) => laptopTicks.push(r));
    await bob.client.sendReceipt(laptop.result.user.id, [msg.id], 'read');
    await waitFor(() => laptopTicks.find((r) => r.status === 'read' && r.messageIds.includes(msg.id)));

    // The phone was offline (or asleep) the whole time; it gets the same blue ticks as soon as it connects.
    const phoneTicks: { status: string; messageIds: string[] }[] = [];
    phone.client.on('receipt', (r) => phoneTicks.push(r));
    await online(phone.client);
    await waitFor(() => phoneTicks.find((r) => r.status === 'read' && r.messageIds.includes(msg.id)));

    // Handed over once, then removed from the queue.
    const { rows } = await srv.db.query('SELECT 1 FROM receipt_queue WHERE device_id = $1', [phone.result.deviceId]);
    expect(rows).toHaveLength(0);
    for (const c of [laptop.client, phone.client, bob.client]) c.disconnect();
  });

  it('stores messages for offline devices and delivers on reconnect (emergency first)', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await online(alice.client);

    const normal = text(alice.client, bob.result.user.id, 'normal');
    await alice.client.send(bob.result.user.id, normal);
    await waitFor(async () => ((await alice.client.outbox()).length === 0 ? true : undefined));
    const sos = { t: 'sos' as const, id: alice.client.newId(), conversationWith: bob.result.user.id, body: 'SOS: need help', location: { lat: 51.5, lng: -0.12 }, sentAt: Date.now() };
    await alice.client.send(bob.result.user.id, sos, 'emergency');
    await waitFor(async () => ((await alice.client.outbox()).length === 0 ? true : undefined));

    const order: string[] = [];
    bob.client.on('content', (c) => order.push(c.messageId));
    await online(bob.client);
    await waitFor(() => order.length === 2);
    expect(order).toEqual([sos.id, normal.id]);
    expect(bob.inbox.find((m) => m.messageId === sos.id)!.priority).toBe('emergency');
    alice.client.disconnect();
    bob.client.disconnect();
  });

  it('fans out to every recipient device and syncs to the sender\'s other devices', async () => {
    const aliceEmail = nextEmail();
    const bobEmail = nextEmail();
    const aliceLaptop = await signIn(srv, aliceEmail, 'Alice laptop');
    const aliceMobile = await signIn(srv, aliceEmail, 'Alice phone');
    const bobA = await signIn(srv, bobEmail, 'Bob phone');
    const bobB = await signIn(srv, bobEmail, 'Bob tablet');
    await Promise.all([aliceLaptop, aliceMobile, bobA, bobB].map((d) => online(d.client)));

    const msg = text(aliceLaptop.client, bobA.result.user.id, 'hello all of you');
    await aliceLaptop.client.send(bobA.result.user.id, msg);
    for (const d of [bobA, bobB]) {
      const m = await waitFor(() => d.inbox.find((x) => x.messageId === msg.id));
      expect(m.fromMe).toBe(false);
    }
    const synced = await waitFor(() => aliceMobile.inbox.find((x) => x.messageId === msg.id));
    expect(synced.fromMe).toBe(true);
    expect(synced.peerUserId).toBe(bobA.result.user.id);

    // A new Bob device appears: Alice's cached device list is stale, server says "mismatched", client recovers.
    const bobC = await signIn(srv, bobEmail, 'Bob web');
    await online(bobC.client);
    const second = text(aliceLaptop.client, bobA.result.user.id, 'new device too');
    await aliceLaptop.client.send(bobA.result.user.id, second);
    await waitFor(() => bobC.inbox.find((x) => x.messageId === second.id));

    // Revoked device is dropped from future fan-out.
    await bobA.client.revokeDevice(bobB.result.deviceId);
    const third = text(aliceLaptop.client, bobA.result.user.id, 'after revoke');
    await aliceLaptop.client.send(bobA.result.user.id, third);
    await waitFor(() => bobA.inbox.find((x) => x.messageId === third.id));
    expect(bobB.inbox.find((x) => x.messageId === third.id)).toBeUndefined();
    for (const d of [aliceLaptop, aliceMobile, bobA, bobB, bobC]) d.client.disconnect();
  });

  it('de-duplicates retried messages', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await Promise.all([online(alice.client), online(bob.client)]);
    const msg = text(alice.client, bob.result.user.id, 'once only');
    await alice.client.send(bob.result.user.id, msg);
    await waitFor(() => bob.inbox.find((m) => m.messageId === msg.id));
    // Simulate a client retry of the same messageId after a lost ack.
    const outbox = await alice.client.outbox();
    expect(outbox).toHaveLength(0);
    const { rows } = await srv.db.query('SELECT 1 FROM message_dedup WHERE message_id = $1', [msg.id]);
    expect(rows).toHaveLength(1);
    await alice.client.send(bob.result.user.id, msg);
    await new Promise((r) => setTimeout(r, 300));
    expect(bob.inbox.filter((m) => m.messageId === msg.id)).toHaveLength(1);
    alice.client.disconnect();
    bob.client.disconnect();
  });

  it('does not deliver messages from blocked users (without revealing the block)', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await Promise.all([online(alice.client), online(bob.client)]);
    await bob.client.api(`/users/me/blocks/${alice.result.user.id}`, { method: 'PUT' });
    const msg = text(alice.client, bob.result.user.id, 'can you hear me');
    await alice.client.send(bob.result.user.id, msg);
    await waitFor(async () => ((await alice.client.outbox()).length === 0 ? true : undefined));
    await new Promise((r) => setTimeout(r, 300));
    expect(bob.inbox).toHaveLength(0);
    // From Alice's side it looks like a normal successful send.
    expect(await alice.client.outbox()).toHaveLength(0);
    alice.client.disconnect();
    bob.client.disconnect();
  });

  it('forwards typing indicators and presence', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await Promise.all([online(alice.client), online(bob.client)]);
    const presence = await alice.client.subscribePresence([bob.result.user.id]);
    expect(presence[bob.result.user.id]!.online).toBe(true);

    const typing: unknown[] = [];
    bob.client.on('typing', (t) => typing.push(t));
    alice.client.sendTyping(bob.result.user.id, true);
    await waitFor(() => typing.length > 0);

    const changes: { online: boolean }[] = [];
    alice.client.on('presence', (p) => changes.push(p));
    bob.client.disconnect();
    await waitFor(() => changes.find((c) => !c.online));
    alice.client.disconnect();
  });

  it('consumes one-time prekeys and replenishes them', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    const before = await bob.client.api<{ remaining: number }>('/keys/me/count');
    const bundles = await alice.client.api<{ preKey: unknown }[]>(`/keys/${bob.result.user.id}`);
    expect(bundles).toHaveLength(1);
    expect(bundles[0]!.preKey).not.toBeNull();
    const after = await bob.client.api<{ remaining: number }>('/keys/me/count');
    expect(after.remaining).toBe(before.remaining - 1);
    // Private keys never reach the server.
    const { rows } = await srv.db.query<{ t: string }>("SELECT string_agg(column_name, ',') AS t FROM information_schema.columns WHERE table_name IN ('devices','signed_prekeys','one_time_prekeys')");
    expect(rows[0]!.t).not.toMatch(/priv/);
  });
});
