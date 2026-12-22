import { Direction, type KeyPairType, type StorageType } from '@privacyresearch/libsignal-protocol-typescript';

/**
 * Minimal async key/value persistence. Implemented with IndexedDB on web,
 * SQLCipher/Keychain/Keystore-backed storage on native, and a Map in tests.
 */
export interface KV {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** Writes everything or nothing (undefined deletes the key). Storage that can be interrupted half-way must provide it. */
  setMany?(entries: [key: string, value: unknown][]): Promise<void>;
}

/** Collects writes and stores them together, so an interruption can never leave only some of them behind. */
export class StagedKV implements KV {
  private staged = new Map<string, unknown>();
  constructor(private base: KV) {}
  async get<T>(k: string) {
    return this.staged.has(k) ? (this.staged.get(k) as T | undefined) : this.base.get<T>(k);
  }
  async set(k: string, v: unknown) {
    this.staged.set(k, v);
  }
  async del(k: string) {
    this.staged.set(k, undefined);
  }
  async commit() {
    const entries = [...this.staged];
    if (this.base.setMany) return this.base.setMany(entries);
    for (const [k, v] of entries) await (v === undefined ? this.base.del(k) : this.base.set(k, v));
  }
}

export class MemoryKV implements KV {
  private m = new Map<string, unknown>();
  async get<T>(k: string) {
    return this.m.get(k) as T | undefined;
  }
  async set(k: string, v: unknown) {
    this.m.set(k, v);
  }
  async del(k: string) {
    this.m.delete(k);
  }
}

const toB64 = (buf: ArrayBuffer) => {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
};
const fromB64 = (b64: string): ArrayBuffer => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
};
export const bytes = { toB64, fromB64 };

type StoredPair = { pub: string; priv: string };
const pack = (k: KeyPairType): StoredPair => ({ pub: toB64(k.pubKey), priv: toB64(k.privKey) });
const unpack = (s: StoredPair | undefined): KeyPairType | undefined => (s ? { pubKey: fromB64(s.pub), privKey: fromB64(s.priv) } : undefined);

export interface IdentityChange {
  address: string;
  at: number;
}

/** Signal StorageType over a KV, with trust-on-first-use identity handling. */
export class SignalStore implements StorageType {
  /** Called when a contact's identity key changes (reinstall or possible MITM) so UI can warn. */
  onIdentityChange?: (change: IdentityChange) => void;

  constructor(private kv: KV) {}

  async getIdentityKeyPair() {
    return unpack(await this.kv.get<StoredPair>('identityKey'));
  }
  async getLocalRegistrationId() {
    return this.kv.get<number>('registrationId');
  }
  async setLocalIdentity(pair: KeyPairType, registrationId: number) {
    await this.kv.set('identityKey', pack(pair));
    await this.kv.set('registrationId', registrationId);
  }

  /**
   * Non-blocking approval (as Signal does by default): a changed identity is
   * accepted, but saveIdentity raises onIdentityChange so the UI shows a
   * "safety number changed" notice and the user can verify out of band.
   * Set `strictIdentity` to block sending to changed identities until re-verified.
   */
  strictIdentity = false;
  async isTrustedIdentity(identifier: string, identityKey: ArrayBuffer, _direction: Direction) {
    if (!this.strictIdentity) return true;
    const stored = await this.kv.get<string>(`identity:${addressName(identifier)}`);
    return stored === undefined || stored === toB64(identityKey);
  }

  async saveIdentity(encodedAddress: string, publicKey: ArrayBuffer) {
    const name = addressName(encodedAddress);
    const key = `identity:${name}`;
    const existing = await this.kv.get<string>(key);
    const next = toB64(publicKey);
    await this.kv.set(key, next);
    const changed = existing !== undefined && existing !== next;
    if (changed) this.onIdentityChange?.({ address: name, at: Date.now() });
    return changed;
  }

  async getRemoteIdentity(name: string) {
    return this.kv.get<string>(`identity:${name}`);
  }

  async loadPreKey(id: string | number) {
    return unpack(await this.kv.get<StoredPair>(`preKey:${id}`));
  }
  async storePreKey(id: string | number, pair: KeyPairType) {
    await this.kv.set(`preKey:${id}`, pack(pair));
  }
  async removePreKey(id: string | number) {
    await this.kv.del(`preKey:${id}`);
  }
  async loadSignedPreKey(id: string | number) {
    return unpack(await this.kv.get<StoredPair>(`signedPreKey:${id}`));
  }
  async storeSignedPreKey(id: string | number, pair: KeyPairType) {
    await this.kv.set(`signedPreKey:${id}`, pack(pair));
  }
  async removeSignedPreKey(id: string | number) {
    await this.kv.del(`signedPreKey:${id}`);
  }
  async loadSession(address: string) {
    return this.kv.get<string>(`session:${address}`);
  }
  async storeSession(address: string, record: string) {
    await this.kv.set(`session:${address}`, record);
  }
  async removeSession(address: string) {
    await this.kv.del(`session:${address}`);
  }

  async getCounter(name: string) {
    return (await this.kv.get<number>(`counter:${name}`)) ?? 0;
  }
  async setCounter(name: string, v: number) {
    await this.kv.set(`counter:${name}`, v);
  }
}

/** "user.device.1" -> "user.device" (Signal appends ".<deviceId>"). */
export function addressName(encoded: string) {
  const i = encoded.lastIndexOf('.');
  return i > 0 && /^\d+$/.test(encoded.slice(i + 1)) ? encoded.slice(0, i) : encoded;
}
