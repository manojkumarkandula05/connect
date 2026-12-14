import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { Players, ResultPanel, SeatPicker, TurnLine, useBot, useResult } from './TableKit';

/**
 * Ludo for 2–4. Moves: 'r' rolls the die (the value comes from the shared seed, so nobody can fake a roll),
 * then a token number 0–3. Progress p: -1 yard, 0–50 main track, 51–55 home column, 56 home.
 */
type Move = 'r' | number;
const HOME = 56;
const COLORS = ['#e5484d', '#30a46c', '#f5b40b', '#3e8cf0']; // corners clockwise from top-left
const TRACK: [number, number][] = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9], [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], [7, 0], [6, 0],
];
const HOMECOL: [number, number][][] = [
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
];
// Continuous board coordinates (row, col), 0–15: cell (r, c) spans r..r+1, c..c+1.
const YARD: [number, number][][] = [
  [[2, 2], [2, 4], [4, 2], [4, 4]],
  [[2, 11], [2, 13], [4, 11], [4, 13]],
  [[11, 11], [11, 13], [13, 11], [13, 13]],
  [[11, 2], [11, 4], [13, 2], [13, 4]],
];
const CENTER: [number, number][] = [[7.5, 6.7], [6.7, 7.5], [7.5, 8.3], [8.3, 7.5]];
const YARD_BOX: [number, number][] = [[0, 0], [0, 9], [9, 9], [9, 0]];
const HOME_TRI: [number, number][][] = [
  [[6, 6], [9, 6], [7.5, 7.5]],
  [[6, 6], [6, 9], [7.5, 7.5]],
  [[6, 9], [9, 9], [7.5, 7.5]],
  [[9, 6], [9, 9], [7.5, 7.5]],
];
const SAFE = new Set([0, 13, 26, 39, 8, 21, 34, 47]);
const cornersFor = (n: number) => (n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3]);
const abs = (corner: number, p: number) => (corner * 13 + p) % 52;

const mid = ([r, c]: [number, number]): [number, number] => [r + 0.5, c + 0.5];
function cellOf(corner: number, token: number, p: number): [number, number] {
  if (p < 0) return YARD[corner]![token]!;
  if (p <= 50) return mid(TRACK[abs(corner, p)]!);
  if (p < HOME) return mid(HOMECOL[corner]![p - 51]!);
  return CENTER[corner]!;
}

interface State {
  tokens: number[][];
  turn: number;
  roll: number | null;
  shown: number;
  sixes: number;
  k: number;
  legal: number[];
  event: string;
  done: boolean;
  winners: number[];
  moves: number;
}

