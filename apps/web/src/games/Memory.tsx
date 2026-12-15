import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, SeatPicker, TurnLine, useBot, useMoveSound, useResult } from './TableKit';
import { useSkin } from './skins';

/** Memory Match: 12 pairs on a 4 × 6 table. Each move flips one card (two per turn). */
const FACES = ['🍉', '🚀', '🦊', '🌵', '🎈', '🐙', '🍩', '⚡', '🎧', '🌙', '🦋', '🍀', '🐢', '🎲', '🔥', '🍒'];
const PAIRS = 12;
/** Other decks: the same 16 slots, different pictures. */
const DECKS: Record<string, string[]> = {
  animals: ['🐼', '🦁', '🐸', '🐵', '🦄', '🐙', '🐧', '🦉', '🐢', '🦊', '🐨', '🐯', '🐳', '🦒', '🐝', '🐞'],
  fruit: ['🍉', '🍓', '🍍', '🥝', '🍒', '🍑', '🍋', '🍇', '🥭', '🍎', '🍐', '🫐', '🥥', '🍌', '🍊', '🍈'],
  space: ['🪐', '🚀', '🌙', '⭐', '☄️', '🛸', '👽', '🌍', '🌞', '🔭', '🛰️', '🌌', '👩‍🚀', '🌠', '🌑', '💫'],
  sports: ['⚽', '🏀', '🏈', '⚾', '🎾', '🏐', '🏓', '🏸', '🥊', '⛳', '🏒', '🎳', '🏹', '🥏', '🛹', '🏆'],
};

