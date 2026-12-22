import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { online, signIn, startServer, text, waitFor, type TestServer } from './helpers';

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer({ env: { STUN_URLS: 'stun:stun.example.org:3478', TURN_URLS: 'turn:turn.example.org:3478', TURN_SECRET: 'turn-secret-for-tests' } });
});
afterAll(async () => srv?.close());

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('groups', () => {
  it('fans out end-to-end encrypted group messages to every member device, including members added later', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    const bob2 = await signIn(srv, bob.email, 'Bob laptop');
    const carol = await signIn(srv);
    const dave = await signIn(srv);
    await Promise.all([alice, bob, bob2, carol, dave].map((u) => online(u.client)));

    const group = await alice.client.createGroup('Trip', [bob.result.user.id, carol.result.user.id]);
    expect(group.members.map((m) => m.role)).toEqual(['admin', 'member', 'member']);

    const secret = 'group secret: camp by the lake';
    const msg = { ...text(alice.client, group.id, secret), groupId: group.id };
    await alice.client.sendToGroup(group.id, msg);
    for (const u of [bob, bob2, carol]) {
      const got = await waitFor(() => u.inbox.find((m) => m.messageId === msg.id));
      expect(got.peerUserId).toBe(group.id);
      expect(got.groupId).toBe(group.id);
      expect(got.content).toMatchObject({ body: secret });
    }
    expect(dave.inbox.find((m) => m.messageId === msg.id)).toBeUndefined();

    // Only admins can add; new member gets subsequent messages (via device reconciliation).
    await expect(bob.client.addGroupMembers(group.id, [dave.result.user.id])).rejects.toMatchObject({ code: 'admin_only' });
    await alice.client.addGroupMembers(group.id, [dave.result.user.id]);
    const m2 = { ...text(carol.client, group.id, 'welcome dave'), groupId: group.id };
    await carol.client.sendToGroup(group.id, m2);
    for (const u of [alice, bob, bob2, dave]) await waitFor(() => u.inbox.find((m) => m.messageId === m2.id));

    // A removed member stops receiving, and can no longer send.
    const events: string[] = [];
    carol.client.on('group', (e) => events.push(e.kind));
    await alice.client.removeGroupMember(group.id, carol.result.user.id);
    await waitFor(() => events.includes('removed'));
    const m3 = { ...text(alice.client, group.id, 'after carol left'), groupId: group.id };
    await alice.client.sendToGroup(group.id, m3);
    await waitFor(() => dave.inbox.find((m) => m.messageId === m3.id));
    await new Promise((r) => setTimeout(r, 200));
    expect(carol.inbox.find((m) => m.messageId === m3.id)).toBeUndefined();

    const forged = await request(srv.url).get(`/api/v1/groups/${group.id}`).set(auth(carol.result.accessToken));
    expect(forged.status).toBe(404);

    // Leaving as the only admin hands admin to the longest-standing member.
    await alice.client.removeGroupMember(group.id, alice.result.user.id);
    const after = await bob.client.api<{ members: { userId: string; role: string }[] }>(`/groups/${group.id}`);
    expect(after.members.find((m) => m.userId === bob.result.user.id)?.role).toBe('admin');
  });
});

