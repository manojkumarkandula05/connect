import type { ReactElement } from 'react';
/** Small line-art emblems for the games, in the app's accent colour so the hub stays quiet and consistent. */
export function GameArt({ id, size = 44 }: { id: string; size?: number }) {
  const s = { stroke: 'currentColor', strokeWidth: 2, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const f = { fill: 'currentColor' };
  const art: Record<string, ReactElement> = {
    hopquest: (
      <>
        <path {...s} d="M4 34h10l4-6h8l4 6h14" />
        <circle {...f} cx="22" cy="17" r="4" />
        <path {...s} d="M18 24h8M30 10l3-3 3 3" />
      </>
    ),
    bunker: (
      <>
        <path {...s} d="M6 6l10 10v12L6 38M38 6L28 16v12l10 10M16 16h12M16 28h12" />
        <rect {...f} x="20" y="19" width="4" height="6" rx="1" />
      </>
    ),
    stackfall: (
      <>
        <rect {...s} x="8" y="26" width="8" height="8" rx="1.5" />
        <rect {...s} x="16" y="26" width="8" height="8" rx="1.5" />
        <rect {...s} x="16" y="18" width="8" height="8" rx="1.5" />
        <rect {...f} x="26" y="6" width="8" height="8" rx="1.5" />
        <rect {...f} x="26" y="14" width="8" height="8" rx="1.5" opacity=".55" />
        <path {...s} d="M30 24v2" />
      </>
    ),
    rebound: (
      <>
        <circle {...f} cx="22" cy="14" r="6" />
        <path {...s} d="M6 36c6-10 26-10 32 0" />
        <path {...s} d="M14 26l-2 3M30 26l2 3" opacity=".6" />
      </>
    ),
    serpent: (
      <>
        <path {...s} strokeWidth={4} d="M8 32h12V20h12V10" />
        <circle {...f} cx="36" cy="32" r="3" />
      </>
    ),
    marbles: (
      <>
        <path {...s} d="M22 22m-4 0a4 4 0 1 1 8 0a9 9 0 0 1-17 0a13 13 0 0 1 26 0" />
        <circle {...f} cx="9" cy="22" r="3" />
        <circle {...f} cx="35" cy="22" r="3" opacity=".55" />
        <circle {...f} cx="22" cy="9" r="3" />
      </>
    ),
    skyline: (
      <>
        <rect {...s} x="14" y="28" width="16" height="8" rx="1" />
        <rect {...s} x="15" y="20" width="16" height="8" rx="1" />
        <rect {...f} x="13" y="8" width="16" height="7" rx="1" opacity=".6" />
        <path {...s} d="M21 4v4" />
      </>
    ),
    glowmaze: (
      <>
        <path {...s} d="M6 6h32v32H6zM14 6v10M6 24h10v8M22 14h8v10M30 32v6" />
        <rect {...f} x="20" y="28" width="6" height="6" rx="1.5" />
      </>
    ),
    sudoku: (
      <>
        <rect {...s} x="6" y="6" width="32" height="32" rx="4" />
        <path {...s} d="M16.7 6v32M27.3 6v32M6 16.7h32M6 27.3h32" strokeWidth={1.2} />
        <text x="11.3" y="14.6" fontSize="8" fontWeight="700" textAnchor="middle" fill="currentColor">5</text>
        <text x="22" y="25.3" fontSize="8" fontWeight="700" textAnchor="middle" fill="currentColor">3</text>
        <text x="32.7" y="36" fontSize="8" fontWeight="700" textAnchor="middle" fill="currentColor">9</text>
      </>
    ),
  };
  return (
    <svg viewBox="0 0 44 44" width={size} height={size} aria-hidden>
      {art[id]}
    </svg>
  );
}
