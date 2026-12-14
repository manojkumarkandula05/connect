import { useEffect, useState } from 'react';
import { getLock, unlockWithBiometric, verifyPin } from '../lib/applock';
import { Shell } from './Auth';
import { IconLock } from './icons';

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

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [bio, setBio] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void getLock().then((l) => setBio(!!l?.biometricId));
  }, []);
  return (
    <Shell>
      <div className="flex flex-1 flex-col items-center justify-center pb-16">
      <PinPrompt title="CONNECT is locked" onUnlock={onUnlock} />
      {bio && (
        <div className="mt-3 w-full max-w-xs">
          <button className="btn-tonal w-full !py-3.5" onClick={async () => ((await unlockWithBiometric()) ? onUnlock() : setError('Not verified. Use your PIN.'))}>
            Use fingerprint or face
          </button>
          {error && <p className="mt-2 text-center text-[14px] text-[#ef4444]">{error}</p>}
        </div>
      )}
      </div>
    </Shell>
  );
}
