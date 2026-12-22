import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { MemoryKV, SignalClient } from './index';
import type { DeviceKeys, PreKeyBundle } from '@connect/protocol';

function bundleFrom(userId: string, deviceId: string, keys: DeviceKeys, preKeyIndex = 0): PreKeyBundle {
  return {
    userId,
    deviceId,
    registrationId: keys.registrationId,
    identityKey: keys.identityKey,
    signedPreKey: keys.signedPreKey,
    preKey: keys.preKeys[preKeyIndex] ?? null,
  };
}

async function device() {
  const client = new SignalClient(new MemoryKV());
  const keys = await client.initialise();
  return { client, keys, userId: randomUUID(), deviceId: randomUUID() };
}

describe('SignalClient', () => {
  it('establishes a session and exchanges messages in both directions', async () => {
    const alice = await device();
    const bob = await device();

    await alice.client.processBundle(bundleFrom(bob.userId, bob.deviceId, bob.keys));
    const [first] = await alice.client.encrypt([{ userId: bob.userId, deviceId: bob.deviceId }], 'hello bob');
    expect(first!.type).toBe(3);
    expect(atob(first!.body)).not.toContain('hello bob');

    const plain = await bob.client.decrypt({ userId: alice.userId, deviceId: alice.deviceId }, first!.type, first!.body);
    expect(plain).toBe('hello bob');

    const [reply] = await bob.client.encrypt([{ userId: alice.userId, deviceId: alice.deviceId }], 'hi alice 👋');
    expect(reply!.type).toBe(1);
    expect(await alice.client.decrypt({ userId: bob.userId, deviceId: bob.deviceId }, reply!.type, reply!.body)).toBe('hi alice 👋');

    // Ratchet keeps advancing over many messages, out of order.
    const envs = [];
    for (let i = 0; i < 5; i++) envs.push((await alice.client.encrypt([{ userId: bob.userId, deviceId: bob.deviceId }], `m${i}`))[0]!);
    for (const i of [4, 0, 2, 1, 3]) {
      expect(await bob.client.decrypt({ userId: alice.userId, deviceId: alice.deviceId }, envs[i]!.type, envs[i]!.body)).toBe(`m${i}`);
    }
  });

  it('rejects replayed ciphertext', async () => {
    const alice = await device();
    const bob = await device();
    await alice.client.processBundle(bundleFrom(bob.userId, bob.deviceId, bob.keys));
    const [m] = await alice.client.encrypt([{ userId: bob.userId, deviceId: bob.deviceId }], 'once');
    const from = { userId: alice.userId, deviceId: alice.deviceId };
    await bob.client.decrypt(from, m!.type, m!.body);
    await expect(bob.client.decrypt(from, m!.type, m!.body)).rejects.toThrow();
  });

  it('rejects tampered ciphertext', async () => {
    const alice = await device();
    const bob = await device();
    await alice.client.processBundle(bundleFrom(bob.userId, bob.deviceId, bob.keys));
    await alice.client.encrypt([{ userId: bob.userId, deviceId: bob.deviceId }], 'warmup').then(([m]) => bob.client.decrypt({ userId: alice.userId, deviceId: alice.deviceId }, m!.type, m!.body));
    const [reply] = await bob.client.encrypt([{ userId: alice.userId, deviceId: alice.deviceId }], 'secret');
    const raw = atob(reply!.body);
    const flipped = raw.slice(0, 10) + String.fromCharCode(raw.charCodeAt(10) ^ 1) + raw.slice(11);
    await expect(alice.client.decrypt({ userId: bob.userId, deviceId: bob.deviceId }, reply!.type, btoa(flipped))).rejects.toThrow();
  });

  it('fans out to multiple devices with independent sessions', async () => {
    const alice = await device();
    const bobPhone = await device();
    const bobLaptop = { ...(await device()), userId: bobPhone.userId };
    for (const d of [bobPhone, bobLaptop]) await alice.client.processBundle(bundleFrom(d.userId, d.deviceId, d.keys));
    const envs = await alice.client.encrypt(
      [bobPhone, bobLaptop].map((d) => ({ userId: d.userId, deviceId: d.deviceId })),
      'to all bob devices',
    );
    expect(envs[0]!.body).not.toBe(envs[1]!.body);
    for (const [i, d] of [bobPhone, bobLaptop].entries()) {
      expect(await d.client.decrypt({ userId: alice.userId, deviceId: alice.deviceId }, envs[i]!.type, envs[i]!.body)).toBe('to all bob devices');
    }
  });

  it('produces matching safety numbers on both sides', async () => {
    const alice = await device();
    const bob = await device();
    const a = await alice.client.safetyNumber(alice.userId, bob.userId, bob.keys.identityKey);
    const b = await bob.client.safetyNumber(bob.userId, alice.userId, alice.keys.identityKey);
    expect(a).toBe(b);
    expect(a).toMatch(/^\d{60}$/);
  });

  it('does not lose a message when storage is interrupted while it is decrypted', async () => {
    const alice = await device();
    const kv = new MemoryKV() as MemoryKV & { setMany?: (e: [string, unknown][]) => Promise<void> };
    const client = new SignalClient(kv);
    const keys = await client.initialise();
    const bob = { userId: randomUUID(), deviceId: randomUUID() };
    await alice.client.processBundle(bundleFrom(bob.userId, bob.deviceId, keys));
    const [m] = await alice.client.encrypt([bob], 'keep me');
    const from = { userId: alice.userId, deviceId: alice.deviceId };
    let broken = true;
    kv.setMany = async (entries) => {
      if (broken) throw new Error('interrupted');
      for (const [k, v] of entries) await (v === undefined ? kv.del(k) : kv.set(k, v));
    };
    await expect(client.decrypt(from, m!.type, m!.body, 'incoming:1')).rejects.toThrow('interrupted');
    expect(await kv.get('incoming:1')).toBeUndefined();
    broken = false;
    expect(await client.decrypt(from, m!.type, m!.body, 'incoming:1')).toBe('keep me');
    expect(await kv.get('incoming:1')).toBe('keep me');
  });
});
