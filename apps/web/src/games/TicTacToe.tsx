import { useEffect, useMemo, useState } from 'react';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult } from './TableKit';

/** Tic Tac Toe, first to three rounds. Moves are cell numbers 0–8. */
const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];
const TARGET = 3;

type Cell = -1 | 0 | 1;
function lineOf(b: Cell[]) {
  for (const l of LINES) if (b[l[0]!] !== -1 && b[l[0]!] === b[l[1]!] && b[l[1]!] === b[l[2]!]) return l;
  return null;
}

function replay(logs: number[][], left: boolean[]) {
  let board: Cell[] = Array(9).fill(-1);
  let starter = 0;
  let turn = 0;
  const wins = [0, 0];
  let draws = 0;
  let last: { board: Cell[]; line: number[] | null; winner: number } | null = null;
  const pos = [0, 0];
  let rounds = 0;
  for (let g = 0; g < 200; g++) {
    if (wins[0]! >= TARGET || wins[1]! >= TARGET) break;
    const m = logs[turn]?.[pos[turn]!];
    if (m === undefined || board[m] !== -1) break;
    pos[turn]!++;
    board = board.slice();
    board[m] = turn as Cell;
    const line = lineOf(board);
    if (line || board.every((c) => c !== -1)) {
      if (line) wins[turn]!++;
      else draws++;
      last = { board, line, winner: line ? turn : -1 };
      rounds++;
      board = Array(9).fill(-1);
      starter = 1 - starter;
      turn = starter;
    } else turn = 1 - turn;
  }
  const quit = left.findIndex((l) => l);
  const done = wins[0]! >= TARGET || wins[1]! >= TARGET || quit >= 0;
  const winners = quit >= 0 ? [1 - quit] : done ? [wins[0]! >= TARGET ? 0 : 1] : [];
  return { board, turn, wins, draws, last, rounds, done, winners };
}

function bestMove(b: Cell[], me: number): number {
  const empty = b.map((c, i) => (c === -1 ? i : -1)).filter((i) => i >= 0);
  if (Math.random() < 0.18) return empty[Math.floor(Math.random() * empty.length)]!; // not perfect: winnable
  const score = (bd: Cell[], turn: number, depth: number): number => {
    const l = lineOf(bd);
    if (l) return bd[l[0]!] === me ? 10 - depth : depth - 10;
    if (bd.every((c) => c !== -1)) return 0;
    let best = turn === me ? -99 : 99;
    for (let i = 0; i < 9; i++)
      if (bd[i] === -1) {
        bd[i] = turn as Cell;
        const v = score(bd, 1 - turn, depth + 1);
        bd[i] = -1;
        best = turn === me ? Math.max(best, v) : Math.min(best, v);
      }
    return best;
  };
  let pick = empty[0]!;
  let top = -999;
  for (const i of empty) {
    const bd = b.slice();
    bd[i] = me as Cell;
    const v = score(bd, 1 - me, 0) + Math.random() * 0.5;
    if (v > top) ((top = v), (pick = i));
  }
  return pick;
}

function Mark({ seat, big }: { seat: number; big?: boolean }) {
  const c = SEAT_COLORS[seat];
  const st = { stroke: c, strokeWidth: big ? 9 : 11, strokeLinecap: 'round' as const, fill: 'none', strokeDasharray: 100, strokeDashoffset: 100 };
  return (
    <svg viewBox="0 0 100 100" className="h-[68%] w-[68%] drop-shadow-[0_4px_10px_rgba(0,0,0,0.15)]">
      {seat === 0 ? (
        <>
          <path pathLength={100} d="M22 22 L78 78" style={{ ...st, animation: 'draw 220ms ease-out forwards' }} />
          <path pathLength={100} d="M78 22 L22 78" style={{ ...st, animation: 'draw 220ms ease-out 140ms forwards' }} />
        </>
      ) : (
        <circle pathLength={100} cx="50" cy="50" r="30" style={{ ...st, animation: 'draw 380ms ease-out forwards', transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }} />
      )}
    </svg>
  );
}

export default function TicTacToe({ net }: BoardProps) {
  const logs = net.logs as number[][];
  const st = useMemo(() => replay(logs, net.seats.map((s) => s.left)), [logs, net.seats]);
  // After a round, keep the finished board (with its line) up for a moment.
  const [showLast, setShowLast] = useState(false);
  useEffect(() => {
    if (!st.rounds) return;
    setShowLast(true);
    const t = setTimeout(() => setShowLast(false), 1500);
    return () => clearTimeout(t);
  }, [st.rounds]);
  const view = showLast && st.last ? st.last : { board: st.board, line: null as number[] | null, winner: -1 };
  const myTurn = !st.done && !showLast && st.turn === net.me;
  useBot(net, st.turn, st.done || showLast, () => bestMove(st.board, st.turn), 600, showLast);
  useResult(net, 'tictactoe', st.done, st.winners, resultText(net, st.winners));

  return (
    <div className="absolute inset-0 flex flex-col items-center">
      <Players net={net} turn={st.done ? undefined : st.turn} scores={st.wins} label={(i) => (i === 0 ? '✕' : '○')} />
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {showLast && st.last ? (
          <div className="animate-pop rounded-full bg-black/[0.05] px-4 py-1.5 text-[13.5px] font-semibold dark:bg-white/[0.07]">{st.last.winner < 0 ? 'Draw' : st.last.winner === net.me ? 'You take the round!' : `${net.seats[st.last.winner]!.name} takes the round`}</div>
        ) : null}
      </TurnLine>
      <div className="flex min-h-0 w-full flex-1 items-center justify-center p-5">
        <div className="relative aspect-square w-full max-w-[min(100%,440px)]" style={{ maxHeight: '100%' }}>
          <div className="grid h-full w-full grid-cols-3 grid-rows-3 gap-2.5">
            {view.board.map((c, i) => {
              const hot = view.line?.includes(i);
              return (
                <button
                  key={`${st.rounds}-${showLast}-${i}`}
                  disabled={!myTurn || c !== -1}
                  onClick={() => net.play(i)}
                  className={`grid place-items-center rounded-[22px] transition-all duration-300 ${hot ? 'scale-[1.04] bg-accent/25' : 'bg-black/[0.045] dark:bg-white/[0.06]'} ${myTurn && c === -1 ? 'hover:bg-black/[0.08] active:scale-95 dark:hover:bg-white/[0.1]' : ''}`}
                  style={{ animation: `pop 320ms var(--ease-spring) ${i * 25}ms both` }}
                  aria-label={`Cell ${i + 1}`}
                >
                  {c !== -1 && <Mark seat={c} />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="pb-4 text-[12.5px] muted">First to {TARGET} · {st.draws ? `${st.draws} draw${st.draws > 1 ? 's' : ''}` : 'Rounds alternate who starts'}</div>
      {st.done && <ResultPanel net={net} winners={st.winners} detail={`${st.wins[0]} – ${st.wins[1]}`} />}
    </div>
  );
}