describe('scheduled and short-lived messages', () => {
  it('holds a scheduled message until its time, shows it on the sender’s other devices at once, and can be cancelled', async () => {
    const alice = await signIn(srv);
    const alice2 = await signIn(srv, alice.email, 'Alice tablet');
    const bob = await signIn(srv);
    await Promise.all([alice, alice2, bob].map((u) => online(u.client)));

    const when = Date.now() + 6000; // long enough for a slow machine to encrypt and sync first
    const msg = text(alice.client, bob.result.user.id, 'happy birthday!', { scheduledFor: when });
    await alice.client.send(bob.result.user.id, msg, { deliverAt: when });
    await waitFor(() => alice2.inbox.find((m) => m.messageId === msg.id));
    await new Promise((r) => setTimeout(r, 600));
    expect(bob.inbox.find((m) => m.messageId === msg.id)).toBeUndefined();
    const got = await waitFor(() => bob.inbox.find((m) => m.messageId === msg.id), 12_000);
    expect(got.serverTimestamp).toBeGreaterThanOrEqual(when - 50);

    const later = text(alice.client, bob.result.user.id, 'never mind', { scheduledFor: Date.now() + 60_000 });
    await alice.client.send(bob.result.user.id, later, { deliverAt: Date.now() + 60_000 });
    await waitFor(async () => (await alice.client.outbox()).length === 0);
    expect(await alice.client.cancelScheduled(later.id)).toEqual({ cancelled: true, reachedServer: true });
    const { rows } = await srv.db.query(`SELECT 1 FROM envelopes WHERE message_id = $1 AND recipient_user_id = $2`, [later.id, bob.result.user.id]);
    expect(rows).toHaveLength(0);

    const tooFar = text(alice.client, bob.result.user.id, 'x');
    await alice.client.send(bob.result.user.id, tooFar, { deliverAt: Date.now() + 400 * 86_400_000 });
    const failed = await waitFor(async () => (await alice.client.outbox()).find((i) => i.messageId === tooFar.id && i.status === 'failed'));
    expect(failed.lastError).toMatch(/one year/);
  });

  it('drops short-lived call signalling that was not delivered in time', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await online(alice.client);
    const call = { t: 'call' as const, id: alice.client.newId(), conversationWith: bob.result.user.id, callId: alice.client.newId(), action: 'offer' as const, sdp: 'v=0', sentAt: Date.now() };
    await alice.client.send(bob.result.user.id, call, { ttlSec: 5 });
    await waitFor(async () => (await alice.client.outbox()).length === 0);
    await srv.db.query(`UPDATE envelopes SET expires_at = now() - interval '1 second' WHERE message_id = $1`, [call.id]);
    await online(bob.client);
    await new Promise((r) => setTimeout(r, 300));
    expect(bob.inbox.find((m) => m.messageId === call.id)).toBeUndefined();
  });
});

describe('calls', () => {
  it('hands out STUN and time-limited TURN credentials, and refuses group-call tokens without an SFU', async () => {
    const alice = await signIn(srv);
    const ice = await alice.client.api<{ iceServers: { urls: string[]; username?: string; credential?: string }[]; sfu: unknown }>('/calls/ice');
    expect(ice.iceServers[0]).toEqual({ urls: ['stun:stun.example.org:3478'] });
    const turn = ice.iceServers[1]!;
    expect(turn.urls).toEqual(['turn:turn.example.org:3478']);
    const expiry = Number(turn.username!.split(':')[0]);
    expect(expiry * 1000).toBeGreaterThan(Date.now() + 11 * 3600_000);
    expect(turn.credential).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(ice.sfu).toBeNull();

    const g = await alice.client.createGroup('Call test', []);
    await expect(alice.client.api(`/calls/group/${g.id}/${alice.client.newId()}/token`, { method: 'POST' })).rejects.toMatchObject({ code: 'sfu_not_configured' });
  });

  it('issues LiveKit tokens only to group members when an SFU is configured', async () => {
    const lk = await startServer({ env: { LIVEKIT_URL: 'wss://sfu.example.org', LIVEKIT_API_KEY: 'APIkey', LIVEKIT_API_SECRET: 'secret-0123456789-0123456789-0123456789' } });
    try {
      const alice = await signIn(lk);
      const eve = await signIn(lk);
      const g = await alice.client.createGroup('Calls', []);
      const callId = alice.client.newId();
      const r = await alice.client.api<{ url: string; token: string }>(`/calls/group/${g.id}/${callId}/token`, { method: 'POST' });
      expect(r.url).toBe('wss://sfu.example.org');
      const claims = JSON.parse(Buffer.from(r.token.split('.')[1]!, 'base64url').toString());
      expect(claims.video).toMatchObject({ room: `${g.id}:${callId}`, roomJoin: true });
      expect(claims.sub).toBe(`${alice.result.user.id}.${alice.result.deviceId}`);
      expect(claims.exp - claims.nbf).toBeLessThanOrEqual(600);
      await expect(eve.client.api(`/calls/group/${g.id}/${callId}/token`, { method: 'POST' })).rejects.toMatchObject({ code: 'not_a_member' });
    } finally {
      await lk.close();
    }
  });
});

