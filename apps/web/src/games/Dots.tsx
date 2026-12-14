import { useMemo } from 'react';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, SeatPicker, TurnLine, useBot, useResult } from './TableKit';

/** Dots & Boxes on a 5 × 6 grid of dots (4 × 5 boxes). Moves are edge numbers. */
const C = 5; // dot columns
const R = 6; // dot rows
const HN = R * (C - 1);
const VN = (R - 1) * C;
const E = HN + VN;
const h = (r: number, c: number) => r * (C - 1) + c;
const v = (r: number, c: number) => HN + r * C + c;
const BOXES = Array.from({ length: (R - 1) * (C - 1) }, (_, i) => {
  const r = Math.floor(i / (C - 1));
  const c = i % (C - 1);
  return [h(r, c), h(r + 1, c), v(r, c), v(r, c + 1)];
});
const boxesOf = Array.from({ length: E }, (_, e) => BOXES.map((b, i) => (b.includes(e) ? i : -1)).filter((i) => i >= 0));

function replay(logs: number[][], left: boolean[]) {
  const n = logs.length;
  const edges: number[] = Array(E).fill(-1);
  const owner: number[] = Array(BOXES.length).fill(-1);
  const pos = logs.map(() => 0);
  let turn = 0;
  let last = -1;
  const nextSeat = (t: number) => {
    for (let k = 1; k <= n; k++) if (!left[(t + k) % n]) return (t + k) % n;
    return t;
  };
  if (left[0]) turn = nextSeat(0);
  for (let g = 0; g < E + 1; g++) {
    const m = logs[turn]?.[pos[turn]!];
    if (m === undefined || edges[m] !== -1) break;
    pos[turn]!++;
    edges[m] = turn;
    last = m;
    let closed = false;
    for (const b of boxesOf[m]!) if (owner[b] === -1 && BOXES[b]!.every((e) => edges[e] !== -1)) ((owner[b] = turn), (closed = true));
    if (!closed || left[turn]) turn = nextSeat(turn);
  }
  const scores = logs.map((_, i) => owner.filter((o) => o === i).length);
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  const done = owner.every((o) => o !== -1) || active.length <= 1;
  const top = Math.max(...active.map((i) => scores[i]!));
  const winners = done ? active.filter((i) => scores[i] === top) : [];
  return { edges, owner, turn, last, scores, done, winners };
}

function aiMove(edges: number[]): number {
  const free = edges.map((e, i) => (e === -1 ? i : -1)).filter((i) => i >= 0);
  const sides = (b: number, extra = -1) => BOXES[b]!.filter((e) => edges[e] !== -1 || e === extra).length;
  const closes = free.filter((e) => boxesOf[e]!.some((b) => sides(b) === 3));
  if (closes.length) return closes[Math.floor(Math.random() * closes.length)]!;
  const safe = free.filter((e) => boxesOf[e]!.every((b) => sides(b, e) < 3));
  if (safe.length) return safe[Math.floor(Math.random() * safe.length)]!;
  // Must give something away: give the fewest boxes (count 3-sided boxes created).
  let best = free[0]!;
  let least = 99;
  for (const e of free) {
    const give = boxesOf[e]!.filter((b) => sides(b, e) === 3).length + Math.random() * 0.5;
    if (give < least) ((least = give), (best = e));
  }
  return best;
}

export default function Dots({ net }: BoardProps) {
  const logs = net.logs as number[][];
  const st = useMemo(() => replay(logs, net.seats.map((s) => s.left)), [logs, net.seats]);
  const myTurn = !st.done && st.turn === net.me;
  useBot(net, st.turn, st.done, () => aiMove(st.edges), 550);
  const text = st.winners.length === 1 ? (st.winners[0] === net.me ? 'You won' : `${net.seats[st.winners[0]!]!.name} won`) : st.winners.length ? 'It’s a tie' : '';
  useResult(net, 'dots', st.done, st.winners, `${text} · ${st.scores.join('–')}`);

  const S = 60; // spacing in svg units
  const P = 22;
  const W = (C - 1) * S + P * 2;
  const H = (R - 1) * S + P * 2;
  const xy = (r: number, c: number) => [P + c * S, P + r * S] as const;
  const edgeCoords = (e: number) => {
    if (e < HN) {
      const r = Math.floor(e / (C - 1));
      const c = e % (C - 1);
      return [...xy(r, c), ...xy(r, c + 1)] as const;
    }
    const k = e - HN;
    const r = Math.floor(k / C);
    const c = k % C;
    return [...xy(r, c), ...xy(r + 1, c)] as const;
  };

  return (
    <div className="absolute inset-0 flex flex-col items-center">
      <Players net={net} turn={st.done ? undefined : st.turn} scores={st.scores} />
      {net.solo && <SeatPicker net={net} max={4} />}
      <TurnLine net={net} turn={st.turn} done={st.done} />
      <div className="flex min-h-0 w-full flex-1 items-center justify-center p-3">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-full max-h-full w-full max-w-[460px] select-none" style={{ touchAction: 'manipulation' }}>
          {st.owner.map((o, i) => {
            if (o < 0) return null;
            const r = Math.floor(i / (C - 1));
            const c = i % (C - 1);
            const [x, y] = xy(r, c);
            return (
              <g key={i} style={{ transformOrigin: `${x + S / 2}px ${y + S / 2}px`, animation: 'pop 380ms var(--ease-spring) both' }}>
                <rect x={x + 5} y={y + 5} width={S - 10} height={S - 10} rx={10} fill={SEAT_COLORS[o]} opacity={0.22} />
                <text x={x + S / 2} y={y + S / 2 + 1} textAnchor="middle" dominantBaseline="middle" fontSize={20} fontWeight={800} fill={SEAT_COLORS[o]}>
                  {net.seats[o]!.me ? '★' : net.seats[o]!.name.slice(0, 1).toUpperCase()}
                </text>
              </g>
            );
          })}
          {Array.from({ length: E }, (_, e) => {
            const [x1, y1, x2, y2] = edgeCoords(e);
            const who = st.edges[e]!;
            return (
              <g key={e}>
                {who >= 0 ? (
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={SEAT_COLORS[who]} strokeWidth={e === st.last ? 7 : 6} strokeLinecap="round" pathLength={100} strokeDasharray={100} strokeDashoffset={100} style={{ animation: 'draw 260ms ease-out forwards' }} />
                ) : (
                  <line x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-black/[0.08] dark:stroke-white/[0.09]" strokeWidth={4} strokeLinecap="round" strokeDasharray="2 9" />
                )}
                {who < 0 && myTurn && (
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={30} className="cursor-pointer hover:stroke-black/[0.06] dark:hover:stroke-white/[0.08]" strokeLinecap="round" onClick={() => net.play(e)} />
                )}
              </g>
            );
          })}
          {Array.from({ length: R * C }, (_, i) => {
            const [x, y] = xy(Math.floor(i / C), i % C);
            return <circle key={i} cx={x} cy={y} r={6.5} className="fill-ink-800 dark:fill-ink-100" />;
          })}
        </svg>
      </div>
      <div className="pb-4 text-[12.5px] muted">Close a box to keep your turn</div>
      {st.done && <ResultPanel net={net} winners={st.winners} detail={net.seats.map((s, i) => `${s.me ? 'You' : s.name} ${st.scores[i]}`).join(' · ')} />}
    </div>
  );
}
