import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult, who } from './TableKit';
import { Dice3D } from './Dice3D';
import { sfx } from './audio';
import { useSkin } from './skins';

/**
 * Snakes & Ladders for 2–4. The only move is a roll ('r'); the number comes from the shared seed, so every
 * device agrees and nobody can fake one. Exact roll needed for 100; a six rolls again.
 */
const JUMPS: Record<number, number> = {
  // ladders
  2: 38, 8: 31, 21: 42, 28: 84, 51: 67, 71: 91, 80: 99,
  // snakes
  97: 78, 93: 68, 87: 57, 64: 43, 56: 34, 48: 26, 36: 6,
};
const LADDERS = Object.entries(JUMPS).filter(([a, b]) => +b > +a).map(([a, b]) => [+a, +b] as const);
const SNAKES = Object.entries(JUMPS).filter(([a, b]) => +b < +a).map(([a, b]) => [+a, +b] as const);

/** Square n (1–100) to board units (0–10), centre of the square; 0 = start, just off the board. */
function xy(n: number): [number, number] {
  if (n <= 0) return [-0.6, 9.5];
  const row = Math.floor((n - 1) / 10);
  const col = row % 2 === 0 ? (n - 1) % 10 : 9 - ((n - 1) % 10);
  return [col + 0.5, 9.5 - row];
}

