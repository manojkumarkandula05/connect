import type Sodium from 'libsodium-wrappers-sumo';

// Argon2id lives only in libsodium's "sumo" build; load it lazily so it is not in the main bundle.
async function lib(): Promise<typeof Sodium> {
  const m = (await import('libsodium-wrappers-sumo')) as unknown as { default: typeof Sodium };
  await m.default.ready;
  return m.default;
}

/**
 * Encrypted backups of local message history.
 *
 * Format (all integers big-endian):
 *   "CNBK" | version u8 (1) | salt[16] | opslimit u32 | memlimit u32 | secretstream header[24]
 *   then records: length u32 | secretstream ciphertext, the last record tagged FINAL.
 *
 * The key is derived from the user's passphrase with Argon2id (crypto_pwhash,
 * libsodium's "moderate" limits), and the payload is encrypted with
 * XChaCha20-Poly1305 secretstream. Nothing is ever uploaded: the user keeps
 * the file. Signal identity keys are deliberately NOT included, so a restored
 * device registers fresh keys; only history and settings come back.
 */

const MAGIC = [0x43, 0x4e, 0x42, 0x4b]; // CNBK
const VERSION = 1;
const RECORD = 256 * 1024;

export class BackupError extends Error {
  constructor(
    public code: 'bad_format' | 'wrong_passphrase' | 'corrupt' | 'weak_passphrase',
    message: string,
  ) {
    super(message);
  }
}

const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const readU32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;

export interface BackupOptions {
  /** Override Argon2id cost (tests only). */
  opslimit?: number;
  memlimit?: number;
}

export async function encryptBackup(data: unknown, passphrase: string, opts: BackupOptions = {}): Promise<Uint8Array> {
  if (passphrase.length < 10) throw new BackupError('weak_passphrase', 'Use a passphrase of at least 10 characters.');
  const sodium = await lib();
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const opslimit = opts.opslimit ?? sodium.crypto_pwhash_OPSLIMIT_MODERATE;
  const memlimit = opts.memlimit ?? sodium.crypto_pwhash_MEMLIMIT_MODERATE;
  const key = sodium.crypto_pwhash(sodium.crypto_secretstream_xchacha20poly1305_KEYBYTES, passphrase, salt, opslimit, memlimit, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const { state, header } = sodium.crypto_secretstream_xchacha20poly1305_init_push(key);
  const plain = new TextEncoder().encode(JSON.stringify(data));
  const parts: Uint8Array[] = [new Uint8Array([...MAGIC, VERSION]), salt, u32(opslimit), u32(memlimit), header];
  for (let off = 0; off < plain.length || off === 0; off += RECORD) {
    const chunk = plain.subarray(off, off + RECORD);
    const last = off + RECORD >= plain.length;
    const tag = last ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL : sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
    const c = sodium.crypto_secretstream_xchacha20poly1305_push(state, chunk, null, tag);
    parts.push(u32(c.length), c);
    if (last) break;
  }
  sodium.memzero(key);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, (o += p.length) - p.length);
  return out;
}

export async function decryptBackup<T = unknown>(file: Uint8Array, passphrase: string): Promise<T> {
  const sodium = await lib();
  const HEAD = 5 + sodium.crypto_pwhash_SALTBYTES + 8 + sodium.crypto_secretstream_xchacha20poly1305_HEADERBYTES;
  if (file.length < HEAD || MAGIC.some((m, i) => file[i] !== m)) throw new BackupError('bad_format', 'This is not a CONNECT backup file.');
  if (file[4] !== VERSION) throw new BackupError('bad_format', 'This backup was made by a newer version of CONNECT.');
  let o = 5;
  const salt = file.subarray(o, (o += sodium.crypto_pwhash_SALTBYTES));
  const opslimit = readU32(file, o);
  const memlimit = readU32(file, o + 4);
  o += 8;
  // Refuse absurd costs from a tampered header (DoS on restore).
  if (opslimit < 1 || opslimit > 20 || memlimit > 1024 * 1024 * 1024) throw new BackupError('bad_format', 'Backup header is invalid.');
  const header = file.subarray(o, (o += sodium.crypto_secretstream_xchacha20poly1305_HEADERBYTES));
  const key = sodium.crypto_pwhash(sodium.crypto_secretstream_xchacha20poly1305_KEYBYTES, passphrase, salt, opslimit, memlimit, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(header, key);
  sodium.memzero(key);
  const chunks: Uint8Array[] = [];
  let final = false;
  let first = true;
  while (o < file.length) {
    if (final) throw new BackupError('corrupt', 'The backup has unexpected data after its end.');
    const len = readU32(file, o);
    o += 4;
    if (o + len > file.length) throw new BackupError('corrupt', 'The backup file is truncated.');
    const r = sodium.crypto_secretstream_xchacha20poly1305_pull(state, file.subarray(o, o + len), null);
    o += len;
    if (!r) throw first ? new BackupError('wrong_passphrase', 'Wrong passphrase, or the file is damaged.') : new BackupError('corrupt', 'The backup file is damaged.');
    first = false;
    chunks.push(r.message);
    final = r.tag === sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL;
  }
  if (!final) throw new BackupError('corrupt', 'The backup file is truncated.');
  const plain = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) plain.set(c, (p += c.length) - c.length);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
