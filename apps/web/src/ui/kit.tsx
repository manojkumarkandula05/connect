import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconChevron, IconX } from './icons';
import { ensureAvatar, useApp } from '../lib/engine';
import { useOverlay } from '../lib/overlays';

/** Turns a flat tint into a top-lit two-stop gradient for glossy tiles. */
export function tintGradient(tint?: string) {
  const c = tint ?? 'var(--accent)';
  return `linear-gradient(180deg, color-mix(in oklab, ${c} 78%, white), ${c} 55%, color-mix(in oklab, ${c} 88%, black))`;
}

/** Soft pastel tint per name, so a person keeps the same colour everywhere. */
const TINTS = [
  ['#e7f6e4', '#2f7d32'],
  ['#e6f0fb', '#2563a8'],
  ['#fdeee4', '#b4561f'],
  ['#f3e9fb', '#7a3fb0'],
  ['#fde8ee', '#b4325a'],
  ['#e3f5f3', '#17786d'],
  ['#fbf3dc', '#8a6a10'],
  ['#ececef', '#45454f'],
];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function Avatar({ name, size = 44, ring, online, userId, zoom }: { name: string; size?: number; ring?: boolean; online?: boolean; /** Shows this person's profile photo when they have one. */ userId?: string; /** Tapping the photo opens it large, like WhatsApp. */ zoom?: boolean }) {
  const photo = useApp((st) => (userId ? st.avatarUrls[userId] : undefined));
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    if (userId) ensureAvatar(userId);
  }, [userId]);
  // First letter of up to two words; whole characters, so an emoji in a name is never cut in half.
  const words = name.split(/\s+/).filter(Boolean);
  const lettered = words.map((p) => Array.from(p).find((ch) => /[\p{L}\p{N}]/u.test(ch))).filter(Boolean) as string[];
  const initials = (lettered.length ? lettered : words.map((p) => Array.from(p)[0]!)).slice(0, 2).join('').toUpperCase();
  const [bg, fg] = TINTS[hash(name) % TINTS.length]!;
  const canZoom = zoom && !!photo;
  return (
    <div
      className={`relative shrink-0 ${canZoom ? 'cursor-zoom-in' : ''}`}
      style={{ width: size, height: size }}
      aria-hidden={!canZoom}
      {...(canZoom
        ? {
            role: 'button',
            'aria-label': `View ${name}'s photo`,
            onClick: (e: React.MouseEvent) => (e.stopPropagation(), setZoomed(true)),
            onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
          }
        : {})}
    >
      {zoomed && photo && <PhotoZoom src={photo} name={name} onClose={() => setZoomed(false)} />}
      {photo ? (
        <img src={photo} alt="" draggable={false} className={`h-full w-full animate-fade select-none rounded-full object-cover ${ring ? 'ring-2 ring-white dark:ring-ink-950' : ''}`} />
      ) : (
      <div
        className={`flex h-full w-full select-none items-center justify-center rounded-full font-semibold ${ring ? 'ring-2 ring-white dark:ring-ink-950' : ''}`}
        style={{ background: bg, color: fg, fontSize: size * 0.36, letterSpacing: '-0.01em' }}
      >
        {initials || '?'}
      </div>
      )}
      {online && <span className="absolute bottom-0 right-0 rounded-full border-2 border-white bg-accent dark:border-ink-950" style={{ width: Math.max(10, size * 0.26), height: Math.max(10, size * 0.26) }} />}
    </div>
  );
}

/** A profile photo shown large over a dimmed screen; tap anywhere (or press Escape) to close. */
export function PhotoZoom({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  useOverlay(onClose);
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex animate-fade flex-col items-center justify-center bg-black/75 p-6 backdrop-blur-md"
      onClick={(e) => (e.stopPropagation(), onClose())}
      onPointerDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={`${name}'s photo`}
    >
      <div className="w-full max-w-[min(88vw,440px)] animate-pop overflow-hidden rounded-[22px] bg-ink-900 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)]">
        <div className="truncate px-4 py-3 text-[16px] font-semibold text-white">{name}</div>
        <img src={src} alt={`${name}'s profile photo`} draggable={false} className="aspect-square w-full select-none object-cover" />
      </div>
      <div className="mt-4 text-[13px] text-white/60">Tap anywhere to close</div>
    </div>,
    document.body,
  );
}

/** Screen with a centred title, optional left/right actions, and a hairline once scrolled. */
export function Page({ title, actions, left, children, sub }: { title: string; actions?: ReactNode; left?: ReactNode; children: ReactNode; sub?: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  return (
    <div className="h-full overflow-y-auto" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 8)}>
      <div className={`sticky top-0 z-20 grid h-[64px] grid-cols-[1fr_auto_1fr] items-center bg-white/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl transition-colors duration-300 dark:bg-ink-950/95 ${scrolled ? 'border-b hairline' : 'border-b border-transparent'}`}>
        <div className="flex items-center gap-1">{left}</div>
        <h1 className="text-[20px] font-semibold tracking-[-0.02em]">{title}</h1>
        <div className="flex items-center justify-end gap-2">{actions}</div>
      </div>
      <div className="mx-auto w-full max-w-2xl px-4 pb-32 md:pb-10">
        {sub && <div className="mb-4 animate-rise px-1 text-center text-[14px] muted">{sub}</div>}
        <div className="animate-rise">{children}</div>
      </div>
    </div>
  );
}

