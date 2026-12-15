import { useEffect, useMemo, useRef, useState } from 'react';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult } from './TableKit';
import { sfx } from './audio';
import { useSkin } from './skins';

/** Disc sets: the two players' discs, the frame and the holes. Minimal, a little glassy. */
const DISCS: Record<string, { a: string; b: string; frame: string; hole: string; page: string; ring: string }> = {
  classic: { a: '#22c55e', b: '#ef4444', frame: 'linear-gradient(160deg,#2a3346,#151b27)', hole: '#0b0f17', page: 'radial-gradient(circle at 50% 30%,#1c2433,#0a0d14)', ring: 'rgba(255,255,255,0.08)' },
  mono: { a: '#111111', b: '#f2f0ea', frame: 'linear-gradient(160deg,#d9d6cf,#bfbab0)', hole: '#8e897f', page: 'radial-gradient(circle at 50% 30%,#f5f3ee,#dcd8cf)', ring: 'rgba(0,0,0,0.08)' },
  ocean: { a: '#22d3ee', b: '#6366f1', frame: 'linear-gradient(160deg,#0f2a44,#071526)', hole: '#04101d', page: 'radial-gradient(circle at 50% 30%,#0c2340,#020a14)', ring: 'rgba(34,211,238,0.12)' },
  sunset: { a: '#fb923c', b: '#e11d48', frame: 'linear-gradient(160deg,#3a1630,#1c0a18)', hole: '#12060f', page: 'radial-gradient(circle at 50% 30%,#3b1530,#120510)', ring: 'rgba(251,146,60,0.12)' },
};

/** Four Up: drop discs into seven columns, four in a row wins. Moves are column numbers 0–6. */
const COLS = 7;
const ROWS = 6;
type B = number[]; // index r*COLS+c, -1 empty, 0/1 seat

const at = (b: B, r: number, c: number) => (r < 0 || r >= ROWS || c < 0 || c >= COLS ? -2 : b[r * COLS + c]!);
function drop(b: B, c: number) {
  for (let r = ROWS - 1; r >= 0; r--) if (b[r * COLS + c] === -1) return r;
  return -1;
}
function winLine(b: B): number[] | null {
  const dirs = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const v = at(b, r, c);
      if (v < 0) continue;
      for (const [dr, dc] of dirs) {
        const cells = [0, 1, 2, 3].map((k) => [r + dr! * k, c + dc! * k] as const);
        if (cells.every(([rr, cc]) => at(b, rr, cc) === v)) return cells.map(([rr, cc]) => rr * COLS + cc);
      }
    }
  return null;
}

function replay(logs: number[][], left: boolean[]) {
  const b: B = Array(ROWS * COLS).fill(-1);
  let turn = 0;
  const pos = [0, 0];
  let lastCell = -1;
  let line: number[] | null = null;
  for (let g = 0; g < 50; g++) {
    const m = logs[turn]?.[pos[turn]!];
    if (m === undefined) break;
    const r = drop(b, m);
    if (r < 0) break;
    pos[turn]!++;
    b[r * COLS + m] = turn;
    lastCell = r * COLS + m;
    line = winLine(b);
    if (line) break;
    turn = 1 - turn;
  }
  const full = b.every((v) => v !== -1);
  const quit = left.findIndex((l) => l);
  const done = !!line || full || quit >= 0;
  const winners = line ? [b[line[0]!]!] : quit >= 0 && !full ? [1 - quit] : [];
  return { b, turn, lastCell, line, done, winners };
}