function replay(seed: number, logs: Move[][], left: boolean[]): State {
  const n = logs.length;
  const corners = cornersFor(n);
  const tokens = logs.map(() => [-1, -1, -1, -1]);
  const pos = logs.map(() => 0);
  const R = (k: number) => rng((seed ^ Math.imul(k + 1, 0x2545f491)) >>> 0).int(1, 6);
  const next = (t: number) => {
    for (let s = 1; s <= n; s++) if (!left[(t + s) % n]) return (t + s) % n;
    return t;
  };
  let turn = left[0] ? next(0) : 0;
  let roll: number | null = null;
  let shown = 0;
  let sixes = 0;
  let k = 0;
  let event = '';
  let moves = 0;
  const legalFor = (t: number, r: number) =>
    [0, 1, 2, 3].filter((i) => {
      const p = tokens[t]![i]!;
      if (p < 0) return r === 6;
      return p < HOME && p + r <= HOME;
    });
  const apply = (t: number, i: number, r: number) => {
    const from = tokens[t]![i]!;
    const to = from < 0 ? 0 : from + r;
    tokens[t]![i] = to;
    let extra = r === 6 || to === HOME;
    event = to === HOME ? `${t}:home` : from < 0 ? `${t}:out` : `${t}:move`;
    if (to <= 50) {
      const a = abs(corners[t]!, to);
      if (!SAFE.has(a))
        for (let o = 0; o < n; o++) {
          if (o === t) continue;
          for (let j = 0; j < 4; j++) {
            const q = tokens[o]![j]!;
            if (q >= 0 && q <= 50 && abs(corners[o]!, q) === a) {
              tokens[o]![j] = -1;
              extra = true;
              event = `${t}:capture`;
            }
          }
        }
    }
    roll = null;
    if (!extra || left[t]) ((turn = next(t)), (sixes = 0));
  };
  let winners: number[] = [];
  for (let g = 0; g < 5000; g++) {
    if (winners.length) break;
    const t = turn;
    const m = logs[t]?.[pos[t]!];
    if (m === undefined) break;
    if (roll === null) {
      if (m !== 'r') break;
      pos[t]!++;
      moves++;
      roll = R(k++);
      shown = roll;
      sixes = roll === 6 ? sixes + 1 : 0;
      event = `${t}:roll`;
      if (sixes === 3) {
        roll = null;
        sixes = 0;
        turn = next(t);
        event = `${t}:three`;
        continue;
      }
      const legal = legalFor(t, roll);
      if (!legal.length) {
        roll = null;
        sixes = 0;
        turn = next(t);
        event = `${t}:stuck`;
      } else if (legal.every((i) => tokens[t]![i] === tokens[t]![legal[0]!])) apply(t, legal[0]!, roll);
    } else {
      if (typeof m !== 'number' || !legalFor(t, roll).includes(m)) break;
      pos[t]!++;
      moves++;
      apply(t, m, roll);
    }
    winners = tokens.map((tk, i) => (tk.every((p) => p === HOME) ? i : -1)).filter((i) => i >= 0);
  }
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  if (!winners.length && active.length === 1 && n > 1) winners = active;
  return { tokens, turn, roll, shown, sixes, k, legal: roll === null ? [] : legalFor(turn, roll), event, done: winners.length > 0, winners, moves };
}

function aiChoose(st: State, seat: number, corners: number[]): Move {
  if (st.roll === null) return 'r';
  const r = st.roll;
  let best = st.legal[0]!;
  let top = -Infinity;
  for (const i of st.legal) {
    const p = st.tokens[seat]![i]!;
    const to = p < 0 ? 0 : p + r;
    let v = Math.random() * 2;
    if (to === HOME) v += 60;
    if (p < 0) v += 40;
    if (to <= 50) {
      const a = abs(corners[seat]!, to);
      if (SAFE.has(a)) v += 15;
      for (let o = 0; o < st.tokens.length; o++)
        if (o !== seat)
          for (const q of st.tokens[o]!) {
            if (q >= 0 && q <= 50 && abs(corners[o]!, q) === a && !SAFE.has(a)) v += 80;
            // danger: an opponent 1–6 behind the new square
            if (q >= 0 && q <= 50 && !SAFE.has(a)) {
              const d = (a - abs(corners[o]!, q) + 52) % 52;
              if (d >= 1 && d <= 6) v -= 12;
            }
          }
    }
    if (to > 50) v += 20;
    v += p * 0.3;
    if (v > top) ((top = v), (best = i));
  }
  return best;
}

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[26, 26], [50, 50], [74, 74]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

function Die({ value, rolling, color, onRoll, can }: { value: number; rolling: boolean; color: string; onRoll: () => void; can: boolean }) {
  const [face, setFace] = useState(value || 1);
  useEffect(() => {
    if (!rolling) return setFace(value || 1);
    const t = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 70);
    const s = setTimeout(() => (clearInterval(t), setFace(value)), 520);
    return () => (clearInterval(t), clearTimeout(s));
  }, [rolling, value]);
  return (
    <button disabled={!can} onClick={onRoll} className={`relative h-16 w-16 rounded-[18px] transition ${can ? 'animate-bounce' : ''}`} style={{ animationDuration: '1.2s' }} aria-label={can ? 'Roll the die' : `Die shows ${value}`}>
      <svg viewBox="0 0 100 100" className="h-full w-full drop-shadow-[0_8px_14px_rgba(0,0,0,0.35)]" style={{ animation: rolling ? 'spin-die 520ms cubic-bezier(.3,1.3,.6,1)' : undefined }}>
        <rect x="4" y="4" width="92" height="92" rx="22" fill="white" stroke={color} strokeWidth="6" />
        {(PIPS[face] ?? []).map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="9" fill={face === 6 ? color : '#1b1f1a'} />
        ))}
      </svg>
    </button>
  );
}

