import { useMemo, useRef } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, TurnLine, useBot, useMoveSound, useResult } from './TableKit';
import { useSkin } from './skins';

/**
 * Bingo: players take turns calling a number; first to five full lines wins. The card grows with the
 * table: 5 × 5 (1–25) for 2–3 players, 6 × 6 (1–36) for 4–5 and 7 × 7 (1–49) for 6.
 */
let N = 5;
let LINES: number[][] = [];
const sizeFor = (players: number) => (players <= 3 ? 5 : players <= 5 ? 6 : 7);
function setSize(players: number) {
  N = sizeFor(players);
  const k = Array.from({ length: N }, (_, i) => i);
  LINES = [...k.map((r) => k.map((c) => r * N + c)), ...k.map((c) => k.map((r) => r * N + c)), k.map((i) => i * N + i), k.map((i) => i * N + (N - 1 - i))];
}
setSize(2);
const WORD = 'BINGO';

function card(seed: number, seat: number) {
  const R = rng((seed ^ (seat * 0x9e3779b1)) >>> 0);
  const n = Array.from({ length: N * N }, (_, i) => i + 1);
  for (let i = n.length - 1; i > 0; i--) {
    const j = Math.floor(R.next() * (i + 1));
    [n[i], n[j]] = [n[j]!, n[i]!];
  }
  return n;
}
const linesDone = (c: number[], called: Set<number>) => LINES.filter((l) => l.every((i) => called.has(c[i]!)));

function replay(cards: number[][], logs: number[][], left: boolean[]) {
  const n = logs.length;
  const called: number[] = [];
  const by: number[] = [];
  const set = new Set<number>();
  const pos = logs.map(() => 0);
  const nextSeat = (t: number) => {
    for (let k = 1; k <= n; k++) if (!left[(t + k) % n]) return (t + k) % n;
    return t;
  };
  let turn = left[0] ? nextSeat(0) : 0;
  let winners: number[] = [];
  for (let g = 0; g < N * N + 1; g++) {
    const m = logs[turn]?.[pos[turn]!];
    if (m === undefined || set.has(m) || m < 1 || m > N * N) break;
    pos[turn]!++;
    called.push(m);
    by.push(turn);
    set.add(m);
    winners = cards.map((c, i) => (!left[i] && linesDone(c, set).length >= 5 ? i : -1)).filter((i) => i >= 0);
    if (winners.length) break;
    turn = nextSeat(turn);
  }
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  if (!winners.length && active.length === 1 && n > 1) winners = active;
  return { called, by, set, turn, winners, done: winners.length > 0 };
}

function aiCall(c: number[], called: Set<number>) {
  let best = 0;
  let top = -1;
  for (let num = 1; num <= N * N; num++) {
    if (called.has(num)) continue;
    const idx = c.indexOf(num);
    // Prefer numbers on lines that are nearly complete.
    const v = LINES.filter((l) => l.includes(idx)).reduce((s, l) => s + Math.pow(l.filter((i) => called.has(c[i]!)).length + 1, 2), 0) + Math.random() * 3;
    if (v > top) ((top = v), (best = num));
  }
  return best;
}