function deck(seed: number) {
  const R = rng(seed ^ 0x5eed);
  const faces = [...FACES].sort(() => R.next() - 0.5).slice(0, PAIRS);
  const cards = [...faces, ...faces];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(R.next() * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}

function replay(cards: string[], logs: number[][], left: boolean[]) {
  const n = logs.length;
  const owner: number[] = Array(cards.length).fill(-1);
  const seen = new Set<number>();
  const pos = logs.map(() => 0);
  let turn = left[0] ? 1 : 0;
  let open: number | null = null;
  let miss: [number, number] | null = null;
  let moves = 0;
  const nextSeat = (t: number) => {
    for (let k = 1; k <= n; k++) if (!left[(t + k) % n]) return (t + k) % n;
    return t;
  };
  for (let g = 0; g < 2000; g++) {
    const m = logs[turn]?.[pos[turn]!];
    if (m === undefined || owner[m] !== -1 || m === open) break;
    pos[turn]!++;
    moves++;
    seen.add(m);
    miss = null;
    if (open === null) open = m;
    else {
      if (cards[open] === cards[m]) owner[open] = owner[m] = turn;
      else {
        miss = [open, m];
        turn = nextSeat(turn);
      }
      open = null;
    }
    if (left[turn]) ((turn = nextSeat(turn)), (open = null));
  }
  const scores = logs.map((_, i) => owner.filter((o) => o === i).length / 2);
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  const done = owner.every((o) => o !== -1) || active.length <= 1;
  const top = Math.max(...active.map((i) => scores[i]!));
  const winners = done ? active.filter((i) => scores[i] === top) : [];
  return { owner, turn, open, miss, moves, seen, scores, done, winners };
}

function aiPick(cards: string[], owner: number[], open: number | null, seen: Set<number>, recall: number) {
  const free = cards.map((_, i) => i).filter((i) => owner[i] === -1 && i !== open);
  const known = [...seen].filter((i) => owner[i] === -1 && Math.random() < recall);
  if (open !== null) {
    const twin = known.find((i) => i !== open && cards[i] === cards[open]);
    if (twin !== undefined) return twin;
    const unseen = free.filter((i) => !seen.has(i));
    const pool = unseen.length ? unseen : free;
    return pool[Math.floor(Math.random() * pool.length)]!;
  }
  for (const a of known) {
    const b = known.find((x) => x !== a && cards[x] === cards[a]);
    if (b !== undefined) return a;
  }
  const unseen = free.filter((i) => !seen.has(i));
  const pool = unseen.length ? unseen : free;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

export default function Memory({ net }: BoardProps) {
  const cards = useMemo(() => deck(net.seed), [net.seed]);
  const logs = net.logs as number[][];
  const st = useMemo(() => replay(cards, logs, net.seats.map((s) => s.left)), [cards, logs, net.seats]);
  // Show a missed pair for a moment before it turns back over.
  const [hold, setHold] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!st.miss) return setHold(null);
    setHold(st.miss);
    const t = setTimeout(() => setHold(null), 1100);
    return () => clearTimeout(t);
  }, [st.moves]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = !!hold;
  const myTurn = !st.done && !busy && st.turn === net.me;
  useBot(net, st.turn, st.done || busy, () => aiPick(cards, st.owner, st.open, st.seen, 0.72), 650, busy);
  const text = st.winners.length === 1 ? (st.winners[0] === net.me ? 'You won' : `${net.seats[st.winners[0]!]!.name} won`) : 'It’s a tie';
  const deckId = useSkin('memory', 'deck');
  const face = (f: string) => DECKS[deckId]?.[FACES.indexOf(f)] ?? f;
  const pairs = st.owner.filter((o) => o >= 0).length;
  const lastPairs = useRef(pairs);
  useMoveSound(net, () => {
    const got = pairs > lastPairs.current;
    lastPairs.current = pairs;
    return got ? 'match' : 'flip';
  });
  useResult(net, 'memory', st.done, st.winners, `${text} · ${st.scores.join('–')}`);

  return (
    <div className="absolute inset-0 flex flex-col items-center">
      <Players net={net} turn={st.done ? undefined : st.turn} scores={st.scores} />
      {net.solo && <SeatPicker net={net} max={4} />}
      <TurnLine net={net} turn={st.turn} done={st.done} />
      <div className="flex min-h-0 w-full flex-1 items-center justify-center p-3">
        <div className="grid h-full max-h-full w-full max-w-[420px] grid-cols-4 gap-2" style={{ gridTemplateRows: 'repeat(6, 1fr)', aspectRatio: '4 / 6', perspective: 900 }}>
          {cards.map((f, i) => {
            const up = st.owner[i] !== -1 || st.open === i || hold?.includes(i);
            const o = st.owner[i]!;
            return (
              <button
                key={i}
                disabled={!myTurn || up}
                onClick={() => net.play(i)}
                className="relative h-full w-full transition-transform duration-500 [transform-style:preserve-3d]"
                style={{ transform: up ? 'rotateY(180deg)' : undefined, transitionTimingFunction: 'cubic-bezier(.3,1.4,.5,1)' }}
                aria-label={up ? face(f) : `Card ${i + 1}`}
              >
                <span className="absolute inset-0 grid place-items-center rounded-[14px] bg-[linear-gradient(135deg,color-mix(in_oklab,var(--accent)_75%,white),color-mix(in_oklab,var(--accent)_70%,black))] shadow-[0_6px_14px_-8px_rgba(0,0,0,0.5),inset_0_0_0_3px_rgba(255,255,255,0.35)] [backface-visibility:hidden]">
                  <span className="h-[34%] w-[34%] rotate-45 rounded-[5px] border-2 border-white/60" />
                </span>
                <span
                  className={`absolute inset-0 grid place-items-center rounded-[14px] bg-white text-[clamp(20px,7vw,40px)] shadow-[0_6px_14px_-8px_rgba(0,0,0,0.5)] [backface-visibility:hidden] [transform:rotateY(180deg)] dark:bg-ink-800 ${o >= 0 ? 'ring-[3px]' : ''}`}
                  style={o >= 0 ? { ['--tw-ring-color' as string]: SEAT_COLORS[o], animation: 'pop 420ms var(--ease-spring)' } : undefined}
                >
                  {face(f)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="pb-4 text-[12.5px] muted">Find a pair to go again</div>
      {st.done && <ResultPanel net={net} winners={st.winners} detail={net.seats.map((s, i) => `${s.me ? 'You' : s.name} ${st.scores[i]}`).join(' · ')} />}
    </div>
  );
}