/** Alpha-beta search with a window-count heuristic. */
function aiMove(b0: B, me: number): number {
  const order = [3, 2, 4, 1, 5, 0, 6];
  const evalWindow = (w: number[]) => {
    const mine = w.filter((v) => v === me).length;
    const theirs = w.filter((v) => v === 1 - me).length;
    const empty = w.filter((v) => v === -1).length;
    if (mine && theirs) return 0;
    if (mine === 3 && empty === 1) return 6;
    if (mine === 2 && empty === 2) return 2;
    if (theirs === 3 && empty === 1) return -7;
    if (theirs === 2 && empty === 2) return -2;
    return 0;
  };
  const heuristic = (b: B) => {
    let s = 0;
    for (let r = 0; r < ROWS; r++) if (b[r * COLS + 3] === me) s += 3;
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        for (const [dr, dc] of [
          [0, 1],
          [1, 0],
          [1, 1],
          [1, -1],
        ]) {
          const w = [0, 1, 2, 3].map((k) => at(b, r + dr! * k, c + dc! * k));
          if (w.every((v) => v !== -2)) s += evalWindow(w);
        }
    return s;
  };
  const search = (b: B, depth: number, alpha: number, beta: number, turn: number): number => {
    const l = winLine(b);
    if (l) return b[l[0]!] === me ? 10000 + depth : -10000 - depth;
    if (depth === 0 || b.every((v) => v !== -1)) return heuristic(b);
    let best = turn === me ? -Infinity : Infinity;
    for (const c of order) {
      const r = drop(b, c);
      if (r < 0) continue;
      b[r * COLS + c] = turn;
      const v = search(b, depth - 1, alpha, beta, 1 - turn);
      b[r * COLS + c] = -1;
      if (turn === me) {
        best = Math.max(best, v);
        alpha = Math.max(alpha, v);
      } else {
        best = Math.min(best, v);
        beta = Math.min(beta, v);
      }
      if (alpha >= beta) break;
    }
    return best;
  };
  let pick = 3;
  let top = -Infinity;
  for (const c of order) {
    const r = drop(b0, c);
    if (r < 0) continue;
    const b = b0.slice();
    b[r * COLS + c] = me;
    const v = search(b, 4, -Infinity, Infinity, 1 - me) + Math.random() * 1.5;
    if (v > top) ((top = v), (pick = c));
  }
  return pick;
}