export default function Bingo({ net }: BoardProps) {
  setSize(net.seats.length);
  const size = N;
  const cards = useMemo(() => net.seats.map((_, i) => card(net.seed, i)), [net.seed, net.seats.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const logs = net.logs as number[][];
  const st = useMemo(() => replay(cards, logs, net.seats.map((s) => s.left)), [cards, logs, net.seats]);
  const mine = cards[net.me]!;
  const myLines = linesDone(mine, st.set);
  const hot = new Set(myLines.flat());
  const myTurn = !st.done && st.turn === net.me;
  useBot(net, st.turn, st.done, () => aiCall(cards[st.turn]!, st.set), 800);
  const cardStyle = useSkin('bingo', 'card');
  const myCol = ({ lounge: '#c9962e', pop: '#ff2bd6' } as Record<string, string>)[cardStyle] ?? SEAT_COLORS[net.me]!;
  const lineCount = useRef(myLines.length);
  useMoveSound(net, () => {
    const more = myLines.length > lineCount.current;
    lineCount.current = myLines.length;
    return more ? 'match' : 'pop';
  });
  const text = st.winners.length === 1 ? (st.winners[0] === net.me ? 'You won · BINGO!' : `${net.seats[st.winners[0]!]!.name} won · BINGO`) : 'Tie · BINGO!';
  useResult(net, 'bingo', st.done, st.winners, text);
  const lastNum = st.called[st.called.length - 1];
  const lastBy = st.by[st.by.length - 1];

  return (
    <div className="absolute inset-0 flex flex-col items-center">
      <Players net={net} turn={st.done ? undefined : st.turn} scores={net.seats.map((_, i) => WORD.slice(0, Math.min(5, linesDone(cards[i]!, st.set).length)) || '·')} />
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {myTurn ? <div className="animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold text-white" style={{ background: SEAT_COLORS[net.me] }}>Your call: tap a number</div> : undefined}
      </TurnLine>
      <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-3 px-4 pb-3">
        <div className="flex h-16 items-center justify-center">
          {lastNum !== undefined && (
            <div key={lastNum} className="flex animate-pop items-center gap-3">
              <span className="grid h-14 w-14 place-items-center rounded-full text-[24px] font-black text-white shadow-[0_8px_20px_-8px_rgba(0,0,0,0.5)]" style={{ background: SEAT_COLORS[lastBy!] }}>
                {lastNum}
              </span>
              <span className="text-[13.5px] muted">{lastBy === net.me ? 'You called' : `${net.seats[lastBy!]!.name} called`}</span>
            </div>
          )}
        </div>
        <div className="grid w-full max-w-[400px] grid-cols-5 gap-1.5">
          {WORD.split('').map((ch, i) => (
            <div key={ch} className={`grid aspect-[1/0.8] place-items-center rounded-[14px] text-[clamp(20px,6vw,30px)] font-black transition-all duration-500 ${i < myLines.length ? 'scale-105 text-white' : 'bg-black/[0.05] text-black/20 dark:bg-white/[0.06] dark:text-white/20'}`} style={i < myLines.length ? { background: myCol, boxShadow: `0 8px 20px -10px ${myCol}` } : undefined}>
              {ch}
            </div>
          ))}
        </div>
        <div className="grid aspect-square w-full max-w-[420px] gap-1.5" style={{ maxHeight: 'calc(100% - 150px)', gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
          {mine.map((num, i) => {
            const struck = st.set.has(num);
            const line = hot.has(i);
            return (
              <button
                key={i}
                disabled={!myTurn || struck}
                onClick={() => net.play(num)}
                className={`relative grid place-items-center rounded-[14px] text-[clamp(13px,4.4vw,24px)] font-bold tabular-nums transition-all duration-300 ${struck ? (line ? 'text-white' : 'bg-black/[0.03] text-black/35 dark:bg-white/[0.03] dark:text-white/35') : 'bg-white shadow-[0_3px_10px_-6px_rgba(0,0,0,0.4)] enabled:hover:-translate-y-0.5 enabled:active:scale-95 dark:bg-white/[0.08]'}`}
                style={line ? { background: myCol, animation: 'pop 380ms var(--ease-spring)' } : undefined}
              >
                {num}
                {struck && !line && (
                  <svg viewBox="0 0 100 100" className="absolute inset-[18%]">
                    <circle cx="50" cy="50" r="42" fill="none" stroke={SEAT_COLORS[st.by[st.called.indexOf(num)]!]} strokeWidth="7" pathLength={100} strokeDasharray={100} style={{ animation: 'draw-from 360ms ease-out both' }} />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      </div>
      {st.done && <ResultPanel net={net} winners={st.winners} detail={`${st.called.length} numbers called`} />}
    </div>
  );
}
