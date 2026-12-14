import { idbKV } from './idb';

/**
 * Application lock. The PIN is never stored: only a PBKDF2-SHA256 hash
 * (600k iterations, random salt) via WebCrypto. Failed attempts are throttled.
 */
interface LockConfig {
  salt: string;
  hash: string;
  timeoutSec: number;
  failures: number;
  lockedUntil: number;
  /** WebAuthn credential id for biometric / device unlock (Windows Hello, Touch ID, Android). */
  biometricId?: string;
}

const ITERATIONS = 600_000;
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS }, key, 256);
}

export async function getLock() {
  return idbKV.get<LockConfig>('applock');
}

export async function setPin(pin: string, timeoutSec: number) {
  if (!/^\d{4,12}$/.test(pin)) throw new Error('Use 4–12 digits.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await idbKV.set('applock', { salt: b64(salt), hash: b64(await derive(pin, salt)), timeoutSec, failures: 0, lockedUntil: 0 } satisfies LockConfig);
}

export async function setLockTimeout(timeoutSec: number) {
  const c = await getLock();
  if (c) await idbKV.set('applock', { ...c, timeoutSec });
}

export async function removePin() {
  await idbKV.del('applock');
}

export async function verifyPin(pin: string): Promise<{ ok: true } | { ok: false; retryInSec?: number }> {
  const c = await getLock();
  if (!c) return { ok: true };
  const now = Date.now();
  if (c.lockedUntil > now) return { ok: false, retryInSec: Math.ceil((c.lockedUntil - now) / 1000) };
  const candidate = new Uint8Array(await derive(pin, unb64(c.salt)));
  const expected = unb64(c.hash);
  let diff = candidate.length ^ expected.length;
  for (let i = 0; i < Math.min(candidate.length, expected.length); i++) diff |= candidate[i]! ^ expected[i]!;
  if (diff === 0) {
    await idbKV.set('applock', { ...c, failures: 0, lockedUntil: 0 });
    return { ok: true };
  }
  const failures = c.failures + 1;
  // Exponential back-off after 5 failures: 30s, 60s, 120s...
  const lockedUntil = failures >= 5 ? now + 30_000 * 2 ** (failures - 5) : 0;
  await idbKV.set('applock', { ...c, failures, lockedUntil });
  return { ok: false, retryInSec: lockedUntil ? Math.ceil((lockedUntil - now) / 1000) : undefined };
}

// ---------------- biometric / device unlock (WebAuthn) ----------------
//
// Uses a platform authenticator with user verification (fingerprint, face or
// device PIN). It gates the app UI like the PIN does; the PIN remains the
// fallback and protects hidden chats. On the web this does not encrypt local
// storage at rest (see docs/SECURITY.md).

export async function biometricAvailable() {
  try {
    return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

export async function enableBiometric() {
  const c = await getLock();
  if (!c) throw new Error('Set an app PIN first; it stays as the fallback.');
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'CONNECT', id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'connect-app-lock', displayName: 'CONNECT app lock' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Biometric setup was cancelled.');
  await idbKV.set('applock', { ...c, biometricId: b64(cred.rawId) } satisfies LockConfig);
}

export async function disableBiometric() {
  const c = await getLock();
  if (c) await idbKV.set('applock', { ...c, biometricId: undefined });
}

/** Returns true only if the platform authenticator verified the user (UV flag set). */
export async function unlockWithBiometric() {
  const c = await getLock();
  if (!c?.biometricId) return false;
  try {
    const a = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: unb64(c.biometricId) }],
        userVerification: 'required',
        rpId: location.hostname,
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    const data = a && new Uint8Array((a.response as AuthenticatorAssertionResponse).authenticatorData);
    return !!data && data.length > 32 && (data[32]! & 0x04) !== 0;
  } catch {
    return false;
  }
}

/** The part of the lock shared with your other devices (no biometric credential: that is per device). */
export async function sharedLock() {
  const c = await getLock();
  return c ? { salt: c.salt, hash: c.hash, timeoutSec: c.timeoutSec } : null;
}

/** Applies a lock received from one of your own devices, keeping this device's biometric setting. */
export async function applySharedLock(l: { salt: string; hash: string; timeoutSec: number } | null) {
  if (!l) return removePin();
  const c = await getLock();
  const samePin = c?.salt === l.salt && c?.hash === l.hash;
  await idbKV.set('applock', { ...l, failures: samePin ? c!.failures : 0, lockedUntil: samePin ? c!.lockedUntil : 0, biometricId: c?.biometricId } satisfies LockConfig);
}
