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
    ridgeline: (
      <>
        <path {...s} d="M4 34l10-12 7 7 9-13 10 18" />
        <circle {...s} cx="30" cy="12" r="6" />
        <path {...s} d="M30 3v4M30 17v4M21 12h4M35 12h4" />
      </>
    ),
    penfight: (
      <>
        <path {...s} strokeWidth={3.2} d="M7 30L25 12" />
        <path {...s} d="M25 12l3-3 2 2-3 3" />
        <path {...s} strokeWidth={3.2} d="M37 30L21 22" opacity=".55" />
        <path {...s} d="M4 36h36" />
        <path {...s} d="M30 8l2-4M34 11l4-2" opacity=".7" />
      </>
    ),
    flapjump: (
      <>
        <path {...s} d="M8 38V27M8 17V6M36 38V31M36 21V6" />
        <path {...f} d="M16 22c3-5 9-5 12 0-3 4-9 4-12 0z" />
        <path {...s} d="M20 21l-3-4M25 22l2-5" />
      </>
    ),
    hoops: (
      <>
        <path {...s} d="M10 10h24M14 10l3 10h10l3-10" />
        <path {...s} d="M17 20l2 4M27 20l-2 4" opacity=".6" />
        <circle {...f} cx="22" cy="34" r="6" />
      </>
    ),
    cuppong: (
      <>
        <path {...s} d="M8 18h8l-1.5 10h-5zM18 18h8l-1.5 10h-5zM28 18h8l-1.5 10h-5zM13 8h8l-1.5 9M23 8h8l-1.5 9" />
        <circle {...f} cx="22" cy="37" r="3" />
      </>
    ),
    tictactoe: (
      <>
        <path {...s} d="M17 6v32M27 6v32M6 17h32M6 27h32" strokeWidth={1.4} opacity=".6" />
        <path {...s} d="M8 8l6 6M14 8l-6 6" />
        <circle {...s} cx="22" cy="22" r="3.2" />
        <path {...s} d="M30 30l6 6M36 30l-6 6" />
      </>
    ),
    fourrow: (
      <>
        <rect {...s} x="5" y="10" width="34" height="28" rx="4" />
        <circle {...f} cx="13" cy="31" r="3" />
        <circle {...f} cx="22" cy="31" r="3" opacity=".5" />
        <circle {...f} cx="31" cy="31" r="3" />
        <circle {...f} cx="22" cy="22" r="3" />
        <circle {...f} cx="22" cy="5" r="3" opacity=".7" />
      </>
    ),
    dots: (
      <>
        {[8, 22, 36].map((x) => [8, 22, 36].map((y) => <circle key={`${x}${y}`} {...f} cx={x} cy={y} r="2.2" />))}
        <path {...s} d="M8 8h14v14H8z" />
        <path {...s} d="M22 22h14" opacity=".6" />
        <rect {...f} x="11" y="11" width="8" height="8" rx="2" opacity=".45" />
      </>
    ),
    snakes: (
      <>
        <path {...s} d="M10 36L30 8M16 38L36 10M14 30l6 3M18 24l6 3M22 18l6 3M26 12l6 3" />
        <path {...s} strokeWidth={3.5} d="M34 34c-6 0-4-8-10-8s-4 8-12 6" />
        <circle {...f} cx="35" cy="34" r="2.5" />
      </>
    ),
    carrom: (
      <>
        <rect {...s} x="6" y="6" width="32" height="32" rx="3" />
        <circle {...f} cx="10" cy="10" r="2.5" />
        <circle {...f} cx="34" cy="10" r="2.5" />
        <circle {...f} cx="10" cy="34" r="2.5" />
        <circle {...f} cx="34" cy="34" r="2.5" />
        <circle {...s} cx="22" cy="20" r="3" />
        <circle {...f} cx="22" cy="30" r="3.5" opacity=".6" />
      </>
    ),
    cards: (
      <>
        <rect {...s} x="8" y="10" width="16" height="24" rx="3" transform="rotate(-12 16 22)" />
        <rect {...s} x="20" y="9" width="16" height="24" rx="3" transform="rotate(10 28 21)" />
        <path {...f} d="M26 17l3 4-3 4-3-4z" />
      </>
    ),
    wordchain: (
      <>
        <rect {...s} x="4" y="16" width="12" height="12" rx="2.5" />
        <rect {...f} x="16" y="16" width="12" height="12" rx="2.5" opacity=".55" />
        <rect {...s} x="28" y="16" width="12" height="12" rx="2.5" />
        <path {...s} d="M10 12c0-4 24-4 24 0" />
      </>
    ),
    sketch: (
      <>
        <rect {...s} x="5" y="7" width="26" height="26" rx="3" />
        <path {...s} d="M10 26c4-8 8 2 12-6s5 0 5 0" />
        <path {...s} d="M30 36l9-9-3-3-9 9-1 4z" />
      </>
    ),
    tugwar: (
      <>
        <path {...s} d="M4 24c8 2 28 2 36 0" />
        <circle {...f} cx="9" cy="14" r="3" />
        <path {...s} d="M9 17l-3 8 3 8M9 22l4 3" />
        <circle {...f} cx="35" cy="14" r="3" opacity=".6" />
        <path {...s} d="M35 17l3 8-3 8M35 22l-4 3" />
        <path {...f} d="M22 24l-3 6h6z" />
      </>
    ),
    bumpers: (
      <>
        <ellipse {...s} cx="22" cy="28" rx="18" ry="9" />
        <circle {...f} cx="16" cy="22" r="5" />
        <circle {...s} cx="29" cy="21" r="5" />
        <path {...s} d="M8 12l4 3M36 10l-3 4" />
      </>
    ),
    ludo: (
      <>
        <rect {...s} x="6" y="6" width="32" height="32" rx="5" />
        <path {...s} d="M18 6v32M26 6v32M6 18h32M6 26h32" strokeWidth={1.2} opacity=".55" />
        <circle {...f} cx="12" cy="12" r="3" />
        <circle {...f} cx="32" cy="32" r="3" opacity=".6" />
        <path {...f} d="M18 18h8l-4 4z" />
      </>
    ),
    bingo: (
      <>
        <rect {...s} x="6" y="6" width="32" height="32" rx="5" />
        <circle {...s} cx="15" cy="15" r="4" />
        <circle {...s} cx="29" cy="29" r="4" />
        <circle {...f} cx="22" cy="22" r="4" />
        <path {...s} d="M10 34L34 10" opacity=".5" />
      </>
    ),
    memory: (
      <>
        <rect {...s} x="6" y="9" width="14" height="20" rx="3" transform="rotate(-8 13 19)" />
        <rect {...f} x="23" y="15" width="14" height="20" rx="3" transform="rotate(8 30 25)" opacity=".85" />
        <path {...s} d="M11 17l4 4M15 17l-4 4" />
      </>
    ),
    npat: (
      <>
        <rect {...s} x="8" y="5" width="28" height="34" rx="4" />
        <path {...s} d="M14 14h16M14 21h12M14 28h14" opacity=".6" />
        <text x="30" y="35" fontSize="11" fontWeight="800" textAnchor="middle" fill="currentColor">A</text>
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
