import sodium from 'libsodium-wrappers';
import { MEDIA_CHUNK_OVERHEAD, MEDIA_CHUNK_SIZE, type Attachment, type MediaUpload } from '@connect/protocol';
import { ApiRequestError, type ConnectClient } from './client';

/**
 * Encrypted attachments.
 *
 * Files are encrypted on the device with libsodium's crypto_secretstream
 * (XChaCha20-Poly1305, an established chunked AEAD that detects reordering,
 * truncation and tampering). Each 512 KiB plaintext chunk becomes one stored
 * object. The key, header and plaintext SHA-256 travel only inside the Signal
 * message, so the server holds ciphertext it cannot read.
 */

export type MediaKeyMaterial = Pick<Attachment, 'mediaId' | 'key' | 'header' | 'sha256' | 'size' | 'chunkSize' | 'chunkCount'>;

export class MediaError extends Error {
  constructor(
    public code: 'too_large' | 'integrity' | 'decrypt' | 'unavailable' | 'network' | 'aborted',
    message: string,
  ) {
    super(message);
  }
}

export interface ChunkCache {
  get(index: number): Promise<Uint8Array | undefined>;
  set(index: number, data: Uint8Array): Promise<void>;
}

const B64 = () => sodium.base64_variants.ORIGINAL;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (data: Uint8Array) => hex(await crypto.subtle.digest('SHA-256', data as BufferSource));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const ready = () => sodium.ready;

async function toBytes(input: Blob | Uint8Array) {
  return input instanceof Uint8Array ? input : new Uint8Array(await input.arrayBuffer());
}

async function withRetry<T>(fn: () => Promise<T>, signal?: AbortSignal, attempts = 6): Promise<T> {
  for (let i = 0; ; i++) {
    if (signal?.aborted) throw new MediaError('aborted', 'Cancelled');
    try {
      return await fn();
    } catch (e) {
      const status = e instanceof ApiRequestError ? e.status : -1;
      // Retry network errors, server errors, rate limits and in-transit corruption; fail fast otherwise.
      const retryable = status === 0 || status >= 500 || status === 429 || status === 422;
      if (!retryable || i >= attempts - 1) throw e;
      await sleep(Math.min(15_000, 400 * 2 ** i));
    }
  }
}

/**
 * Encrypts and uploads a file chunk by chunk. Each chunk is retried
 * independently, so a dropped connection resumes where it left off.
 */
export async function uploadMedia(
  client: ConnectClient,
  input: Blob | Uint8Array,
  opts: { maxBytes?: number; onProgress?: (sentBytes: number, totalBytes: number) => void; signal?: AbortSignal } = {},
): Promise<MediaKeyMaterial> {
  await sodium.ready;
  const plain = await toBytes(input);
  if (opts.maxBytes && plain.length > opts.maxBytes) {
    throw new MediaError('too_large', `Files up to ${Math.round(opts.maxBytes / 1024 / 1024)} MB can be sent.`);
  }
  const chunkCount = Math.max(1, Math.ceil(plain.length / MEDIA_CHUNK_SIZE));
  const cipherSize = plain.length + chunkCount * MEDIA_CHUNK_OVERHEAD;
  const sha256 = await sha256Hex(plain);

  const key = sodium.crypto_secretstream_xchacha20poly1305_keygen();
  const { state, header } = sodium.crypto_secretstream_xchacha20poly1305_init_push(key);

  const upload = await withRetry(() => client.api<MediaUpload>('/media', { body: { size: cipherSize, chunkCount } }), opts.signal);
  let sent = 0;
  for (let i = 0; i < chunkCount; i++) {
    const part = plain.subarray(i * MEDIA_CHUNK_SIZE, Math.min(plain.length, (i + 1) * MEDIA_CHUNK_SIZE));
    const tag = i === chunkCount - 1 ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL : sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
    const cipher = sodium.crypto_secretstream_xchacha20poly1305_push(state, part, null, tag);
    const chunkSha = await sha256Hex(cipher);
    await withRetry(
      () => client.fetchBinary(`/media/${upload.id}/chunks/${i}`, { method: 'PUT', body: cipher, headers: { 'X-Chunk-Sha256': chunkSha }, signal: opts.signal }),
      opts.signal,
    );
    sent += part.length;
    opts.onProgress?.(sent, plain.length);
  }
  await withRetry(() => client.api(`/media/${upload.id}/complete`, { method: 'POST' }), opts.signal);

  return {
    mediaId: upload.id,
    key: sodium.to_base64(key, B64()),
    header: sodium.to_base64(header, B64()),
    sha256,
    size: plain.length,
    chunkSize: MEDIA_CHUNK_SIZE,
    chunkCount,
  };
}

/**
 * Downloads, verifies and decrypts an attachment. Fetched ciphertext chunks are
 * written to `cache` first, so an interrupted download resumes from the last
 * chunk even after the app restarts.
 */
export async function downloadMedia(
  client: ConnectClient,
  att: MediaKeyMaterial,
  opts: { cache?: ChunkCache; onProgress?: (receivedBytes: number, totalBytes: number) => void; signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  await sodium.ready;
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (let i = 0; i < att.chunkCount; i++) {
    let c = await opts.cache?.get(i);
    if (!c) {
      c = await withRetry(async () => {
        let res: Response;
        try {
          res = await client.fetchBinary(`/media/${att.mediaId}/chunks/${i}`, { signal: opts.signal });
        } catch (e) {
          if (e instanceof ApiRequestError && e.status === 404) throw new MediaError('unavailable', 'This file is no longer available on the server.');
          throw e;
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        const expected = res.headers.get('X-Chunk-Sha256');
        if (expected && expected !== (await sha256Hex(bytes))) throw new ApiRequestError(422, 'integrity', 'Corrupted chunk');
        return bytes;
      }, opts.signal);
      await opts.cache?.set(i, c);
    }
    chunks.push(c);
    received += Math.max(0, c.length - MEDIA_CHUNK_OVERHEAD);
    opts.onProgress?.(Math.min(received, att.size), att.size);
  }
  return decryptChunks(att, chunks);
}

export async function decryptChunks(att: Pick<MediaKeyMaterial, 'key' | 'header' | 'sha256' | 'size'>, chunks: Uint8Array[]) {
  await sodium.ready;
  let state;
  try {
    state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(sodium.from_base64(att.header, B64()), sodium.from_base64(att.key, B64()));
  } catch {
    throw new MediaError('decrypt', 'This file could not be decrypted.');
  }
  const out = new Uint8Array(att.size);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    const r = sodium.crypto_secretstream_xchacha20poly1305_pull(state, chunks[i]!, null);
    if (!r) throw new MediaError('decrypt', 'This file was tampered with or is corrupted.');
    const isLast = i === chunks.length - 1;
    const final = r.tag === sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL;
    // A FINAL tag must appear exactly on the last chunk: catches truncation and appended data.
    if (final !== isLast) throw new MediaError('integrity', 'This file is incomplete or was modified.');
    if (offset + r.message.length > out.length) throw new MediaError('integrity', 'This file is larger than declared.');
    out.set(r.message, offset);
    offset += r.message.length;
  }
  if (offset !== att.size || (await sha256Hex(out)) !== att.sha256) throw new MediaError('integrity', 'File integrity check failed.');
  return out;
}
