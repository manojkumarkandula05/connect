import { useEffect, useState } from 'react';
import { getLock, unlockWithBiometric, verifyPin } from '../lib/applock';
import { Shell } from './Auth';
import { IconFingerprint, IconLock } from './icons';

/** PIN prompt used for the app lock and for opening hidden chats. */
export function PinPrompt({ title, onUnlock, onCancel }: { title: string; onUnlock: () => void; onCancel?: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="w-full max-w-xs space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await verifyPin(pin);
        setBusy(false);
        setPin('');
        if (r.ok) onUnlock();
        else setError(r.retryInSec ? `Too many attempts. Try again in ${r.retryInSec}s.` : 'Incorrect PIN.');
      }}
    >
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-accent/12 text-accent">
          <IconLock width={28} height={28} />
        </div>
        <h1 className="text-[24px] font-bold tracking-[-0.03em]">{title}</h1>
        <p className="mt-1 text-[14px] muted">Enter your PIN</p>
      </div>
      <input className="input !rounded-[18px] !py-4 text-center !text-[26px] tracking-[0.5em]" type="password" inputMode="numeric" autoFocus maxLength={12} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="PIN" />
      {error && <p className="text-center text-[14px] text-[#ef4444]">{error}</p>}
      <button className="btn-primary w-full !py-3.5" disabled={busy || pin.length < 4}>
        {busy ? 'Checking…' : 'Unlock'}
      </button>
      {onCancel && (
        <button type="button" className="btn-ghost w-full" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  );
}

const MAX_BIOMETRIC_TRIES = 3;

/**
 * Lock screen. With biometric unlock set up on this device, the fingerprint / face / Windows Hello prompt
 * opens straight away; after 3 failed or cancelled attempts it switches to the PIN. "Use PIN" is always offered.
 */
export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [mode, setMode] = useState<'checking' | 'biometric' | 'pin'>('checking');
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function attempt() {
    if (busy) return;
    setBusy(true);
    setError('');
    const ok = await unlockWithBiometric();
    setBusy(false);
    if (ok) return onUnlock();
    const n = tries + 1;
    setTries(n);
    if (n >= MAX_BIOMETRIC_TRIES) {
      setMode('pin');
      setError('');
    } else setError(`Not recognised. ${MAX_BIOMETRIC_TRIES - n} ${MAX_BIOMETRIC_TRIES - n === 1 ? 'try' : 'tries'} left before your PIN is needed.`);
  }

  useEffect(() => {
    void getLock().then((l) => {
      if (!l?.biometricId) return setMode('pin');
      setMode('biometric');
    });
  }, []);
  // Ask straight away when the lock screen appears (some browsers need a tap first; the button covers that).
  useEffect(() => {
    if (mode === 'biometric' && tries === 0) void attempt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  return (
    <Shell>
      <div className="flex flex-1 flex-col items-center justify-center pb-16">
        {mode === 'pin' && (
          <>
            {tries >= MAX_BIOMETRIC_TRIES && <p className="mb-2 max-w-xs text-center text-[13.5px] muted">Fingerprint or face wasn’t recognised {MAX_BIOMETRIC_TRIES} times.</p>}
            <PinPrompt title="CONNECT is locked" onUnlock={onUnlock} />
          </>
        )}
        {mode === 'biometric' && (
          <div className="flex w-full max-w-xs flex-col items-center text-center">
            <button
              className="mb-5 grid h-24 w-24 place-items-center rounded-full bg-accent/12 text-[color-mix(in_oklab,var(--accent)_70%,black)] transition active:scale-95 dark:text-accent"
              onClick={() => void attempt()}
              disabled={busy}
              aria-label="Unlock with fingerprint or face"
            >
              <IconFingerprint width={44} height={44} className={busy ? 'animate-pulse' : ''} />
            </button>
            <h1 className="text-[24px] font-bold tracking-[-0.03em]">CONNECT is locked</h1>
            <p className="mt-1 text-[14px] muted">{busy ? 'Waiting for fingerprint or face…' : 'Tap to unlock with fingerprint or face'}</p>
            {error && <p className="mt-3 text-[14px] text-[#ef4444]">{error}</p>}
            <button className="btn-ghost mt-8" onClick={() => setMode('pin')}>
              Use PIN instead
            </button>
          </div>
        )}
      </div>
    </Shell>
  );
}
