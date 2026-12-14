import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signIn, startServer, type TestServer } from './helpers';

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(async () => srv?.close());

// Smallest valid PNG (1x1).
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

describe('profile photos', () => {
  it('uploads, serves to others, respects privacy and can be removed', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    const aliceId = alice.result.user.id;

    await expect(alice.client.api('/users/me/avatar', { method: 'PUT', body: { image: `data:image/png;base64,${Buffer.from('not an image').toString('base64')}` } })).rejects.toMatchObject({ status: 400 });
    const me = await alice.client.api<{ avatarAt: number | null }>('/users/me/avatar', { method: 'PUT', body: { image: `data:image/png;base64,${PNG}` } });
    expect(me.avatarAt).toBeGreaterThan(0);

    const seen = await bob.client.api<{ avatarAt: number | null }>(`/users/${aliceId}`);
    expect(seen.avatarAt).toBe(me.avatarAt);
    const bytes = await bob.client.fetchBinary(`/users/${aliceId}/avatar`);
    expect(Buffer.from(await bytes.arrayBuffer()).equals(Buffer.from(PNG, 'base64'))).toBe(true);

    await alice.client.api('/users/me', { method: 'PATCH', body: { privacy: { profilePhoto: 'nobody' } } });
    expect((await bob.client.api<{ avatarAt: number | null }>(`/users/${aliceId}`)).avatarAt).toBeNull();
    await expect(bob.client.fetchBinary(`/users/${aliceId}/avatar`)).rejects.toMatchObject({ status: 404 });

    await alice.client.api('/users/me', { method: 'PATCH', body: { privacy: { profilePhoto: 'everyone' } } });
    expect((await alice.client.api<{ avatarAt: number | null }>('/users/me/avatar', { method: 'DELETE' })).avatarAt).toBeNull();
    await expect(bob.client.fetchBinary(`/users/${aliceId}/avatar`)).rejects.toMatchObject({ status: 404 });
  });
});
