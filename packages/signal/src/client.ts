import {
  FingerprintGenerator,
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
} from '@privacyresearch/libsignal-protocol-typescript';
import type { DeviceKeys, PreKeyBundle } from '@connect/protocol';
import { bytes, type KV, SignalStore, StagedKV } from './store';

const SIGNAL_DEVICE = 1;
const INITIAL_PREKEYS = 100;
export const PREKEY_LOW_WATERMARK = 20;

export interface Envelope {
  deviceId: string;
  type: 1 | 3;
  body: string;
}

export interface Recipient {
  userId: string;
  deviceId: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

const address = (userId: string, deviceId: string) => new SignalProtocolAddress(`${userId}.${deviceId}`, SIGNAL_DEVICE);

/**
 * One SignalClient per installed device. Wraps X3DH session setup, Double
 * Ratchet encryption and decryption. No custom cryptography lives here — all
 * primitives and the protocol come from the Signal implementation.
 */
export class SignalClient {
  readonly store: SignalStore;
  /** Serialises work per remote address; ratchet state must never be mutated concurrently. */
  private queues = new Map<string, Promise<unknown>>();

  /** `exclusive` runs a job under a named lock shared by every tab using the same storage (none needed for one process). */
  constructor(
    private kv: KV,
    private exclusive: <T>(name: string, job: () => Promise<T>) => Promise<T> = (_name, job) => job(),
  ) {
    this.store = new SignalStore(kv);
  }

  async isInitialised() {
    return (await this.store.getIdentityKeyPair()) !== undefined;
  }

  /** Generates this device's identity and initial prekeys. Returns the PUBLIC parts to upload. */
  async initialise(): Promise<DeviceKeys> {
    const identity = await KeyHelper.generateIdentityKeyPair();
    const registrationId = KeyHelper.generateRegistrationId();
    await this.store.setLocalIdentity(identity, registrationId);
    const signedPreKey = await this.rotateSignedPreKey(1);
    const preKeys = await this.generatePreKeys(INITIAL_PREKEYS);
    return {
      identityKey: bytes.toB64(identity.pubKey),
      registrationId,
      signedPreKey,
      preKeys,
    };
  }

  async rotateSignedPreKey(keyId?: number) {
    const identity = await this.store.getIdentityKeyPair();
    if (!identity) throw new Error('Device keys not initialised');
    const id = keyId ?? (await this.store.getCounter('signedPreKey')) + 1;
    await this.store.setCounter('signedPreKey', id);
    const spk = await KeyHelper.generateSignedPreKey(identity, id);
    await this.store.storeSignedPreKey(id, spk.keyPair);
    return { keyId: id, publicKey: bytes.toB64(spk.keyPair.pubKey), signature: bytes.toB64(spk.signature) };
  }

  async generatePreKeys(count: number) {
    const start = (await this.store.getCounter('preKey')) + 1;
    const out: { keyId: number; publicKey: string }[] = [];
    for (let id = start; id < start + count; id++) {
      const pk = await KeyHelper.generatePreKey(id);
      await this.store.storePreKey(id, pk.keyPair);
      out.push({ keyId: id, publicKey: bytes.toB64(pk.keyPair.pubKey) });
    }
    await this.store.setCounter('preKey', start + count - 1);
    return out;
  }

  async hasSession(r: Recipient) {
    return new SessionCipher(this.store, address(r.userId, r.deviceId)).hasOpenSession();
  }

  /** Establishes an outgoing session from a server-provided prekey bundle (X3DH). */
  async processBundle(bundle: PreKeyBundle) {
    const addr = address(bundle.userId, bundle.deviceId);
    await this.serial(addr.toString(), () =>
      new SessionBuilder(this.store, addr).processPreKey({
        registrationId: bundle.registrationId,
        identityKey: bytes.fromB64(bundle.identityKey),
        signedPreKey: {
          keyId: bundle.signedPreKey.keyId,
          publicKey: bytes.fromB64(bundle.signedPreKey.publicKey),
          signature: bytes.fromB64(bundle.signedPreKey.signature),
        },
        preKey: bundle.preKey ? { keyId: bundle.preKey.keyId, publicKey: bytes.fromB64(bundle.preKey.publicKey) } : undefined,
      }),
    );
  }

  /** Encrypts plaintext once per target device. Sessions must already exist (see processBundle). */
  async encrypt(targets: Recipient[], plaintext: string): Promise<Envelope[]> {
    const data = enc.encode(plaintext);
    return Promise.all(
      targets.map(async (t) => {
        const addr = address(t.userId, t.deviceId);
        const msg = await this.serial(addr.toString(), () =>
          new SessionCipher(this.store, addr).encrypt(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer),
        );
        if (!msg.body || (msg.type !== 1 && msg.type !== 3)) throw new Error('Encryption produced no ciphertext');
        return { deviceId: t.deviceId, type: msg.type as 1 | 3, body: btoa(msg.body) };
      }),
    );
  }

  /**
   * A message can be decrypted only once. With `keepAs`, its text is stored under that key in the same write as the
   * advanced session, so closing the app at that moment cannot lose it. The caller removes it once it is saved.
   */
  async decrypt(sender: Recipient, type: 1 | 3, body: string, keepAs?: string): Promise<string> {
    const addr = address(sender.userId, sender.deviceId);
    const binary = atob(body);
    return this.serial(addr.toString(), async () => {
      const staged = new StagedKV(this.kv);
      const store = new SignalStore(staged);
      store.strictIdentity = this.store.strictIdentity;
      store.onIdentityChange = (change) => this.store.onIdentityChange?.(change);
      const cipher = new SessionCipher(store, addr);
      const plain = dec.decode(await (type === 3 ? cipher.decryptPreKeyWhisperMessage(binary, 'binary') : cipher.decryptWhisperMessage(binary, 'binary')));
      if (keepAs) await staged.set(keepAs, plain);
      await staged.commit();
      return plain;
    });
  }

  /** Drops the session with a device (e.g. after it was revoked) so it can never be encrypted to again. */
  async forget(r: Recipient) {
    await this.store.removeSession(address(r.userId, r.deviceId).toString());
  }

  /** Human-comparable safety number for identity verification between two users. */
  async safetyNumber(localUserId: string, remoteUserId: string, remoteIdentityKeyB64: string) {
    const identity = await this.store.getIdentityKeyPair();
    if (!identity) throw new Error('Device keys not initialised');
    return new FingerprintGenerator(5200).createFor(localUserId, identity.pubKey, remoteUserId, bytes.fromB64(remoteIdentityKeyB64));
  }

  private serial<T>(key: string, job: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const run = () => this.exclusive(`signal:${key}`, job);
    const next = prev.then(run, run);
    this.queues.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  }
}