/** A full-screen viewer above everything, wherever in the app it is opened from. Back and Escape close it. */
export function Viewer({ onClose, className, children, ...rest }: { onClose: () => void; className: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  useOverlay(onClose);
  // React passes events on to the message the viewer was opened from: without this, touching the photo would open its menu.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div role="dialog" aria-modal {...rest} className={`fixed inset-0 z-[75] ${className}`} onPointerDown={stop} onPointerMove={stop} onPointerUp={stop} onDoubleClick={stop}>
      {children}
    </div>,
    document.body,
  );
}

/** Bottom sheet on phones, floating card on larger screens. */
export function Sheet({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useOverlay(onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6" role="dialog" aria-modal aria-label={title}>
      <div className="absolute inset-0 animate-fade bg-black/25 backdrop-blur-[3px] dark:bg-black/60" onClick={onClose} />
      <div
        className={`relative flex max-h-[92vh] w-full animate-sheet flex-col rounded-t-[28px] bg-white pb-[max(env(safe-area-inset-bottom),12px)] shadow-[0_-12px_40px_-12px_rgba(0,0,0,0.18)] dark:bg-ink-900 md:animate-pop md:rounded-[28px] md:pb-3 ${wide ? 'md:max-w-lg' : 'md:max-w-md'}`}
      >
        <div className="mx-auto mt-2.5 h-[5px] w-11 rounded-full bg-ink-200 dark:bg-ink-700" />
        <div className="flex items-center justify-between px-5 pb-2 pt-3">
          <h2 className="text-[18px] font-semibold tracking-[-0.02em]">{title}</h2>
          <button type="button" className="icon-btn !h-8 !w-8 bg-ink-100 dark:bg-white/10" onClick={onClose} aria-label="Close">
            <IconX width={15} height={15} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-3 pt-1">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`group relative h-[31px] w-[51px] shrink-0 rounded-full transition-all duration-300 disabled:opacity-40 ${checked ? 'bg-accent' : 'bg-ink-200 dark:bg-ink-700'}`}
    >
      <span className={`absolute left-[2px] top-[2px] h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.18)] transition-all duration-500 ease-[var(--ease-spring)] group-active:w-[33px] ${checked ? 'translate-x-5 group-active:translate-x-[14px]' : ''}`} />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  const idx = Math.max(0, options.findIndex(([v]) => v === value));
  return (
    <div role="tablist" aria-label={label} className="relative flex rounded-full bg-ink-100 p-[3px] dark:bg-white/[0.07]">
      <span
        aria-hidden
        className="absolute bottom-[3px] top-[3px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.1)] transition-all duration-500 ease-[var(--ease-spring)] dark:bg-white/[0.16]"
        style={{ left: `calc(3px + ${idx} * (100% - 6px) / ${options.length})`, width: `calc((100% - 6px) / ${options.length})` }}
      />
      {options.map(([v, text]) => (
        <button
          type="button"
          key={v}
          role="tab"
          aria-selected={value === v}
          onClick={() => onChange(v)}
          className={`relative flex-1 rounded-full px-3 py-[7px] text-[13px] font-medium transition-colors duration-300 ${value === v ? 'text-ink-950 dark:text-white' : 'text-ink-500 hover:text-ink-800 dark:text-ink-400 dark:hover:text-ink-200'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Inset grouped list (iOS Settings / One UI cards). */
export function Group({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-7">
      {title && <div className="mb-2 px-2 text-[13px] font-medium text-ink-500 dark:text-ink-400">{title}</div>}
      <div className="card divide-y divide-ink-100 overflow-hidden dark:divide-white/[0.06]">{children}</div>
      {footer && <div className="mt-2 px-4 text-[13px] leading-snug muted">{footer}</div>}
    </section>
  );
}

export function Row({ icon, tint, title, detail, children, onClick, danger, value, chevron }: { icon?: ReactNode; tint?: string; title: ReactNode; detail?: ReactNode; children?: ReactNode; onClick?: () => void; danger?: boolean; value?: ReactNode; chevron?: boolean }) {
  const inner = (
    <>
      {icon && (
        <span className={`flex shrink-0 items-center justify-center ${tint === 'transparent' ? '' : `h-9 w-9 rounded-full ${danger ? 'bg-red-50 text-[#ef4444] dark:bg-red-500/10' : 'bg-ink-50 text-ink-700 dark:bg-white/[0.06] dark:text-ink-200'}`}`}>
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[15.5px] tracking-[-0.01em] ${danger ? 'text-[#ef4444]' : ''}`}>{title}</span>
        {detail && <span className="mt-0.5 block text-[13px] leading-snug muted">{detail}</span>}
      </span>
      {value !== undefined && <span className="max-w-[45%] shrink-0 truncate text-[15px] muted">{value}</span>}
      {children}
      {chevron && <IconChevron width={16} height={16} className="-mr-1 shrink-0 text-ink-300 transition-transform duration-300 group-hover/row:translate-x-0.5 dark:text-ink-600" />}
    </>
  );
  const cls = 'flex min-h-[54px] w-full items-center gap-3.5 px-4 py-2.5 text-left';
  return onClick ? (
    <button type="button" className={`group/row ${cls} transition duration-200 active:scale-[0.985] active:bg-black/[0.04] dark:active:bg-white/[0.06] md:hover:bg-ink-50 md:dark:hover:bg-white/[0.03]`} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-xs animate-rise flex-col items-center px-6 py-16 text-center">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-accent/12 text-accent">{icon}</div>
      <div className="text-[17px] font-semibold">{title}</div>
      {children && <div className="mt-1.5 text-[14px] leading-relaxed muted">{children}</div>}
    </div>
  );
}
