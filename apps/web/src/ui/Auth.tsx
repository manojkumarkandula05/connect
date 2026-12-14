import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ProfilePhoto } from './ProfilePhoto';
import type { EmailCodePurpose } from '@connect/protocol';
import { client, actions, errorText } from '../lib/engine';
import { Avatar, Segmented } from './kit';
import { PhoneField, phoneE164, useCountry } from './phone';
import { IconBack, IconEye, IconEyeOff, IconLock, IconMail, IconShield, IconSparkle } from './icons';

export function Shell({ children, onBack }: { children: React.ReactNode; onBack?: () => void }) {
  return (
    <div className="relative flex min-h-full flex-col overflow-clip bg-white dark:bg-ink-950">
      <div className="relative z-10 flex h-14 items-center px-3 pt-[env(safe-area-inset-top)]">
        {onBack && (
          <button className="icon-btn" onClick={onBack} aria-label="Back">
            <IconBack width={22} height={22} />
          </button>
        )}
      </div>
      <div className="relative z-10 mx-auto flex w-full max-w-[400px] flex-1 flex-col px-6 pb-[max(env(safe-area-inset-bottom),24px)]">{children}</div>
    </div>
  );
}

function Hero({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-8 animate-rise">
      <img src="/icon.svg" alt="" className="mb-7 h-14 w-14 rounded-[18px]" />
      <h1 className="text-[30px] font-semibold leading-[1.12] tracking-[-0.03em]">{title}</h1>
      <p className="mt-2.5 text-[16px] leading-relaxed muted">{children}</p>
    </div>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const lastEmail = () => {
  try {
    return localStorage.getItem('connect.email') ?? '';
  } catch {
    return '';
  }
};

/** Rough guide only; the server's rule is just 8+ characters. */
function strength(pw: string) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (pw.length < 8) return { level: 0, label: pw ? 'Too short — use at least 8 characters' : 'At least 8 characters' };
  if (score <= 2) return { level: 1, label: 'Okay — longer is stronger' };
  if (score <= 3) return { level: 2, label: 'Good' };
  return { level: 3, label: 'Strong' };
}

export function TextField({ label, icon, error, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; icon?: React.ReactNode; error?: boolean }) {
  return (
    <label className="block">
      <span className="mb-1.5 block px-1 text-[13px] font-medium text-ink-500">{label}</span>
      <span className={`flex items-center gap-2.5 rounded-2xl border bg-white px-4 transition focus-within:border-accent focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_12%,transparent)] dark:bg-white/[0.04] ${error ? 'border-[#ef4444]/60' : 'border-ink-200 dark:border-white/10'}`}>
        {icon && <span className="text-ink-400">{icon}</span>}
        <input {...props} className="min-w-0 flex-1 bg-transparent py-3.5 text-[16px] outline-none placeholder:text-ink-400" />
      </span>
    </label>
  );
}

export function PasswordField({ label, value, onChange, autoComplete, meter, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoComplete: 'current-password' | 'new-password'; meter?: boolean; autoFocus?: boolean }) {
  const [show, setShow] = useState(false);
  const s = strength(value);
  return (
    <div>
      <span className="mb-1.5 block px-1 text-[13px] font-medium text-ink-500">{label}</span>
      <span className="flex items-center gap-2.5 rounded-2xl border border-ink-200 bg-white px-4 transition focus-within:border-accent focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_12%,transparent)] dark:border-white/10 dark:bg-white/[0.04]">
        <IconLock width={18} height={18} className="text-ink-400" />
        <input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          maxLength={128}
          aria-label={label}
          className="min-w-0 flex-1 bg-transparent py-3.5 text-[16px] outline-none placeholder:text-ink-400"
          placeholder={meter ? 'At least 8 characters' : 'Password'}
        />
        <button type="button" className="-mr-1 rounded-full p-1.5 text-ink-400 transition hover:text-ink-700 dark:hover:text-ink-200" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}>
          {show ? <IconEyeOff width={18} height={18} /> : <IconEye width={18} height={18} />}
        </button>
      </span>
      {meter && (
        <div className="mt-2 px-1">
          <div className="flex gap-1.5">
            {[1, 2, 3].map((n) => (
              <span key={n} className={`h-1 flex-1 rounded-full transition-colors duration-300 ${s.level >= n ? (s.level === 1 ? 'bg-amber-400' : 'bg-accent') : 'bg-ink-100 dark:bg-white/10'}`} />
            ))}
          </div>
          <p className={`mt-1.5 text-[12.5px] ${s.level === 0 && value ? 'text-[#ef4444]' : 'text-ink-400'}`}>{s.label}</p>
        </div>
      )}
    </div>
  );
}

