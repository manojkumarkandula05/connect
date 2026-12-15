import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, SeatPicker, TurnLine, resultText, useBot, useResult } from './TableKit';
import { realCategory, squash, wordsStarting } from './npatWords';
import { sfx } from './audio';
import { useSkin } from './skins';

/**
 * Word Chain: say a real name, place, animal or thing that starts with the last letter of the previous word.
 * 15 seconds a turn, no repeats, three hearts each; last one standing wins.
 * Moves are the word, or '' when the clock ran out (sent by the player's own device).
 */
const TURN_SEC = 15;
const HEARTS = 3;
const CAT = ['name', 'place', 'animal', 'thing'];
const LETTERS = 'ABCDEFGHIJKLMNOPRSTW';

const lastLetter = (w: string) => {
  const s = squash(w);
  // a word ending in a letter nothing starts with (x, q…) passes on the letter before it
  for (let i = s.length - 1; i >= 0; i--) if (!'qxyz'.includes(s[i]!)) return s[i]!;
  return s[s.length - 1] ?? 'a';
};

function replay(seed: number, logs: string[][], left: boolean[]) {
  const n = logs.length;
  const hearts = logs.map(() => HEARTS);
  const used = logs.map(() => 0);
  const chain: { word: string; seat: number; cat: number }[] = [];
  const said = new Set<string>();
  let letter = LETTERS[rng(seed ^ 0x77).int(0, LETTERS.length - 1)]!.toLowerCase();
  let turn = left[0] ? 1 % n : 0;
  let k = 0;
  let lastMiss = -1;
  const out = (s: number) => left[s] || hearts[s]! <= 0;
  const next = (t: number) => {
    for (let i = 1; i <= n; i++) if (!out((t + i) % n)) return (t + i) % n;
    return t;
  };
  for (let g = 0; g < 3000; g++) {
    const alive = logs.map((_, i) => i).filter((i) => !out(i));
    if (n > 1 ? alive.length <= 1 : alive.length === 0) break;
    const m = logs[turn]?.[used[turn]!];
    if (m === undefined) break;
    const w = squash(m);
    if (m !== '' && (w[0] !== letter || said.has(w) || realCategory(m) < 0)) break; // devices never send these
    used[turn]!++;
    k++;
    if (m === '') {
      hearts[turn]!--;
      lastMiss = turn;
    } else {
      said.add(w);
      chain.push({ word: m.trim(), seat: turn, cat: realCategory(m) });
      letter = lastLetter(m);
      lastMiss = -1;
    }
    turn = next(turn);
  }
  const alive = logs.map((_, i) => i).filter((i) => !out(i));
  const done = n > 1 ? alive.length <= 1 : alive.length === 0;
  const winners = n > 1 ? (done ? alive : []) : [];
  return { hearts, chain, said, letter, turn, k, done, winners, lastMiss };
}

const TILES: Record<string, { bg: string; ink: string; edge: string; page: string }> = {
  wood: { bg: 'linear-gradient(160deg,#f3d6a2,#d9a960)', ink: '#4a2c12', edge: '#a8743f', page: 'radial-gradient(circle at 50% 0%,#3a2a1c,#17110b)' },
  neon: { bg: 'linear-gradient(160deg,#141033,#0b0820)', ink: '#19e3ff', edge: '#19e3ff', page: 'radial-gradient(circle at 50% 0%,#1b1440,#05040f)' },
  pastel: { bg: 'linear-gradient(160deg,#ffffff,#ffe3f1)', ink: '#6b3fa0', edge: '#bde0fe', page: 'linear-gradient(160deg,#ffd6ea,#d6f3ff)' },
};

