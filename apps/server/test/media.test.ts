import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ApiRequestError, MediaError, decryptChunks, downloadMedia, uploadMedia, type ChunkCache } from '@connect/client';
import { MEDIA_CHUNK_SIZE, type Content } from '@connect/protocol';
import { MediaService } from '../src/media/media.controller';
import { online, signIn, startServer, waitFor, type TestServer } from './helpers';

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer({ env: { MEDIA_MAX_BYTES: String(3 * 1024 * 1024) } });
});
afterAll(async () => srv?.close());

const mapCache = (): ChunkCache & { m: Map<number, Uint8Array> } => {
  const m = new Map<number, Uint8Array>();
  return { m, get: async (i) => m.get(i), set: async (i, d) => void m.set(i, d) };
};

describe('encrypted attachments', () => {
  it('uploads, shares via an E2E message, downloads and decrypts a multi-chunk file', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    await Promise.all([online(alice.client), online(bob.client)]);

    // Recognisable plaintext so we can prove it never hits the disk unencrypted.
    const marker = Buffer.from('CONNECT-PLAINTEXT-MARKER');
    const file = Buffer.concat([marker, randomBytes(MEDIA_CHUNK_SIZE * 2 + 1234), marker]);
    const progress: number[] = [];
    const key = await uploadMedia(alice.client, new Uint8Array(file), { onProgress: (s) => progress.push(s) });
    expect(key.chunkCount).toBe(3);
    expect(progress.at(-1)).toBe(file.length);

    // Server storage holds only ciphertext.
    const dir = join(srv.mediaDir, key.mediaId);
    const stored = readdirSync(dir).map((f) => readFileSync(join(dir, f)));
    expect(stored).toHaveLength(3);
    for (const blob of stored) expect(blob.includes(marker)).toBe(false);

    const content: Content = {
      t: 'attachment',
      id: alice.client.newId(),
      conversationWith: bob.result.user.id,
      sentAt: Date.now(),
      caption: 'the report',
      attachment: { ...key, mime: 'application/pdf', name: 'report.pdf', kind: 'file' },
    };
    await alice.client.send(bob.result.user.id, content);
    const got = await waitFor(() => bob.inbox.find((m) => m.messageId === content.id));
    expect(got.content.t).toBe('attachment');
    const att = (got.content as Extract<Content, { t: 'attachment' }>).attachment;

    const plain = await downloadMedia(bob.client, att);
    expect(Buffer.from(plain).equals(file)).toBe(true);
    alice.client.disconnect();
    bob.client.disconnect();
  });

  it('handles empty and single-chunk files', async () => {
    const { client } = await signIn(srv);
    for (const size of [0, 10, MEDIA_CHUNK_SIZE]) {
      const data = new Uint8Array(randomBytes(size));
      const key = await uploadMedia(client, data);
      expect(key.chunkCount).toBe(1);
      expect(Buffer.from(await downloadMedia(client, key)).equals(Buffer.from(data))).toBe(true);
    }
  });

  it('resumes an interrupted download from cached chunks', async () => {
    const { client } = await signIn(srv);
    const data = new Uint8Array(randomBytes(MEDIA_CHUNK_SIZE * 2 + 10));
    const key = await uploadMedia(client, data);
    const cache = mapCache();
    // First attempt is aborted after the first chunk arrives.
    const ac = new AbortController();
    await expect(
      downloadMedia(client, key, {
        cache,
        signal: ac.signal,
        onProgress: () => ac.abort(),
      }),
    ).rejects.toBeTruthy();
    expect(cache.m.size).toBe(1);
    const fetched: number[] = [];
    const tracking: ChunkCache = { get: cache.get, set: async (i, d) => (fetched.push(i), cache.set(i, d)) };
    const plain = await downloadMedia(client, key, { cache: tracking });
    expect(fetched).toEqual([1, 2]);
    expect(Buffer.from(plain).equals(Buffer.from(data))).toBe(true);
  });

  it('detects a malicious or corrupted server: tampering, truncation and reordering', async () => {
    const { client } = await signIn(srv);
    const data = new Uint8Array(randomBytes(MEDIA_CHUNK_SIZE * 2 + 99));
    const key = await uploadMedia(client, data);
    const cache = mapCache();
    await downloadMedia(client, key, { cache });
    const chunks = [0, 1, 2].map((i) => cache.m.get(i)!);

    const flipped = Uint8Array.from(chunks[1]!);
    flipped[100]! ^= 1;
    await expect(decryptChunks(key, [chunks[0]!, flipped, chunks[2]!])).rejects.toBeInstanceOf(MediaError);
    await expect(decryptChunks(key, [chunks[0]!, chunks[1]!])).rejects.toBeInstanceOf(MediaError); // truncated
    await expect(decryptChunks(key, [chunks[1]!, chunks[0]!, chunks[2]!])).rejects.toBeInstanceOf(MediaError); // reordered
    await expect(decryptChunks({ ...key, key: Buffer.alloc(32).toString('base64') }, chunks)).rejects.toBeInstanceOf(MediaError); // wrong key

    // A server that rewrites a stored chunk AND its recorded hash is still caught by the AEAD.
    const evil = Uint8Array.from(chunks[0]!);
    evil[50]! ^= 0xff;
    writeFileSync(join(srv.mediaDir, key.mediaId, '0'), evil);
    const { createHash } = await import('node:crypto');
    await srv.db.query('UPDATE media_chunks SET sha256 = $1 WHERE media_id = $2 AND idx = 0', [createHash('sha256').update(evil).digest('hex'), key.mediaId]);
    await expect(downloadMedia(client, key)).rejects.toMatchObject({ code: 'decrypt' });
  });

  it('validates uploads: size limit, ownership, idempotency, completeness', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);

    await expect(uploadMedia(alice.client, new Uint8Array(4 * 1024 * 1024))).rejects.toMatchObject({ status: 413 });
    await expect(alice.client.api('/media', { body: { size: 1000, chunkCount: 5 } })).rejects.toMatchObject({ code: 'invalid_chunking' });

    const up = await alice.client.api<{ id: string }>('/media', { body: { size: (MEDIA_CHUNK_SIZE + 17) * 2, chunkCount: 2 } });
    const chunk = new Uint8Array(randomBytes(MEDIA_CHUNK_SIZE + 17));
    await alice.client.fetchBinary(`/media/${up.id}/chunks/0`, { method: 'PUT', body: chunk });
    await alice.client.fetchBinary(`/media/${up.id}/chunks/0`, { method: 'PUT', body: chunk }); // idempotent retry
    await expect(alice.client.fetchBinary(`/media/${up.id}/chunks/0`, { method: 'PUT', body: new Uint8Array(randomBytes(100)) })).rejects.toMatchObject({ status: 409 });
    await expect(bob.client.fetchBinary(`/media/${up.id}/chunks/1`, { method: 'PUT', body: chunk })).rejects.toMatchObject({ status: 403 });
    await expect(alice.client.fetchBinary(`/media/${up.id}/chunks/1`, { method: 'PUT', body: chunk, headers: { 'X-Chunk-Sha256': '0'.repeat(64) } })).rejects.toMatchObject({ code: 'integrity_failed' });

    const incomplete = await alice.client.api(`/media/${up.id}/complete`, { method: 'POST' }).catch((e: ApiRequestError) => e);
    expect(incomplete).toMatchObject({ status: 409, code: 'incomplete_upload', details: { received: [0] } });
    // Not downloadable until complete; resumable status reports what's stored.
    await expect(bob.client.fetchBinary(`/media/${up.id}/chunks/0`)).rejects.toMatchObject({ status: 404 });
    expect(await alice.client.api(`/media/${up.id}`)).toMatchObject({ received: [0], completed: false });

    await alice.client.fetchBinary(`/media/${up.id}/chunks/1`, { method: 'PUT', body: chunk });
    expect(await alice.client.api(`/media/${up.id}/complete`, { method: 'POST' })).toMatchObject({ completed: true });
    await expect(alice.client.fetchBinary(`/media/${up.id}/chunks/0`, { method: 'PUT', body: new Uint8Array(randomBytes(10)) })).rejects.toMatchObject({ status: 409 });
  });

  it('deletes expired media and media of deleted accounts', async () => {
    const { client } = await signIn(srv);
    const a = await uploadMedia(client, new Uint8Array(randomBytes(100)));
    const b = await uploadMedia(client, new Uint8Array(randomBytes(100)));
    await srv.db.query("UPDATE media_uploads SET expires_at = now() - interval '1 minute' WHERE id = $1", [a.mediaId]);
    await srv.app.get(MediaService).sweep();
    expect(existsSync(join(srv.mediaDir, a.mediaId))).toBe(false);
    await expect(downloadMedia(client, a)).rejects.toMatchObject({ code: 'unavailable' });
    expect(existsSync(join(srv.mediaDir, b.mediaId))).toBe(true);

    await client.api('/users/me', { method: 'DELETE' });
    expect(existsSync(join(srv.mediaDir, b.mediaId))).toBe(false);
    const { rows } = await srv.db.query('SELECT 1 FROM media_uploads WHERE id = $1', [b.mediaId]);
    expect(rows).toHaveLength(0);
  });

  it('view once: only the uploader can delete a file, and it is then gone for everyone', async () => {
    const alice = await signIn(srv);
    const bob = await signIn(srv);
    const key = await uploadMedia(alice.client, new Uint8Array(randomBytes(500)));
    expect(Buffer.from(await downloadMedia(bob.client, key)).length).toBe(500);
    await expect(bob.client.api(`/media/${key.mediaId}`, { method: 'DELETE' })).rejects.toMatchObject({ status: 404 });
    await alice.client.api(`/media/${key.mediaId}`, { method: 'DELETE' });
    expect(existsSync(join(srv.mediaDir, key.mediaId))).toBe(false);
    await expect(downloadMedia(bob.client, key)).rejects.toMatchObject({ code: 'unavailable' });
  });
});
