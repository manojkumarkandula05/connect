import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { Players, ResultPanel, SeatPicker, TurnLine, useBot, useResult } from './TableKit';
import { Dice3D } from './Dice3D';
import { sfx } from './audio';
import { useSkin } from './skins';

/**
 * Ludo for 2–4. Moves: 'r' rolls the die (the value comes from the shared seed, so nobody can fake a roll),
 * then a token number 0–3. Progress p: -1 yard, 0–50 main track, 51–55 home column, 56 home.
 */
type Move = 'r' | number;
const HOME = 56;
const COLORS = ['#e5484d', '#30a46c', '#f5b40b', '#3e8cf0']; // corners clockwise from top-left
/** Board styles: token/corner colours, the board, the track cells, the yard insets and the table around it. */
const LOOKS: Record<string, { colors: string[]; board: string; cell: string; cellStroke: string; inset: string; star: string; table: string; frame: string }> = {
  classic: { colors: COLORS, board: '#ffffff', cell: '#f4f4f2', cellStroke: 'rgba(0,0,0,0.1)', inset: '#ffffff', star: '#9ca3af', table: 'radial-gradient(circle at 50% 40%, #3b6b4f, #1d3a2a)', frame: '#ffffff' },
  royal: { colors: ['#b3263e', '#1f7a4d', '#d4a017', '#274c9e'], board: '#fbf3df', cell: '#fffaf0', cellStroke: 'rgba(120,80,20,0.3)', inset: '#fffaf0', star: '#b8860b', table: 'radial-gradient(circle at 50% 40%, #5a1d2a, #2a0b12)', frame: '#7a4a1c' },
  neon: { colors: ['#ff2bd6', '#3dff9a', '#ffe14d', '#19e3ff'], board: '#0b0820', cell: '#141033', cellStroke: 'rgba(25,227,255,0.35)', inset: '#0b0820', star: '#19e3ff', table: 'radial-gradient(circle at 50% 40%, #1b1440, #05040f)', frame: '#19e3ff' },
  pastel: { colors: ['#ff8fa3', '#7fd8b4', '#ffd36e', '#8fb8ff'], board: '#fffaf3', cell: '#fff3e6', cellStroke: 'rgba(160,120,180,0.25)', inset: '#ffffff', star: '#c79bd8', table: 'linear-gradient(160deg, #ffe3ef, #e3f0ff)', frame: '#f4c6dd' },
};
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
  lastMove: [number, number] | null;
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
  let lastMove: [number, number] | null = null;
  const apply = (t: number, i: number, r: number) => {
    lastMove = [t, i];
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
  return { tokens, turn, roll, shown, sixes, k, legal: roll === null ? [] : legalFor(turn, roll), event, done: winners.length > 0, winners, moves, lastMove };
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

export default function Ludo({ net }: BoardProps) {
  const n = net.seats.length;
  const corners = cornersFor(n);
  const logs = net.logs as Move[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const myTurn = !st.done && st.turn === net.me;
  const look = LOOKS[useSkin('ludo', 'board')] ?? LOOKS.classic!;
  const diceStyle = useSkin('ludo', 'dice');
  const COLORS = look.colors;
  const [rolling, setRolling] = useState(false);
  const [shakeK, setShakeK] = useState(0);
  const [burst, setBurst] = useState<{ x: number; y: number; color: string; k: number } | null>(null);
  const lastK = useRef(st.k);
  useEffect(() => {
    if (st.k === lastK.current) return;
    lastK.current = st.k;
    setRolling(true);
    const t = setTimeout(() => {
      setRolling(false);
      if (st.shown === 6) sfx('power', 0.6);
      if (st.event.endsWith('three')) sfx('error');
      else if (st.event.endsWith('stuck')) sfx('error', 0.5);
    }, 1000);
    return () => clearTimeout(t);
  }, [st.k]); // eslint-disable-line react-hooks/exhaustive-deps
  useBot(net, st.turn, st.done || rolling, () => aiChoose(st, st.turn, corners), 650, rolling);
  const text = st.winners[0] === net.me ? 'You won' : `${net.seats[st.winners[0] ?? 0]?.name ?? ''} won`;
  useResult(net, 'ludo', st.done, st.winners, text);

  // Animate tokens one square at a time.
  const [shown, setShown] = useState(st.tokens);
  useEffect(() => {
    const id = setInterval(() => {
      let stepped = false;
      setShown((cur) => {
        let changed = false;
        const nx = cur.map((tk, s) =>
          tk.map((p, i) => {
            const target = st.tokens[s]?.[i] ?? -1;
            if (p === target) return p;
            changed = true;
            if (target < 0 || p < 0 || target < p || target - p > 6) return target; // captured, left the yard or a jump
            stepped = true;
            return p + 1;
          }),
        );
        return changed ? nx : cur;
      });
      if (stepped) sfx('step', 0.55);
    }, 150);
    return () => clearInterval(id);
  }, [st.tokens]);
  const moving = shown.some((tk, s) => tk.some((p, i) => p !== st.tokens[s]?.[i]));
  const lastEvent = useRef(`${st.moves}:${st.event}`);
  useEffect(() => {
    const key = `${st.moves}:${st.event}`;
    if (moving || key === lastEvent.current) return;
    lastEvent.current = key;
    const [seatS, what] = st.event.split(':');
    void seatS;
    if (what === 'capture') {
      sfx('capture');
      sfx('boom', 0.5);
      setShakeK((k) => k + 1);
    } else if (what === 'home') {
      sfx('match');
      sfx('cheer', 0.5);
    } else if (what === 'out') sfx('pop');
    if (what === 'capture' || what === 'home') {
      // a burst where the moving token landed
      if (st.lastMove) {
        const [ms, mi] = st.lastMove;
        const [r, c] = rot(cellOf(corners[ms]!, mi, st.tokens[ms]![mi]!));
        setBurst({ x: c * 10, y: r * 10, color: COLORS[corners[ms]!]!, k: Date.now() });
      }
    }
  }, [moving, st.moves]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const cellRect = (cell: [number, number], key: string | number, fill: string | undefined, cls = '', opacity = 1, stroke?: string) => {
    const [r, c] = rot(mid(cell));
    return <rect key={key} x={(c - 0.5) * C + 0.4} y={(r - 0.5) * C + 0.4} width={C - 0.8} height={C - 0.8} rx={1.6} fill={fill} stroke={stroke} className={cls} strokeWidth={0.4} opacity={opacity} />;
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
    <div className="absolute inset-0 flex flex-col items-center" style={{ background: look.table }}>
      <Players net={net} colors={net.seats.map((_, i) => COLORS[corners[i]!]!)} turn={st.done ? undefined : st.turn} scores={st.tokens.map((tk) => `${tk.filter((p) => p === HOME).length}/4`)} />
      {net.solo && <SeatPicker net={net} max={4} />}
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {st.event.endsWith('capture') && !moving ? <div className="animate-pop rounded-full bg-black/80 px-4 py-1.5 text-[13.5px] font-semibold text-white">💥 Captured! Roll again</div> : myTurn ? <div className="animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold text-white" style={{ background: COLORS[corners[net.me]!] }}>{st.roll === null ? 'Your turn: tap the die' : 'Pick a token to move'}</div> : undefined}
      </TurnLine>
      <div className="flex min-h-0 w-full flex-1 items-center justify-center px-2">
        <div className="aspect-square h-auto max-h-full w-full max-w-[520px]" style={{ perspective: 1100 }}>
        <svg key={shakeK} viewBox="-4 -4 158 158" className="h-full w-full" style={{ transform: 'rotateX(9deg)', transformOrigin: '50% 60%', filter: 'drop-shadow(0 22px 26px rgba(0,0,0,0.45))', animation: shakeK ? 'board-shake 420ms ease-out' : undefined }}>
          <defs>
            <radialGradient id="ludo-pawn" cx="35%" cy="30%" r="75%">
              <stop offset="0" stopColor="white" stopOpacity="0.85" />
              <stop offset="0.35" stopColor="white" stopOpacity="0" />
              <stop offset="1" stopColor="black" stopOpacity="0.35" />
            </radialGradient>
          </defs>
          <rect x="-4" y="-4" width="158" height="158" rx="12" fill={look.frame} />
          <rect x="-2" y="-2" width="154" height="154" rx="10" fill={look.board} />
          {[0, 1, 2, 3].map((corner) => {
            const [r0, c0] = YARD_BOX[corner]!;
            const [a, b] = [rot([r0, c0]), rot([r0 + 6, c0 + 6])];
            const top = Math.min(a[0], b[0]);
            const left = Math.min(a[1], b[1]);
            return (
              <g key={corner} opacity={playing(corner) ? 1 : 0.28}>
                <rect x={left * C} y={top * C} width={6 * C} height={6 * C} rx={6} fill={COLORS[corner]} />
                <rect x={left * C + 8} y={top * C + 8} width={6 * C - 16} height={6 * C - 16} rx={6} fill={look.inset} />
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
                {cellRect(cell, 'c', startOf >= 0 ? COLORS[startOf] : look.cell, '', startOf >= 0 && !playing(startOf) ? 0.35 : 1, startOf >= 0 ? undefined : look.cellStroke)}
                {(star || startOf >= 0) && (
                  <text x={c * C} y={r * C + 0.4} textAnchor="middle" dominantBaseline="middle" fontSize={6.5} fill={startOf >= 0 ? 'white' : look.star}>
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
          {tokenEls
            .sort((a, b) => a.y - b.y)
            .map(({ s, i, x, y, p }) => {
              const legal = myTurn && st.roll !== null && st.legal.includes(i) && s === net.me && !moving;
              const col = COLORS[corners[s]!]!;
              return (
                <g key={`${s}-${i}`} style={{ transform: `translate(${x}px, ${y}px)`, transition: 'transform 150ms cubic-bezier(.3,.7,.4,1)', cursor: legal ? 'pointer' : undefined }} onClick={() => legal && net.play(i)}>
                  {legal && <circle r={6.6} fill="none" stroke={col} strokeWidth={1.4} className="animate-ping" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />}
                  <ellipse cx={0} cy={3.6} rx={3.8} ry={1.5} fill="rgba(0,0,0,0.3)" />
                  {/* the pawn hops on every square it steps onto */}
                  <g key={p} style={{ animation: `${legal ? 'pawn-bob 900ms ease-in-out infinite' : 'pawn-hop 150ms ease-out'}` }}>
                    <path d="M-3.8 3.2 Q-3.6 -0.6 -1.7 -2.2 L1.7 -2.2 Q3.6 -0.6 3.8 3.2 Z" fill={col} stroke="rgba(255,255,255,0.9)" strokeWidth={0.6} />
                    <path d="M-3.8 3.2 Q-3.6 -0.6 -1.7 -2.2 L1.7 -2.2 Q3.6 -0.6 3.8 3.2 Z" fill="url(#ludo-pawn)" />
                    <ellipse cx={0} cy={3.2} rx={3.8} ry={1.1} fill={col} stroke="rgba(255,255,255,0.9)" strokeWidth={0.5} />
                    <circle cx={0} cy={-3.6} r={2.5} fill={col} stroke="rgba(255,255,255,0.9)" strokeWidth={0.6} />
                    <circle cx={0} cy={-3.6} r={2.5} fill="url(#ludo-pawn)" />
                    {p === HOME && <text y={-2.6} textAnchor="middle" fontSize={3} fill="white">★</text>}
                  </g>
                  {legal && <circle r={9} fill="transparent" />}
                </g>
              );
            })}
          {burst && (
            <g key={burst.k} transform={`translate(${burst.x} ${burst.y})`}>
              {Array.from({ length: 12 }, (_, k) => {
                const a = (k / 12) * Math.PI * 2;
                return <circle key={k} r={1.4} fill={k % 2 ? burst.color : '#fff'} style={{ ['--dx' as string]: `${Math.cos(a) * 14}px`, ['--dy' as string]: `${Math.sin(a) * 14}px`, animation: 'spark-out 650ms ease-out forwards' }} />;
              })}
              <circle r={2} fill="none" stroke={burst.color} strokeWidth={1.2} style={{ animation: 'ring-out 600ms ease-out forwards', transformBox: 'fill-box', transformOrigin: 'center' }} />
            </g>
          )}
        </svg>
        </div>
      </div>
      <div className="flex h-28 shrink-0 items-center justify-center gap-3">
        <Dice3D value={st.shown || null} k={st.k} size={52} style={diceStyle} onClick={() => net.play('r')} disabled={!(myTurn && st.roll === null && !rolling && !moving)} glow={myTurn && st.roll === null && !rolling && !moving ? COLORS[corners[net.me]!] : undefined} />
        <div className="w-28 text-[12.5px] font-medium text-white/80">{st.event.endsWith('three') ? 'Three sixes: turn lost' : st.event.endsWith('stuck') ? 'No move possible' : st.shown === 6 ? 'Six! Roll again after moving' : 'Six to leave the yard'}</div>
      </div>
      {st.done && !moving && <ResultPanel net={net} winners={st.winners} />}
    </div>
  );
}
