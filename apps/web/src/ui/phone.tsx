import { useMemo, useState } from 'react';
import { AsYouType, getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/min';
import { toE164 } from '@connect/protocol';
import { Sheet } from './kit';
import { IconCheck, IconChevron, IconSearch } from './icons';

/** India by default; a different choice is remembered on this device. */
export const DEFAULT_COUNTRY: CountryCode = 'IN';
const KEY = 'connect.country';
const SUGGESTED: CountryCode[] = ['IN', 'US', 'GB', 'AE', 'SG', 'CA', 'AU'];

export function savedCountry(): CountryCode {
  const c = localStorage.getItem(KEY) as CountryCode | null;
  return c && getCountries().includes(c) ? c : DEFAULT_COUNTRY;
}

export function useCountry() {
  const [country, set] = useState<CountryCode>(savedCountry);
  return [
    country,
    (c: CountryCode) => {
      localStorage.setItem(KEY, c);
      set(c);
    },
  ] as const;
}

/** Windows has no flag emoji, so it gets a neat code badge instead of two stray letters. */
const flagEmoji = !/Windows/.test(navigator.userAgent);

export function Flag({ cc, size = 22 }: { cc: string; size?: number }) {
  if (flagEmoji)
    return (
      <span className="leading-none" style={{ fontSize: size }} aria-hidden>
        {String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0)))}
      </span>
    );
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-[6px] border border-ink-200 bg-ink-50 font-bold tracking-wide text-ink-700 dark:border-white/10 dark:bg-white/[0.06] dark:text-ink-100 dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
      style={{ width: size * 1.35, height: size, fontSize: size * 0.42 }}
    >
      {cc}
    </span>
  );
}

function useCountries() {
  return useMemo(() => {
    const names = new Intl.DisplayNames([navigator.language, 'en'], { type: 'region' });
    return getCountries()
      .map((c) => ({ code: c, name: names.of(c) ?? c, dial: getCountryCallingCode(c) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, []);
}

export function CountrySheet({ value, onPick, onClose }: { value: CountryCode; onPick: (c: CountryCode) => void; onClose: () => void }) {
  const all = useCountries();
  const [q, setQ] = useState('');
  const s = q.trim().toLowerCase().replace(/^\+/, '');
  const match = (c: (typeof all)[number]) => !s || c.name.toLowerCase().includes(s) || c.dial.startsWith(s) || c.code.toLowerCase() === s;
  const list = all.filter(match);
  const suggested = s ? [] : SUGGESTED.map((c) => all.find((x) => x.code === c)!).filter(Boolean);
  const item = (c: (typeof all)[number], i: number) => (
    <li key={c.code} className="animate-rise" style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}>
      <button
        type="button"
        onClick={() => (onPick(c.code), onClose())}
        className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition active:scale-[0.98] ${c.code === value ? 'bg-accent/10' : 'hover:bg-ink-50 dark:hover:bg-white/[0.05]'}`}
      >
        <Flag cc={c.code} />
        <span className="flex-1 truncate text-[15px]">{c.name}</span>
        <span className="text-[14px] tabular-nums muted">+{c.dial}</span>
        {c.code === value && <IconCheck width={17} height={17} className="text-accent" />}
      </button>
    </li>
  );
  return (
    <Sheet title="Country" onClose={onClose}>
      <label className="relative mb-3 block">
        <IconSearch width={17} height={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400" />
        <input className="input !rounded-[14px] !py-2.5 !pl-10" autoFocus placeholder="Search country or code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search countries" />
      </label>
      <div className="-mx-2 max-h-[56vh] overflow-y-auto">
        {suggested.length > 0 && (
          <>
            <div className="label mb-1 mt-1 px-3">Suggested</div>
            <ul className="mb-3">{suggested.map(item)}</ul>
            <div className="label mb-1 px-3">All countries</div>
          </>
        )}
        <ul>{list.map(item)}</ul>
        {list.length === 0 && <p className="py-10 text-center text-[15px] muted">No country matches “{q}”</p>}
      </div>
    </Sheet>
  );
}

/**
 * Country chip + national number. Typing or pasting a full "+…" number switches the
 * country automatically, so nobody has to type a country code.
 */
export function PhoneField({
  country,
  onCountry,
  value,
  onChange,
  autoFocus,
  size = 'lg',
  onEnter,
}: {
  country: CountryCode;
  onCountry: (c: CountryCode) => void;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  size?: 'lg' | 'md';
  onEnter?: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const big = size === 'lg';
  return (
    <>
      <div className={`flex items-center gap-2 rounded-full border border-ink-200 bg-white p-1.5 transition focus-within:border-accent focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_12%,transparent)] dark:border-white/10 dark:bg-white/[0.04]`}>
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-ink-50 px-3 py-2 transition hover:bg-ink-100 active:scale-95 dark:bg-white/[0.06]"
          aria-label={`Country: +${getCountryCallingCode(country)}. Change`}
        >
          <Flag cc={country} size={big ? 20 : 18} />
          <span className={`font-semibold tabular-nums ${big ? 'text-[17px]' : 'text-[15px]'}`}>+{getCountryCallingCode(country)}</span>
          <IconChevron width={14} height={14} className="rotate-90 text-ink-400" />
        </button>
        <input
          className={`min-w-0 flex-1 bg-transparent px-1 font-medium tracking-[0.01em] outline-none placeholder:font-normal placeholder:text-ink-400 ${big ? 'py-2 text-[19px]' : 'py-1.5 text-[16px]'}`}
          inputMode="tel"
          autoComplete="tel-national"
          autoFocus={autoFocus}
          placeholder="Mobile number"
          aria-label="Mobile number"
          value={value}
          onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw.trim().startsWith('+')) {
              const p = parsePhoneNumberFromString(raw);
              if (p?.country) {
                onCountry(p.country);
                return onChange(new AsYouType(p.country).input(p.nationalNumber));
              }
              return onChange(raw);
            }
            onChange(new AsYouType(country).input(raw));
          }}
        />
      </div>
      {picking && <CountrySheet value={country} onPick={onCountry} onClose={() => setPicking(false)} />}
    </>
  );
}

/** E.164 for a national number in the chosen country (or a pasted +number). */
export function phoneE164(value: string, country: CountryCode) {
  return toE164(value, country);
}

/** Splits a stored +E.164 number into its country and the national digits the field shows. */
export function splitPhone(e164: string | undefined | null): { country: CountryCode; national: string } | null {
  if (!e164) return null;
  const p = parsePhoneNumberFromString(e164);
  if (!p?.country) return null;
  return { country: p.country, national: new AsYouType(p.country).input(p.nationalNumber) };
}
