import { useState } from 'react';
import { errorText } from '../lib/engine';
import { IconMail } from './icons';
import { Segmented } from './kit';
import { PhoneField, phoneE164, useCountry } from './phone';

export type PersonQuery = { email: string } | { phone: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Email or phone lookup field. Phone numbers are ones people chose to add to their profile. */
export function FindPerson({ onSubmit, action, busyLabel, autoFocus }: { onSubmit: (q: PersonQuery) => Promise<void>; action: string; busyLabel: string; autoFocus?: boolean }) {
  const [by, setBy] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useCountry();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = by === 'email' ? EMAIL_RE.test(email.trim()) : phone.replace(/\D/g, '').length >= 5;

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        let q: PersonQuery;
        if (by === 'email') q = { email: email.trim().toLowerCase() };
        else {
          const e164 = phoneE164(phone, country);
          if (!e164) return setError('That number doesn’t look right for the selected country.');
          q = { phone: e164 };
        }
        setBusy(true);
        try {
          await onSubmit(q);
          setEmail('');
          setPhone('');
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Segmented
        label="Find by"
        value={by}
        options={[
          ['email', 'Email'],
          ['phone', 'Phone'],
        ]}
        onChange={(v) => (setBy(v), setError(''))}
      />
      {by === 'email' ? (
        <label className="flex items-center gap-2.5 rounded-full border border-ink-200 bg-white px-4 transition focus-within:border-accent focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_12%,transparent)] dark:border-white/10 dark:bg-white/[0.04]">
          <IconMail width={18} height={18} className="text-ink-400" />
          <input
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus={autoFocus}
            placeholder="their@email.com"
            aria-label="Their email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-w-0 flex-1 bg-transparent py-3 text-[16px] outline-none placeholder:text-ink-400"
          />
        </label>
      ) : (
        <PhoneField country={country} onCountry={setCountry} value={phone} onChange={setPhone} autoFocus size="md" />
      )}
      <p className="px-1 text-[12.5px] leading-snug text-ink-400">
        {by === 'email' ? 'Type their exact email address. They need to be on CONNECT.' : 'Works only if they added this number in Settings. Numbers aren’t verified, so check the name before you share anything private.'}
      </p>
      {error && <p className="px-1 text-[13px] text-[#ef4444]">{error}</p>}
      <button className="btn-primary w-full !py-3.5" disabled={busy || !ready}>
        {busy ? busyLabel : action}
      </button>
    </form>
  );
}
