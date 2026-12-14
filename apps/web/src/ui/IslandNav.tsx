import type { ComponentType, SVGProps } from 'react';

export interface IslandItem<T extends string> {
  id: T;
  label: string;
  Icon: ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number }>;
  /** Red instead of the accent colour (SOS). */
  danger?: boolean;
}

const PAD = 18; // bar padding, so the bump never runs past the rounded ends
const BAR_H = 64;
const DOT = 54; // the floating circle
const BUMP_W = 108;
const BUMP_H = 24;

/**
 * Floating "island" tab bar. The bar swells into a smooth bump under the active tab and the
 * active icon rides in a raised circle that springs across when another tab is chosen; the
 * other tabs show their icon and label. Labels stay visible so every tab is clear.
 */
export function IslandNav<T extends string>({ items, active, onSelect }: { items: IslandItem<T>[]; active: T; onSelect: (id: T) => void }) {
  const SLOT = items.length > 4 ? 60 : 72; // width of one tab (narrower when there are five)
  const index = Math.max(0, items.findIndex((i) => i.id === active));
  const current = items[index]!;
  const centre = PAD + SLOT / 2 + index * SLOT;
  const width = SLOT * items.length;
  const move = 'transition-transform duration-[620ms] ease-[cubic-bezier(0.34,1.36,0.4,1)] motion-reduce:transition-none';

  return (
    <div className="relative" style={{ width: width + PAD * 2, height: BAR_H }}>
      {/* One shape (bar + bump) so the shadow follows the curve */}
      <div className="absolute inset-0 text-ink-950 drop-shadow-[0_14px_22px_rgba(10,12,10,0.28)] dark:text-ink-800">
        <div className="absolute inset-0 rounded-[28px] bg-current" />
        <svg
          width={BUMP_W}
          height={BUMP_H + 2}
          viewBox={`0 0 ${BUMP_W} ${BUMP_H + 2}`}
          className={`absolute left-0 ${move}`}
          style={{ top: -BUMP_H, transform: `translateX(${centre - BUMP_W / 2}px)` }}
          aria-hidden
        >
          <path
            d={`M0 ${BUMP_H + 2} C ${BUMP_W * 0.26} ${BUMP_H + 2}, ${BUMP_W * 0.27} 1, ${BUMP_W / 2} 1 C ${BUMP_W * 0.73} 1, ${BUMP_W * 0.74} ${BUMP_H + 2}, ${BUMP_W} ${BUMP_H + 2} Z`}
            fill="currentColor"
          />
        </svg>
      </div>

      {/* Raised circle carrying the active icon */}
      <div
        className={`pointer-events-none absolute left-0 ${move}`}
        style={{ top: -BUMP_H - 6, transform: `translateX(${centre - DOT / 2}px)` }}
        aria-hidden
      >
        <div
          key={current.id}
          className={`grid animate-island place-items-center rounded-full ring-[5px] ring-white dark:ring-ink-950 ${current.danger ? 'bg-[#ef4444] text-white' : 'bg-accent text-ink-950'}`}
          style={{ width: DOT, height: DOT }}
        >
          <current.Icon width={23} height={23} strokeWidth={2} />
        </div>
      </div>

      <div className="relative flex h-full" style={{ paddingInline: PAD }} role="tablist" aria-label="Main">
        {items.map((it) => {
          const on = it.id === active;
          return (
            <button
              key={it.id}
              role="tab"
              aria-selected={on}
              aria-label={it.label}
              onClick={() => onSelect(it.id)}
              className="group relative flex h-full flex-col items-center justify-center gap-1 outline-none"
              style={{ width: SLOT }}
            >
              <it.Icon
                width={21}
                height={21}
                strokeWidth={1.7}
                className={`transition-all duration-300 ${on ? 'translate-y-3 scale-50 opacity-0' : `opacity-100 group-active:scale-90 ${it.danger ? 'text-[#ff6b6b]' : 'text-white/60'}`}`}
              />
              <span
                className={`text-[11px] leading-none transition-all duration-500 ease-[var(--ease-spring)] ${
                  on ? `-translate-y-[5px] font-bold ${it.danger ? 'text-[#ff8a8a]' : 'text-white'}` : `font-medium ${it.danger ? 'text-[#ff6b6b]' : 'text-white/60'}`
                }`}
              >
                {it.label}
              </span>
              <span className="absolute inset-1 rounded-[20px] ring-accent/70 group-focus-visible:ring-2" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
