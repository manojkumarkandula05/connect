import { useMemo } from 'react';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult } from './TableKit';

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
  useBot(net, st.turn, st.done, () => aiMove(st.b, st.turn), 650);
  useResult(net, 'fourrow', st.done, st.winners, resultText(net, st.winners));

  return (
    <div className="absolute inset-0 flex flex-col items-center">
      <Players net={net} turn={st.done ? undefined : st.turn} />
      <TurnLine net={net} turn={st.turn} done={st.done} />
      <div className="flex min-h-0 w-full flex-1 items-center justify-center p-3">
        <div className="relative w-full max-w-[460px]" style={{ aspectRatio: `${COLS} / ${ROWS + 0.6}`, maxHeight: '100%' }}>
          <div className="absolute inset-x-0 bottom-0 top-[8%] rounded-[22px] bg-[color-mix(in_oklab,var(--accent)_22%,#1d4ed8)] p-[2%] shadow-[0_18px_40px_-18px_rgba(0,0,0,0.6),inset_0_-6px_0_rgba(0,0,0,0.2)]">
            <div className="grid h-full w-full" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)`, gridTemplateRows: `repeat(${ROWS}, 1fr)` }}>
              {st.b.map((v, i) => {
                const r = Math.floor(i / COLS);
                const hot = st.line?.includes(i);
                return (
                  <div key={i} className="relative p-[9%]">
                    <div className="h-full w-full overflow-hidden rounded-full bg-white/90 shadow-[inset_0_3px_6px_rgba(0,0,0,0.35)] dark:bg-ink-950">
                      {v >= 0 && (
                        <div
                          key={`${i}-${v}`}
                          className={`h-full w-full rounded-full ${hot ? 'animate-pulse' : ''}`}
                          style={{
                            background: `radial-gradient(circle at 35% 30%, color-mix(in oklab, ${SEAT_COLORS[v]} 55%, white), ${SEAT_COLORS[v]} 60%, color-mix(in oklab, ${SEAT_COLORS[v]} 70%, black))`,
                            animation: i === st.lastCell ? `drop-in ${260 + r * 60}ms cubic-bezier(.5,0,1,1) both` : undefined,
                            ['--from' as string]: `-${(r + 1) * 115}%`,
                            boxShadow: hot ? `0 0 0 3px white, 0 0 18px 4px ${SEAT_COLORS[v]}` : undefined,
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {/* Column hit areas (full height, so you can tap anywhere in a column) */}
          <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}>
            {Array.from({ length: COLS }, (_, c) => (
              <button key={c} disabled={!myTurn || drop(st.b, c) < 0} onClick={() => net.play(c)} className="group relative rounded-[14px] transition enabled:hover:bg-white/10" aria-label={`Column ${c + 1}`}>
                {myTurn && drop(st.b, c) >= 0 && <span className="absolute left-1/2 top-[1%] h-[5%] w-[60%] -translate-x-1/2 rounded-full opacity-0 transition group-hover:opacity-100 group-active:opacity-100" style={{ background: SEAT_COLORS[net.me] }} />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="pb-4 text-[12.5px] muted">Tap a column to drop your disc</div>
      {st.done && <ResultPanel net={net} winners={st.winners} />}
    </div>
  );
}