type Mode = 'signin' | 'signup' | 'forgot';
type Pending = { email: string; purpose: EmailCodePurpose; devCode: string | null; resendAt: number; password?: string };

export function SignIn() {
  const [mode, setMode] = useState<Mode>(lastEmail() ? 'signin' : 'signup');
  const [email, setEmail] = useState(lastEmail());
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [resetCode, setResetCode] = useState<string | null>(null);

  const cleanEmail = email.trim().toLowerCase();
  const emailOk = EMAIL_RE.test(cleanEmail);

  async function sendCode(purpose: EmailCodePurpose, to = cleanEmail, pw = password) {
    setBusy(true);
    setError('');
    try {
      const r = await client.requestEmailCode(to, purpose, purpose === 'signup' ? pw : undefined);
      setPending({ email: to, purpose, devCode: r.delivery === 'development' ? (r.devCode ?? '') : null, resendAt: Date.now() + 30_000, password: purpose === 'signup' ? pw : undefined });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!emailOk) return setError('Enter a valid email address.');
    if (mode === 'forgot') return sendCode('reset');
    if (mode === 'signup') {
      if (password.length < 8) return setError('Use at least 8 characters for your password.');
      return sendCode('signup');
    }
    setBusy(true);
    setError('');
    try {
      await actions.loginWithPassword(cleanEmail, password);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (pending && resetCode !== null)
    return (
      <Shell onBack={() => setResetCode(null)}>
        <NewPasswordStep email={pending.email} code={resetCode} onBadCode={(msg) => (setResetCode(null), setError(msg))} />
      </Shell>
    );

  if (pending)
    return (
      <Shell onBack={() => (setPending(null), setError(''))}>
        <CodeStep
          pending={pending}
          onResend={() => sendCode(pending.purpose, pending.email, pending.password)}
          busy={busy}
          error={error}
          setError={setError}
          onCode={pending.purpose === 'reset' ? async (c) => setResetCode(c) : (c) => actions.confirmEmailCode(pending.email, pending.purpose, c)}
        />
      </Shell>
    );

  const titles: Record<Mode, [string, string]> = {
    signin: ['Welcome back', 'Sign in to your CONNECT account. Your messages stay end-to-end encrypted on your devices.'],
    signup: ['Welcome to CONNECT', 'Private conversations, encrypted end to end. Create an account with your email.'],
    forgot: ['Reset password', 'Enter your account’s email and we’ll send you a 6-digit code to choose a new password.'],
  };

  return (
    <Shell onBack={mode === 'forgot' ? () => (setMode('signin'), setError('')) : undefined}>
      <Hero title={titles[mode][0]}>{titles[mode][1]}</Hero>
      <form onSubmit={submit} className="flex flex-1 animate-rise flex-col [animation-delay:60ms]" noValidate>
        {mode !== 'forgot' && (
          <div className="mb-5">
            <Segmented
              label="Account"
              value={mode}
              options={[
                ['signin', 'Sign in'],
                ['signup', 'Create account'],
              ]}
              onChange={(m) => (setMode(m), setError(''))}
            />
          </div>
        )}
        <div className="space-y-4">
          <TextField
            label="Email"
            icon={<IconMail width={18} height={18} />}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus={!email}
            maxLength={254}
          />
          {mode !== 'forgot' && (
            <PasswordField
              key={mode}
              label={mode === 'signup' ? 'Create a password' : 'Password'}
              value={password}
              onChange={setPassword}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              meter={mode === 'signup'}
              autoFocus={!!email}
            />
          )}
        </div>
        {mode === 'signin' && (
          <div className="mt-2 flex justify-end">
            <button type="button" className="rounded-full px-2 py-1 text-[13.5px] font-medium text-[color-mix(in_oklab,var(--accent)_75%,black)] transition hover:bg-accent/10 dark:text-accent" onClick={() => (setMode('forgot'), setError(''))}>
              Forgot password?
            </button>
          </div>
        )}
        {error && <p className="mt-3 animate-pop px-1 text-[14px] text-[#ef4444]">{error}</p>}
        <div className="min-h-8 flex-1" />
        {mode === 'signup' && (
          <p className="mb-4 flex items-start gap-2 px-1 text-[13px] leading-snug muted">
            <IconShield width={16} height={16} className="mt-px shrink-0" />
            We’ll email you a code to confirm it’s your address. Your email is only used to sign in and to let people who already know it find you.
          </p>
        )}
        <button className="btn-primary w-full !py-4 !text-[17px]" disabled={busy || !email.trim() || (mode !== 'forgot' && !password)}>
          {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send code'}
        </button>
        {mode === 'signin' && (
          <>
            <div className="my-4 flex items-center gap-3 text-[12.5px] text-ink-400">
              <span className="h-px flex-1 bg-ink-100 dark:bg-white/10" />
              or
              <span className="h-px flex-1 bg-ink-100 dark:bg-white/10" />
            </div>
            <button type="button" className="btn-outline w-full !py-3.5" disabled={busy} onClick={() => (emailOk ? void sendCode('login') : setError('Enter your email first, then we’ll send the code there.'))}>
              <IconMail width={18} height={18} /> Email me a sign-in code
            </button>
          </>
        )}
      </form>
    </Shell>
  );
}

function NewPasswordStep({ email, code, onBadCode }: { email: string; code: string; onBadCode: (msg: string) => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="flex flex-1 flex-col"
      onSubmit={async (e) => {
        e.preventDefault();
        if (password.length < 8) return setError('Use at least 8 characters.');
        setBusy(true);
        setError('');
        try {
          await actions.confirmEmailCode(email, 'reset', code, password);
        } catch (err) {
          const msg = errorText(err);
          if (/code/i.test(msg)) onBadCode(msg);
          else setError(msg);
          setBusy(false);
        }
      }}
    >
      <Hero title="New password">
        Choose a new password for <span className="font-semibold text-ink-900 dark:text-white">{email}</span>. Your devices stay signed in and your messages are untouched.
      </Hero>
      <div className="animate-rise [animation-delay:60ms]">
        <PasswordField label="New password" value={password} onChange={setPassword} autoComplete="new-password" meter autoFocus />
      </div>
      {error && <p className="mt-3 px-1 text-[14px] text-[#ef4444]">{error}</p>}
      <div className="flex-1" />
      <button className="btn-primary mt-8 w-full !py-4 !text-[17px]" disabled={busy || password.length < 8}>
        {busy ? 'Saving…' : 'Save and sign in'}
      </button>
    </form>
  );
}

function CodeStep({ pending, onResend, busy, error, setError, onCode }: { pending: Pending; onResend: () => void; busy: boolean; error: string; setError: (e: string) => void; onCode: (code: string) => Promise<void> }) {
  const { email, devCode, resendAt, purpose } = pending;
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''));
  const [verifying, setVerifying] = useState(false);
  const [now, setNow] = useState(Date.now());
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const code = digits.join('');

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setDigits(Array(6).fill(''));
    refs.current[0]?.focus();
  }, [resendAt]);

  async function verify(c: string) {
    setVerifying(true);
    setError('');
    try {
      await onCode(c);
      if (purpose === 'reset') setVerifying(false);
    } catch (err) {
      setError(errorText(err));
      setDigits(Array(6).fill(''));
      refs.current[0]?.focus();
      setVerifying(false);
    }
  }

  function fill(from: number, value: string) {
    const chars = value.replace(/\D/g, '').split('');
    if (!chars.length) return;
    const next = [...digits];
    chars.forEach((ch, k) => from + k < 6 && (next[from + k] = ch));
    setDigits(next);
    const joined = next.join('');
    refs.current[Math.min(from + chars.length, 5)]?.focus();
    if (joined.length === 6 && !next.includes('')) void verify(joined);
  }

  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
  return (
    <>
      <Hero title={purpose === 'signup' ? 'Confirm your email' : 'Check your email'}>
        {purpose === 'signup' ? 'We sent a 6-digit code to ' : 'If there’s an account for '}
        <span className="font-semibold text-ink-900 dark:text-white">{email}</span>
        {purpose === 'signup' ? '. Enter it to finish creating your account.' : ', we sent it a 6-digit code. Check spam too.'}
      </Hero>

      {devCode !== null && (
        <div className="mb-6 animate-pop rounded-[20px] border border-amber-400/40 bg-amber-50 p-4 dark:border-amber-400/25 dark:bg-amber-400/10">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-amber-800 dark:text-amber-300">
            <IconSparkle width={15} height={15} /> Development server — no email was sent
          </div>
          <p className="mt-1 text-[13px] leading-snug text-amber-900/80 dark:text-amber-100/70">
            {devCode
              ? 'This server has no email provider configured, so the code is shown here instead. Real email needs SMTP settings in the server’s .env.'
              : 'No code was issued for this address (for example, it has no account, or it already has one). A real server would explain this in an email to that inbox.'}
          </p>
          {devCode && (
            <button className="mt-3 flex w-full items-center justify-between rounded-2xl border border-amber-200 bg-white px-4 py-3 text-left transition active:scale-[0.98] dark:border-amber-400/20 dark:bg-black/30" onClick={() => fill(0, devCode)}>
              <span className="font-mono text-[24px] font-semibold tracking-[0.3em]">{devCode}</span>
              <span className="text-[13px] font-semibold text-accent">Use code</span>
            </button>
          )}
        </div>
      )}

      <div className="flex animate-rise justify-between gap-2 [animation-delay:60ms]" onPaste={(e) => (e.preventDefault(), fill(0, e.clipboardData.getData('text')))}>
        {digits.map((d, i) => (
          <input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            value={d}
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            aria-label={`Digit ${i + 1}`}
            maxLength={6}
            disabled={verifying}
            autoFocus={i === 0}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '');
              if (!v) {
                const next = [...digits];
                next[i] = '';
                return setDigits(next);
              }
              fill(i, v.length > 1 ? v.slice(d ? 1 : 0) : v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && !digits[i] && i > 0) refs.current[i - 1]?.focus();
              if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
              if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus();
            }}
            className={`aspect-[4/5] w-full min-w-0 rounded-[16px] border-2 bg-white text-center text-[26px] font-semibold outline-none transition duration-200 dark:bg-ink-900 ${error ? 'border-[#ef4444]/60' : d ? 'border-accent/60' : 'border-transparent'} focus:border-accent focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_16%,transparent)]`}
          />
        ))}
      </div>
      {error && <p className="mt-3 px-1 text-[14px] text-[#ef4444]">{error}</p>}
      {verifying && (
        <p className="mt-4 flex items-center gap-2 px-1 text-[14px] muted">
          <IconLock width={15} height={15} /> {purpose === 'reset' ? 'Checking…' : 'Creating your encryption keys…'}
        </p>
      )}
      <div className="flex-1" />
      <div className="mt-10 text-center">
        <button className="btn-ghost !text-accent" disabled={wait > 0 || busy} onClick={onResend}>
          {busy ? 'Sending…' : wait > 0 ? `Resend code in 0:${String(wait).padStart(2, '0')}` : 'Resend code'}
        </button>
      </div>
      <button className="btn-primary mt-2 w-full !py-4 !text-[17px]" disabled={verifying || code.length !== 6} onClick={() => void verify(code)}>
        {verifying ? 'Verifying…' : purpose === 'reset' ? 'Continue' : 'Verify'}
      </button>
    </>
  );
}