export default function Ludo({ net }: BoardProps) {
  const n = net.seats.length;
  const corners = cornersFor(n);
  const logs = net.logs as Move[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const myTurn = !st.done && st.turn === net.me;
  const [rolling, setRolling] = useState(false);
  const lastK = useRef(st.k);
  useEffect(() => {
    if (st.k === lastK.current) return;
    lastK.current = st.k;
    setRolling(true);
    const t = setTimeout(() => setRolling(false), 560);
    return () => clearTimeout(t);
  }, [st.k]);
  useBot(net, st.turn, st.done || rolling, () => aiChoose(st, st.turn, corners), 650, rolling);
  const text = st.winners[0] === net.me ? 'You won' : `${net.seats[st.winners[0] ?? 0]?.name ?? ''} won`;
  useResult(net, 'ludo', st.done, st.winners, text);

  // Animate tokens one square at a time.
  const [shown, setShown] = useState(st.tokens);
  useEffect(() => {
    const id = setInterval(() => {
      setShown((cur) => {
        let changed = false;
        const nx = cur.map((tk, s) =>
          tk.map((p, i) => {
            const target = st.tokens[s]?.[i] ?? -1;
            if (p === target) return p;
            changed = true;
            if (target < 0 || p < 0 || target < p || target - p > 6) return target; // captured, left the yard or a jump
            return p + 1;
          }),
        );
        return changed ? nx : cur;
      });
    }, 120);
    return () => clearInterval(id);
  }, [st.tokens]);
  const moving = shown.some((tk, s) => tk.some((p, i) => p !== st.tokens[s]?.[i]));

  // Turn the board so my corner is at the bottom-left.
  const myCorner = corners[net.me] ?? 0;
  const quarter = (3 - myCorner + 4) % 4;
  const rot = ([r, c]: [number, number]): [number, number] => {
    let rr = r;
    let cc = c;
    for (let q = 0; q < quarter; q++) [rr, cc] = [cc, 15 - rr];
    return [rr, cc];
  };
  const playing = (corner: number) => corners.includes(corner);
  const C = 10;
  const cellRect = (cell: [number, number], key: string | number, fill: string | undefined, cls = '', opacity = 1) => {
    const [r, c] = rot(mid(cell));
    return <rect key={key} x={(c - 0.5) * C + 0.4} y={(r - 0.5) * C + 0.4} width={C - 0.8} height={C - 0.8} rx={1.6} fill={fill} className={cls} strokeWidth={0.4} opacity={opacity} />;
  };

  const counts = new Map<string, number>();
  const tokenEls: { s: number; i: number; x: number; y: number; p: number }[] = [];
  shown.forEach((tk, s) =>
    tk.forEach((p, i) => {
      const [r, c] = rot(cellOf(corners[s]!, i, p));
      const key = `${r.toFixed(1)},${c.toFixed(1)}`;
      const stack = counts.get(key) ?? 0;
      counts.set(key, stack + 1);
      tokenEls.push({ s, i, x: c * C + stack * 1.8, y: r * C - stack * 1.8, p });
    }),
  );

  return (
    <div className="absolute inset-0 flex flex-col items-center">
      <Players net={net} colors={net.seats.map((_, i) => COLORS[corners[i]!]!)} turn={st.done ? undefined : st.turn} scores={st.tokens.map((tk) => `${tk.filter((p) => p === HOME).length}/4`)} />
      {net.solo && <SeatPicker net={net} max={4} />}
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {st.event.endsWith('capture') && !moving ? <div className="animate-pop rounded-full bg-black/80 px-4 py-1.5 text-[13.5px] font-semibold text-white">💥 Captured! Roll again</div> : myTurn ? <div className="animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold text-white" style={{ background: COLORS[corners[net.me]!] }}>{st.roll === null ? 'Your turn: tap the die' : 'Pick a token to move'}</div> : undefined}
      </TurnLine>
      <div className="flex min-h-0 w-full flex-1 items-center justify-center px-2">
        <svg viewBox="-2 -2 154 154" className="aspect-square h-auto max-h-full w-full max-w-[520px]">
          <rect x="-2" y="-2" width="154" height="154" rx="10" className="fill-white dark:fill-ink-900" />
          {[0, 1, 2, 3].map((corner) => {
            const [r0, c0] = YARD_BOX[corner]!;
            const [a, b] = [rot([r0, c0]), rot([r0 + 6, c0 + 6])];
            const top = Math.min(a[0], b[0]);
            const left = Math.min(a[1], b[1]);
            return (
              <g key={corner} opacity={playing(corner) ? 1 : 0.28}>
                <rect x={left * C} y={top * C} width={6 * C} height={6 * C} rx={6} fill={COLORS[corner]} />
                <rect x={left * C + 8} y={top * C + 8} width={6 * C - 16} height={6 * C - 16} rx={6} className="fill-white dark:fill-ink-800" />
                {YARD[corner]!.map((yc, i) => {
                  const [yr, ycc] = rot(yc);
                  return <circle key={i} cx={ycc * C} cy={yr * C} r={4.4} fill={COLORS[corner]} opacity={0.28} />;
                })}
              </g>
            );
          })}
          {TRACK.map((cell, a) => {
            const startOf = [0, 13, 26, 39].indexOf(a);
            const star = [8, 21, 34, 47].includes(a);
            const [r, c] = rot(mid(cell));
            return (
              <g key={a}>
                {cellRect(cell, 'c', startOf >= 0 ? COLORS[startOf] : undefined, startOf >= 0 ? '' : 'fill-black/[0.03] stroke-black/10 dark:fill-white/[0.04] dark:stroke-white/10', startOf >= 0 && !playing(startOf) ? 0.35 : 1)}
                {(star || startOf >= 0) && (
                  <text x={c * C} y={r * C + 0.4} textAnchor="middle" dominantBaseline="middle" fontSize={6.5} fill={startOf >= 0 ? 'white' : '#9ca3af'}>
                    ★
                  </text>
                )}
              </g>
            );
          })}
          {HOMECOL.map((col, corner) => col.map((cell, i) => cellRect(cell, `${corner}-${i}`, COLORS[corner], '', playing(corner) ? 0.85 : 0.3)))}
          {HOME_TRI.map((tri, corner) => (
            <polygon key={corner} points={tri.map((pt) => rot(pt)).map(([r, c]) => `${c * C},${r * C}`).join(' ')} fill={COLORS[corner]} opacity={playing(corner) ? 1 : 0.3} />
          ))}
          {tokenEls.map(({ s, i, x, y, p }) => {
            const legal = myTurn && st.roll !== null && st.legal.includes(i) && s === net.me && !moving;
            const col = COLORS[corners[s]!]!;
            return (
              <g key={`${s}-${i}`} style={{ transform: `translate(${x}px, ${y}px)`, transition: 'transform 140ms ease-out', cursor: legal ? 'pointer' : undefined }} onClick={() => legal && net.play(i)}>
                {legal && <circle r={6.6} fill="none" stroke={col} strokeWidth={1.4} className="animate-ping" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />}
                <ellipse cx={0} cy={3.4} rx={3.6} ry={1.4} fill="rgba(0,0,0,0.25)" />
                <circle r={legal ? 4.6 : 4} fill={col} stroke="white" strokeWidth={1.3} />
                <circle cx={-1.2} cy={-1.3} r={1.3} fill="white" opacity={0.55} />
                {p === HOME && <circle r={1.4} fill="white" />}
                {legal && <circle r={9} fill="transparent" />}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="flex h-24 shrink-0 items-center justify-center gap-4">
        <Die value={st.shown} rolling={rolling} color={COLORS[corners[st.turn]!]!} can={myTurn && st.roll === null && !rolling && !moving} onRoll={() => net.play('r')} />
        <div className="w-28 text-[12.5px] muted">{st.event.endsWith('three') ? 'Three sixes: turn lost' : st.event.endsWith('stuck') ? 'No move possible' : st.shown === 6 ? 'Six! Roll again after moving' : 'Six to leave the yard'}</div>
      </div>
      {st.done && !moving && <ResultPanel net={net} winners={st.winners} />}
    </div>
  );
}