const die = (seed: number, k: number) => rng((seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0).int(1, 6);

function replay(seed: number, logs: string[][], left: boolean[]) {
  const n = logs.length;
  const pos = logs.map(() => 0);
  const used = logs.map(() => 0);
  let turn = left[0] ? 1 % n : 0;
  let k = 0;
  let last: { seat: number; roll: number; from: number; land: number; to: number } | null = null;
  let winner = -1;
  const nextSeat = (t: number) => {
    for (let i = 1; i <= n; i++) if (!left[(t + i) % n]) return (t + i) % n;
    return t;
  };
  for (let g = 0; g < 5000 && winner < 0; g++) {
    if (logs[turn]?.[used[turn]!] === undefined) break;
    used[turn]!++;
    const roll = die(seed, k++);
    const from = pos[turn]!;
    const land = from + roll > 100 ? from : from + roll;
    const to = JUMPS[land] ?? land;
    pos[turn] = to;
    last = { seat: turn, roll, from, land, to };
    if (to === 100) winner = turn;
    else if (roll !== 6 || land === from) turn = nextSeat(turn);
  }
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  const done = winner >= 0 || (n > 1 && active.length <= 1);
  const winners = winner >= 0 ? [winner] : done ? active : [];
  return { pos, turn, k, last, done, winners };
}

const BOARDS: Record<string, { a: string; b: string; ink: string; frame: string; bg: string }> = {
  jungle: { a: '#d9f2c7', b: '#a8de8a', ink: '#2c5a1f', frame: '#6b4a2b', bg: 'linear-gradient(160deg,#18361f,#0d1f12)' },
  candy: { a: '#ffe3f1', b: '#c9f1ff', ink: '#a1306b', frame: '#ff7eb6', bg: 'linear-gradient(160deg,#ffd6ea,#d6f3ff)' },
  temple: { a: '#f6e3bf', b: '#e3be86', ink: '#6b3c14', frame: '#8a5a2b', bg: 'linear-gradient(160deg,#3a2414,#1d120a)' },
  space: { a: '#1b1a3a', b: '#2a2660', ink: '#c9c2ff', frame: '#9b7bff', bg: 'radial-gradient(circle at 30% 20%,#2a1f5c,#05050f)' },
};

export default function Snakes({ net }: BoardProps) {
  const logs = net.logs as string[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const B = BOARDS[useSkin('snakes', 'board')] ?? BOARDS.jungle!;

  // Shown positions: the mover walks square by square, then rides the ladder or slides down the snake.
  const [shown, setShown] = useState<number[]>(() => [...st.pos]);
  const [busy, setBusy] = useState(false);
  const [ride, setRide] = useState<{ seat: number; kind: 'ladder' | 'snake' } | null>(null);
  const seenK = useRef(st.k);
  useEffect(() => {
    if (st.k === seenK.current) {
      setShown([...st.pos]);
      return;
    }
    seenK.current = st.k;
    const L = st.last!;
    setBusy(true);
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, f: () => void) => timers.push(setTimeout(f, ms));
    const START = 1000; // the die lands first
    const steps = L.land - L.from;
    for (let i = 1; i <= steps; i++)
      at(START + i * 170, () => {
        setShown((s) => s.map((v, j) => (j === L.seat ? L.from + i : v)));
        sfx('step', 0.7);
      });
    let t = START + steps * 170 + 200;
    if (L.land === L.from && L.roll) at(START + 100, () => sfx('error', 0.6));
    if (L.to !== L.land) {
      const up = L.to > L.land;
      at(t, () => {
        setRide({ seat: L.seat, kind: up ? 'ladder' : 'snake' });
        sfx(up ? 'power' : 'zap');
        setShown((s) => s.map((v, j) => (j === L.seat ? L.to : v)));
      });
      t += 900;
      at(t, () => setRide(null));
    }
    at(t + 150, () => {
      setShown([...st.pos]);
      setBusy(false);
      if (L.roll === 6 && L.land !== L.from && !st.done) sfx('turn');
    });
    return () => timers.forEach(clearTimeout);
  }, [st.k]); // eslint-disable-line react-hooks/exhaustive-deps

  const myTurn = !st.done && !busy && st.turn === net.me;
  useBot(net, st.turn, st.done || busy, () => 'r', 700, busy);
  useResult(net, 'snakes', st.done && !busy, st.winners, resultText(net, st.winners));

  const lastRoll = st.last?.roll ?? null;
  return (
    <div className="absolute inset-0 flex flex-col items-center" style={{ background: B.bg }}>
      <Players net={net} turn={st.done ? undefined : st.turn} scores={shown.map((p) => (p ? `#${p}` : '–'))} />
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {busy && st.last ? (
          <div className="animate-pop rounded-full bg-black/40 px-4 py-1.5 text-[13.5px] font-semibold text-white backdrop-blur">
            {who(net, st.last.seat)} rolled {st.last.roll}
            {ride ? (ride.kind === 'ladder' ? ' · up the ladder! 🪜' : ' · snake! 🐍') : ''}
          </div>
        ) : undefined}
      </TurnLine>
      <div className="flex min-h-0 w-full flex-1 items-center justify-center px-3">
        <div className="relative aspect-square h-auto max-h-full w-full max-w-[460px] rounded-[18px] p-[6px] shadow-[0_20px_50px_-18px_rgba(0,0,0,0.6)]" style={{ background: B.frame }}>
          <svg viewBox="-0.05 -0.05 10.1 10.1" className="h-full w-full rounded-[13px]">
            <defs>
              <linearGradient id="sl-rail" x1="0" x2="1">
                <stop offset="0" stopColor="#c58b4e" />
                <stop offset="0.5" stopColor="#f0c088" />
                <stop offset="1" stopColor="#9a6634" />
              </linearGradient>
              <pattern id="sl-scales" width="0.3" height="0.3" patternUnits="userSpaceOnUse">
                <circle cx="0.15" cy="0.15" r="0.09" fill="rgba(0,0,0,0.18)" />
              </pattern>
            </defs>
            {Array.from({ length: 100 }, (_, i) => {
              const n = i + 1;
              const [x, y] = xy(n);
              const row = Math.floor(i / 10);
              return (
                <g key={n}>
                  <rect x={x - 0.5} y={y - 0.5} width={1} height={1} fill={(row + (i % 10)) % 2 ? B.a : B.b} />
                  <text x={x - 0.42} y={y - 0.3} fontSize={0.2} fontWeight={700} fill={B.ink} opacity={0.45}>
                    {n}
                  </text>
                </g>
              );
            })}
            <text x={xy(100)[0]} y={xy(100)[1] + 0.15} fontSize={0.5} textAnchor="middle">🏆</text>
            {LADDERS.map(([a, b]) => {
              const [x1, y1] = xy(a);
              const [x2, y2] = xy(b);
              const len = Math.hypot(x2 - x1, y2 - y1);
              const nx = ((y2 - y1) / len) * 0.2;
              const ny = (-(x2 - x1) / len) * 0.2;
              const rungs = Math.floor(len / 0.42);
              return (
                <g key={`l${a}`} style={{ filter: 'drop-shadow(0.05px 0.08px 0.04px rgba(0,0,0,0.45))' }}>
                  {Array.from({ length: rungs }, (_, r) => {
                    const f = (r + 0.5) / rungs;
                    const cx = x1 + (x2 - x1) * f;
                    const cy = y1 + (y2 - y1) * f;
                    return <line key={r} x1={cx - nx} y1={cy - ny} x2={cx + nx} y2={cy + ny} stroke="#d9a66a" strokeWidth={0.07} strokeLinecap="round" />;
                  })}
                  <line x1={x1 - nx} y1={y1 - ny} x2={x2 - nx} y2={y2 - ny} stroke="url(#sl-rail)" strokeWidth={0.09} strokeLinecap="round" />
                  <line x1={x1 + nx} y1={y1 + ny} x2={x2 + nx} y2={y2 + ny} stroke="url(#sl-rail)" strokeWidth={0.09} strokeLinecap="round" />
                </g>
              );
            })}
            {SNAKES.map(([a, b], i) => {
              const [x1, y1] = xy(a);
              const [x2, y2] = xy(b);
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;
              const dx = x2 - x1;
              const dy = y2 - y1;
              const len = Math.hypot(dx, dy);
              const w = Math.min(1.4, len * 0.28);
              const px = (-dy / len) * w;
              const py = (dx / len) * w;
              const d = `M${x1} ${y1} C ${x1 + dx * 0.25 + px} ${y1 + dy * 0.25 + py}, ${mx - px * 1.2} ${my - py * 1.2}, ${mx} ${my} S ${x2 - dx * 0.2 + px} ${y2 - dy * 0.2 + py}, ${x2} ${y2}`;
              const hue = ['#2fbf71', '#e5484d', '#8b5cf6', '#f59e0b', '#0ea5e9', '#ec4899', '#14b8a6', '#84cc16'][i % 8]!;
              const ang = Math.atan2(y1 - (y1 + dy * 0.25 + py), x1 - (x1 + dx * 0.25 + px));
              return (
                <g key={`s${a}`} style={{ filter: 'drop-shadow(0.05px 0.1px 0.05px rgba(0,0,0,0.5))' }}>
                  <path d={d} fill="none" stroke={hue} strokeWidth={0.26} strokeLinecap="round" />
                  <path d={d} fill="none" stroke="url(#sl-scales)" strokeWidth={0.26} strokeLinecap="round" />
                  <path d={d} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth={0.06} strokeDasharray="0.12 0.22" strokeLinecap="round" />
                  <g transform={`translate(${x1} ${y1}) rotate(${(ang * 180) / Math.PI})`}>
                    <ellipse cx={0.08} cy={0} rx={0.27} ry={0.21} fill={hue} />
                    <circle cx={0.15} cy={-0.09} r={0.06} fill="#fff" />
                    <circle cx={0.15} cy={0.09} r={0.06} fill="#fff" />
                    <circle cx={0.17} cy={-0.09} r={0.03} fill="#111" />
                    <circle cx={0.17} cy={0.09} r={0.03} fill="#111" />
                    <path d="M0.33 0 l0.16 0 l0.06 -0.05 M0.49 0 l0.06 0.05" stroke="#e5484d" strokeWidth={0.03} fill="none" strokeLinecap="round">
                      <animate attributeName="opacity" values="1;0;1" dur={`${1.2 + (i % 3) * 0.3}s`} repeatCount="indefinite" />
                    </path>
                  </g>
                </g>
              );
            })}
          </svg>
          {/* tokens */}
          {net.seats.map((s, i) => {
            const [x, y] = xy(shown[i] ?? 0);
            const same = net.seats.map((_, j) => j).filter((j) => (shown[j] ?? 0) === (shown[i] ?? 0));
            const k = same.indexOf(i);
            const off = same.length > 1 ? [(k % 3) * 0.3 - (same.length > 2 ? 0.3 : 0.15), Math.floor(k / 3) * 0.34 - (same.length > 3 ? 0.17 : 0)] : [0, 0];
            const active = st.turn === i && !st.done;
            const riding = ride?.seat === i;
            const col = SEAT_COLORS[i]!;
            return (
              <div
                key={s.id}
                className={`pointer-events-none absolute ${active ? 'z-20' : 'z-10'}`}
                style={{
                  left: `calc(6px + ${((x + off[0]!) / 10) * 100}% - ${((x + off[0]!) / 10) * 12}px)`,
                  top: `calc(6px + ${((y + off[1]!) / 10) * 100}% - ${((y + off[1]!) / 10) * 12}px)`,
                  transition: riding ? 'left 850ms cubic-bezier(.5,0,.3,1), top 850ms cubic-bezier(.5,0,.3,1)' : 'left 160ms ease-out, top 160ms ease-out',
                  opacity: s.left ? 0.35 : 1,
                }}
              >
                {/* the player's name floats above their token and travels with it */}
                <div
                  className="absolute left-0 top-0 -translate-x-1/2 whitespace-nowrap rounded-full px-1.5 py-[1px] font-bold text-white shadow-[0_2px_6px_rgba(0,0,0,0.35)] transition-transform duration-300"
                  style={{ background: col, fontSize: active ? 10 : 8.5, transform: `translate(-50%, calc(-100% - clamp(13px, 3.6vw, 20px) - ${same.length > 1 ? Math.floor(k / 3) * 2 : 0}px)) scale(${active ? 1.08 : 1})`, opacity: active || same.length < 3 ? 1 : 0.8 }}
                >
                  {who(net, i).slice(0, 9)}
                </div>
                <div
                  className="-translate-x-1/2 -translate-y-[70%] rounded-full"
                  style={{
                    width: 'clamp(16px, 4.6vw, 26px)',
                    height: 'clamp(16px, 4.6vw, 26px)',
                    background: `radial-gradient(circle at 35% 30%, #fff 0 8%, ${col} 30%, color-mix(in oklab, ${col} 60%, black) 100%)`,
                    boxShadow: `0 4px 8px rgba(0,0,0,0.45), 0 0 0 2px rgba(255,255,255,0.9)${st.turn === i && !st.done ? `, 0 0 14px 3px ${col}` : ''}`,
                    animation: riding ? 'pop 500ms var(--ease-spring)' : st.turn === i && !busy && !st.done ? 'float 1.2s ease-in-out infinite' : undefined,
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
      <div className="my-2 flex items-center gap-3 rounded-[22px] bg-black/25 py-2 pl-2 pr-4 backdrop-blur-md">
        <Dice3D value={lastRoll} k={st.k} size={52} onClick={() => myTurn && net.play('r')} disabled={!myTurn} glow={myTurn ? SEAT_COLORS[net.me] : undefined} />
        <div className="w-40">
          <div className="flex items-center gap-1.5 text-[14px] font-bold text-white">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: SEAT_COLORS[busy && st.last ? st.last.seat : st.turn] }} />
            {st.done && !busy ? 'Game over' : who(net, busy && st.last ? st.last.seat : st.turn)}
          </div>
          <div className="text-[12px] font-medium text-white/70">{myTurn ? 'Tap the die to roll' : st.done ? '' : busy ? 'Moving…' : 'Rolling…'}</div>
        </div>
      </div>
      {st.done && !busy && <ResultPanel net={net} winners={st.winners} detail={net.seats.map((_, i) => `${who(net, i)} ${shown[i]}`).join(' · ')} />}
    </div>
  );
}