export default function WordChain({ net }: BoardProps) {
  const logs = net.logs as string[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const T = TILES[useSkin('wordchain', 'tiles')] ?? TILES.wood!;
  const myTurn = !st.done && st.turn === net.me && st.hearts[net.me]! > 0;
  const [val, setVal] = useState('');
  const [shake, setShake] = useState(0);
  const turnStart = useRef({ k: -1, at: Date.now() });
  if (turnStart.current.k !== st.k) turnStart.current = { k: st.k, at: Date.now() };
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);
  const leftSec = Math.max(0, TURN_SEC - (now - turnStart.current.at) / 1000);

  // my clock ran out: lose a heart
  useEffect(() => {
    if (myTurn && leftSec <= 0) net.play('');
  }, [myTurn, leftSec <= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setVal(''), [st.k]);
  useEffect(() => {
    if (myTurn && Math.ceil(leftSec) <= 5 && leftSec > 0) sfx('tick', 0.5);
  }, [Math.ceil(leftSec)]); // eslint-disable-line react-hooks/exhaustive-deps

  // computer players think like people: usually a few seconds, sometimes stuck
  useBot(net, st.turn, st.done, () => {
    const pool = wordsStarting(st.letter).filter((w) => !st.said.has(squash(w)));
    if (!pool.length || Math.random() < 0.1) return '';
    const w = pool[Math.floor(Math.random() * pool.length)]!;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }, 2600);

  // sounds
  const lastK = useRef(st.k);
  useEffect(() => {
    if (st.k === lastK.current) return;
    lastK.current = st.k;
    sfx(st.lastMiss >= 0 ? 'error' : 'match', 0.7);
  }, [st.k]); // eslint-disable-line react-hooks/exhaustive-deps
  useResult(net, 'wordchain', st.done, st.winners, net.seats.length === 1 ? `${st.chain.length} words` : resultText(net, st.winners));

  const w = squash(val);
  const problem = !val.trim() ? '' : w[0] !== st.letter ? `Must start with ${st.letter.toUpperCase()}` : st.said.has(w) ? 'Already used' : realCategory(val) < 0 ? 'Not a name, place, animal or thing we know' : '';
  const ok = !!val.trim() && !problem;
  const send = () => {
    if (!myTurn) return;
    if (!ok) {
      setShake((x) => x + 1);
      sfx('error', 0.5);
      return;
    }
    net.play(val.trim().slice(0, 40));
  };
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => void listRef.current?.scrollTo({ left: 1e6, behavior: 'smooth' }), [st.chain.length]);
  const frac = leftSec / TURN_SEC;

  return (
    <div className="absolute inset-0 flex flex-col items-center overflow-hidden" style={{ background: T.page }}>
      <Players net={net} turn={st.done ? undefined : st.turn} scores={st.hearts} label={() => '♥'} />
      {net.solo && <div className="h-8 shrink-0"><SeatPicker net={net} max={6} min={1} /></div>}
      <TurnLine net={net} turn={st.turn} done={st.done} />
      {/* the chain so far */}
      <div ref={listRef} className="no-scrollbar flex w-full shrink-0 items-center gap-2 overflow-x-auto px-4 py-3">
        {st.chain.length === 0 && <div className="mx-auto text-[13px] text-white/60">The chain starts with {st.letter.toUpperCase()}</div>}
        {st.chain.map((c, i) => (
          <div key={i} className="flex shrink-0 items-center gap-2" style={{ animation: i === st.chain.length - 1 ? 'pop 420ms var(--ease-spring)' : undefined }}>
            <div className="rounded-[12px] px-3 py-2 text-[15px] font-extrabold shadow-[0_6px_14px_-6px_rgba(0,0,0,0.6)]" style={{ background: T.bg, color: T.ink, boxShadow: `inset 0 -3px 0 ${T.edge}, 0 6px 14px -6px rgba(0,0,0,0.6)` }}>
              {c.word}
              <div className="mt-0.5 flex items-center gap-1 text-[10px] font-bold uppercase opacity-60">
                <span className="h-2 w-2 rounded-full" style={{ background: SEAT_COLORS[c.seat] }} />
                {CAT[c.cat]}
              </div>
            </div>
            <span className="text-white/40">→</span>
          </div>
        ))}
      </div>
      <div className="flex min-h-0 w-full max-w-md flex-1 flex-col items-center justify-center gap-5 px-5">
        {/* the letter, with the turn clock around it */}
        <div className="relative grid h-36 w-36 place-items-center">
          <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
            <circle cx="50" cy="50" r="45" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="6" />
            {!st.done && <circle cx="50" cy="50" r="45" fill="none" stroke={frac < 0.34 ? '#ef4444' : SEAT_COLORS[st.turn]} strokeWidth="6" strokeLinecap="round" pathLength={100} strokeDasharray={`${frac * 100} 100`} style={{ transition: 'stroke-dasharray 200ms linear' }} />}
          </svg>
          <div key={st.letter + st.k} className="grid h-24 w-24 place-items-center rounded-[26px] text-[58px] font-black" style={{ background: T.bg, color: T.ink, boxShadow: `inset 0 -5px 0 ${T.edge}, 0 18px 40px -16px rgba(0,0,0,0.7)`, animation: 'pop 480ms var(--ease-spring)' }}>
            {st.letter.toUpperCase()}
          </div>
          {!st.done && <div className="absolute -bottom-2 rounded-full bg-black/50 px-2 py-0.5 text-[12px] font-bold tabular-nums text-white">{Math.ceil(leftSec)}s</div>}
        </div>
        {myTurn ? (
          <div className="w-full" key={shake} style={{ animation: shake ? 'shake-x 360ms' : undefined }}>
            <div className="flex items-center gap-2 rounded-[18px] bg-white/95 p-1.5 pl-4 shadow-[0_14px_30px_-12px_rgba(0,0,0,0.6)] dark:bg-ink-900/95">
              <input
                autoFocus
                value={val}
                onChange={(e) => setVal(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && send()}
                placeholder={`${st.letter.toUpperCase()}…`}
                maxLength={40}
                autoCapitalize="words"
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-[18px] font-semibold outline-none"
              />
              <span className={`text-[16px] font-bold ${ok ? 'text-green-500' : 'text-amber-500'}`}>{val ? (ok ? '✓' : '?') : ''}</span>
              <button className="btn-primary !px-5" onClick={send}>
                Say it
              </button>
            </div>
            <div className="mt-2 h-4 text-center text-[12.5px] text-white/75">{problem || 'Any real name, place, animal or thing'}</div>
          </div>
        ) : (
          !st.done && <div className="text-[14px] text-white/75">{st.hearts[net.me]! <= 0 ? 'You’re out. Watch the rest!' : `${net.seats[st.turn]!.name} is thinking…`}</div>
        )}
      </div>
      {st.done && (
        <ResultPanel
          net={net}
          winners={net.seats.length === 1 ? [0] : st.winners}
          detail={`${st.chain.length} words in the chain${st.chain.length ? ` · longest: ${st.chain.reduce((a, b) => (b.word.length > a.word.length ? b : a)).word}` : ''}`}
        />
      )}
    </div>
  );
}