describe('web push', () => {
  it('wakes subscribed devices with a content-free push and rejects non-push-service endpoints', async () => {
    const sent: { endpoint: string; payload: string }[] = [];
    let gone = false;
    const ps = await startServer({
      env: { VAPID_PUBLIC_KEY: 'BPublicKeyForTests', VAPID_PRIVATE_KEY: 'private' },
      push: { send: async (sub, payload) => (sent.push({ endpoint: sub.endpoint, payload }), gone ? 'gone' : 'ok') },
    });
    try {
      const alice = await signIn(ps);
      const bob = await signIn(ps);
      expect(await bob.client.api('/push/config')).toEqual({ publicKey: 'BPublicKeyForTests' });
      await expect(bob.client.api('/push/subscription', { method: 'PUT', body: { endpoint: 'https://169.254.169.254/latest', keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) } } })).rejects.toMatchObject({ status: 400 });
      const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';
      await bob.client.api('/push/subscription', { method: 'PUT', body: { endpoint, keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) } } });

      await online(alice.client);
      const secret = 'push must never carry this';
      const first = text(alice.client, bob.result.user.id, secret);
      await alice.client.send(bob.result.user.id, first);
      await waitFor(() => sent.length === 1);
      expect(sent[0]).toEqual({ endpoint, payload: JSON.stringify({ type: 'message', id: first.id }) });

      // Every message pushes (each one should ring), but background traffic such as an edit is silent.
      await alice.client.send(bob.result.user.id, text(alice.client, bob.result.user.id, 'again'));
      await waitFor(() => sent.length === 2);
      await alice.client.send(bob.result.user.id, { t: 'edit', id: alice.client.newId(), target: alice.client.newId(), body: 'fixed', sentAt: Date.now() });
      await waitFor(async () => (await alice.client.outbox()).length === 0);
      await new Promise((r) => setTimeout(r, 200));
      expect(sent).toHaveLength(2);

      // Being connected (e.g. on a laptop) does not silence the subscribed device: emergencies
      // bypass the throttle and still push. Expired subscriptions are removed.
      await online(bob.client);
      gone = true;
      await alice.client.send(bob.result.user.id, { ...text(alice.client, bob.result.user.id, 'SOS'), t: 'sos' as const }, 'emergency');
      await waitFor(() => sent.length === 3);
      expect(JSON.parse(sent[2]!.payload)).toEqual({ type: 'emergency', id: expect.any(String) });
      await waitFor(async () => (await ps.db.query('SELECT 1 FROM push_subscriptions')).rows.length === 0);
    } finally {
      await ps.close();
    }
  });
});

describe('realtime reconnection', () => {
  it('reconnects with a refreshed token when the access token expired while offline', async () => {
    const short = await startServer({ env: { ACCESS_TOKEN_TTL_SEC: '1' } });
    try {
      const alice = await signIn(short);
      const bob = await signIn(short);
      await new Promise((r) => setTimeout(r, 2100)); // both access tokens are now expired
      await online(alice.client);
      await online(bob.client);
      const m = text(alice.client, bob.result.user.id, 'after expiry');
      await alice.client.send(bob.result.user.id, m);
      await waitFor(() => bob.inbox.find((x) => x.messageId === m.id));
    } finally {
      await short.close();
    }
  });
});