export default function FourRow({ net }: BoardProps) {
  const logs = net.logs as number[][];
  const st = useMemo(() => replay(logs, net.seats.map((s) => s.left)), [logs, net.seats]);
  const myTurn = !st.done && st.turn === net.me;
  const D = DISCS[useSkin('fourrow', 'discs')] ?? DISCS.classic!;
  const colors = [D.a, D.b];
  const [hover, setHover] = useState<number | null>(null);
  const [thump, setThump] = useState(0);
  useBot(net, st.turn, st.done, () => aiMove(st.b, st.turn), 650);
  useResult(net, 'fourrow', st.done, st.winners, resultText(net, st.winners));

  // A disc lands: a soft click and the board gives a tiny shiver. Durations match the drop animation.
  const lastCell = useRef(st.lastCell);
  useEffect(() => {
    if (st.lastCell === lastCell.current || st.lastCell < 0) return;
    lastCell.current = st.lastCell;
    const r = Math.floor(st.lastCell / COLS);
    sfx('whoosh', 0.25);
    const t = setTimeout(() => {
      sfx('place', 0.8);
      setThump((k) => k + 1);
    }, dropMs(r) * 0.62);
    return () => clearTimeout(t);
  }, [st.lastCell]);
  const total = st.b.filter((v) => v >= 0).length;

  return (
    <div className="absolute inset-0 flex flex-col items-center" style={{ background: D.page }}>
      <Players net={net} turn={st.done ? undefined : st.turn} colors={colors} label={(i) => <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: colors[i] }} />} />
      <TurnLine net={net} turn={st.turn} done={st.done} />
      <div className="flex min-h-0 w-full flex-1 items-center justify-center p-4">
        <div className="relative w-full max-w-[460px]" style={{ aspectRatio: `${COLS} / ${ROWS + 1}`, maxHeight: '100%' }} onPointerLeave={() => setHover(null)}>
          {/* the ghost disc that follows your finger above the board */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[14.3%]">
            {myTurn && hover !== null && drop(st.b, hover) >= 0 && (
              <div className="absolute top-0 h-full transition-[left] duration-150 ease-out" style={{ left: `${(hover / COLS) * 100}%`, width: `${100 / COLS}%`, padding: '1.6%' }}>
                <div className="h-full w-full rounded-full" style={{ background: disc(colors[net.me]!), opacity: 0.9, animation: 'pawn-bob 1.1s ease-in-out infinite', boxShadow: `0 10px 24px -8px ${colors[net.me]}` }} />
              </div>
            )}
          </div>
          <div key={thump} className="absolute inset-x-0 bottom-0 top-[14.3%] rounded-[26px] p-[2.2%]" style={{ background: D.frame, boxShadow: `0 30px 60px -28px rgba(0,0,0,0.75), inset 0 1px 0 rgba(255,255,255,0.12), inset 0 -2px 0 rgba(0,0,0,0.3)`, animation: thump ? 'board-thump 260ms ease-out' : undefined }}>
            <div className="relative grid h-full w-full" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)`, gridTemplateRows: `repeat(${ROWS}, 1fr)` }}>
              {st.b.map((v, i) => {
                const r = Math.floor(i / COLS);
                const c = i % COLS;
                const hot = st.line?.includes(i);
                const dim = st.line && !hot;
                return (
                  <div key={i} className="relative p-[10%]">
                    <div className="relative h-full w-full overflow-hidden rounded-full" style={{ background: D.hole, boxShadow: `inset 0 3px 7px rgba(0,0,0,0.55), 0 0 0 1px ${D.ring}` }}>
                      {/* column highlight under your finger */}
                      {myTurn && hover === c && v < 0 && <div className="absolute inset-0 rounded-full" style={{ background: colors[net.me], opacity: r === drop(st.b, c) ? 0.28 : 0.07 }} />}
                      {v >= 0 && (
                        <div
                          key={`${i}-${v}`}
                          className="h-full w-full rounded-full transition-[opacity,filter] duration-500"
                          style={{
                            background: disc(colors[v]!),
                            animation: i === st.lastCell ? `disc-drop ${dropMs(r)}ms linear both` : hot ? 'win-glow 1.1s ease-in-out infinite' : undefined,
                            ['--from' as string]: `-${(r + 1.4) * 122}%`,
                            opacity: dim ? 0.35 : 1,
                            filter: dim ? 'saturate(0.4)' : undefined,
                            ['--glow' as string]: colors[v],
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
              {/* the winning line, drawn through the four discs */}
              {st.line && (
                <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${COLS} ${ROWS}`} preserveAspectRatio="none">
                  {(() => {
                    const a = st.line[0]!;
                    const b = st.line[3]!;
                    const p = (k: number) => [(k % COLS) + 0.5, Math.floor(k / COLS) + 0.5] as const;
                    const [x1, y1] = p(a);
                    const [x2, y2] = p(b);
                    return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="white" strokeWidth={0.09} strokeLinecap="round" pathLength={1} strokeDasharray="1" style={{ animation: 'line-draw 700ms 250ms ease-out both', filter: `drop-shadow(0 0 0.12px ${colors[st.winners[0] ?? 0]})` }} vectorEffect="non-scaling-stroke" />;
                  })()}
                </svg>
              )}
            </div>
          </div>
          {/* Column hit areas (full height, so you can tap anywhere in a column) */}
          <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}>
            {Array.from({ length: COLS }, (_, c) => (
              <button
                key={c}
                disabled={!myTurn || drop(st.b, c) < 0}
                onPointerEnter={() => setHover(c)}
                onPointerDown={() => setHover(c)}
                onClick={() => net.play(c)}
                className="relative rounded-[14px] outline-none"
                aria-label={`Column ${c + 1}`}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="pb-4 text-[12px] tracking-wide text-white/50">{st.done ? '' : myTurn ? 'Tap a column' : `${net.seats[st.turn]!.name} is thinking…`} · move {total + (st.done ? 0 : 1)}</div>
      {st.done && <ResultPanel net={net} winners={st.winners} />}
    </div>
  );
}

const dropMs = (r: number) => 380 + r * 70;
const disc = (c: string) => `radial-gradient(circle at 34% 28%, color-mix(in oklab, ${c} 35%, white) 0%, ${c} 42%, color-mix(in oklab, ${c} 62%, black) 100%)`;