export function ProfileSetup() {
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [country, setCountry] = useCountry();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Shell>
      <form
        className="flex flex-1 flex-col"
        onSubmit={async (e) => {
          e.preventDefault();
          setError('');
          const e164 = phone.trim() ? phoneE164(phone, country) : null;
          if (phone.trim() && !e164) return setError('That number doesn’t look right for the selected country.');
          setBusy(true);
          try {
            await actions.saveProfile(name.trim(), about.trim(), e164 ?? undefined);
          } catch (err) {
            setError(errorText(err));
            setBusy(false);
          }
        }}
      >
        <div className="mb-8 mt-4 flex animate-rise flex-col items-center text-center">
          <div className="rounded-full p-1">
            <ProfilePhoto name={name} size={104} />
          </div>
          <h1 className="mt-6 text-[30px] font-bold tracking-[-0.035em]">Your profile</h1>
          <p className="mt-2 text-[16px] muted">This is how people you message will see you.</p>
        </div>
        <div className="card animate-rise overflow-hidden !rounded-[20px] [animation-delay:60ms]">
          <input className="w-full border-b hairline bg-transparent px-4 py-4 text-[17px] outline-none placeholder:text-ink-400" placeholder="Your name" autoFocus maxLength={64} value={name} onChange={(e) => setName(e.target.value)} aria-label="Your name" />
          <input className="w-full bg-transparent px-4 py-4 text-[17px] outline-none placeholder:text-ink-400" placeholder="About (optional)" maxLength={140} value={about} onChange={(e) => setAbout(e.target.value)} aria-label="About" />
        </div>
        <div className="mt-5 animate-rise [animation-delay:100ms]">
          <div className="mb-1.5 px-1 text-[13px] font-medium text-ink-500">Mobile number (optional)</div>
          <PhoneField country={country} onCountry={setCountry} value={phone} onChange={setPhone} size="md" />
          <p className="mt-1.5 px-1 text-[12.5px] leading-snug text-ink-400">Lets friends who have your number find you on CONNECT. It’s never shown to others, and you can change or remove it in Settings.</p>
        </div>
        {error && <p className="mt-3 text-[14px] text-[#ef4444]">{error}</p>}
        <div className="flex-1" />
        <button className="btn-primary mt-8 w-full !py-4 !text-[17px]" disabled={busy || !name.trim()}>
          {busy ? 'Saving…' : 'Get started'}
        </button>
      </form>
    </Shell>
  );
}
