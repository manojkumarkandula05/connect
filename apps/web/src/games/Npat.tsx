import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import { answersFor, isReal } from './npatWords';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, SeatPicker, useResult } from './TableKit';
import { sfx } from './audio';
import { useSkin } from './skins';

/**
 * Name Place Animal Thing. Five rounds; each round every player sends one move: their four answers.
 * A round ends when everyone has answered (60 s each; once someone finishes, the rest get 10 s more).
 */
const ROUNDS = 5;
const CATS = ['Name', 'Place', 'Animal', 'Thing'] as const;
const LETTERS = 'ABCDEFGHIJKLMNOPRSTW';
const ROUND_SEC = 60;
const AFTER_STOP_SEC = 10;
type Answers = string[];

const letterFor = (seed: number, round: number) => LETTERS[rng((seed ^ Math.imul(round + 7, 0x27d4eb2d)) >>> 0).int(0, LETTERS.length - 1)]!;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const rightLetter = (s: string, letter: string) => {
  const n = norm(s);
  return n.length >= 2 && n[0] === letter.toLowerCase() && /^[\p{L}][\p{L} '.-]*$/u.test(n);
};
/** Scores only if it starts with the letter and is a real name / place / animal / thing. */
const valid = (s: string, letter: string, cat: number) => rightLetter(s, letter) && isReal(cat, s);

/** A computer player's answers: real words, now and then a blank (people run out of time too). */
function botAnswers(letter: string) {
  return CATS.map((_, c) => {
    const pool = answersFor(c, letter);
    if (!pool.length || Math.random() < 0.18) return '';
    const w = pool[Math.floor(Math.random() * pool.length)]!;
    return c === 0 || c === 1 ? w : w.charAt(0).toUpperCase() + w.slice(1);
  });
}

function replay(seed: number, logs: Answers[][], left: boolean[]) {
  const n = logs.length;
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  let round = 0;
  while (round < ROUNDS && active.every((i) => logs[i]![round] !== undefined)) round++;
  const totals = logs.map(() => 0);
  const points: number[][][] = []; // [round][seat][cat]
  for (let r = 0; r < round; r++) {
    const letter = letterFor(seed, r);
    const pr = logs.map(() => [0, 0, 0, 0]);
    CATS.forEach((_, c) => {
      const counts = new Map<string, number>();
      for (let s = 0; s < n; s++) {
        const a = logs[s]![r]?.[c] ?? '';
        if (valid(a, letter, c)) counts.set(norm(a), (counts.get(norm(a)) ?? 0) + 1);
      }
      for (let s = 0; s < n; s++) {
        const a = logs[s]![r]?.[c] ?? '';
        if (!valid(a, letter, c)) continue;
        pr[s]![c] = n === 1 || counts.get(norm(a)) === 1 ? 10 : 5;
        totals[s]! += pr[s]![c]!;
      }
    });
    points.push(pr);
  }
  const done = round >= ROUNDS || (n > 1 && active.length <= 1);
  const top = Math.max(...active.map((i) => totals[i]!));
  const winners = done ? active.filter((i) => totals[i] === top) : [];
  const submitted = logs.map((l) => l[round] !== undefined);
  return { round, totals, points, done, winners, submitted, letter: letterFor(seed, Math.min(round, ROUNDS - 1)) };
}

function LetterWheel({ letter, k }: { letter: string; k: number }) {
  const [shown, setShown] = useState(letter);
  const [spinning, setSpinning] = useState(true);
  const tile = ({ violet: '#8b5cf6', orange: '#fb923c', blue: '#3b82f6' } as Record<string, string>)[useSkin('npat', 'accent')];
  useEffect(() => {
    setSpinning(true);
    const t = setInterval(() => (setShown(LETTERS[Math.floor(Math.random() * LETTERS.length)]!), sfx('tick', 0.4)), 60);
    const s = setTimeout(() => (clearInterval(t), setShown(letter), setSpinning(false), sfx('level')), 1100);
    return () => (clearInterval(t), clearTimeout(s));
  }, [letter, k]);
  return (
    <div
      className={`grid h-24 w-24 place-items-center rounded-[28px] bg-accent text-[56px] font-black text-ink-950 shadow-[0_14px_34px_-14px_var(--accent)] transition-transform duration-300 ${spinning ? 'scale-90' : 'scale-100'}`}
      style={{ ...(!spinning ? { animation: 'pop 420ms var(--ease-spring)' } : {}), ...(tile ? { background: tile, color: '#fff', boxShadow: `0 14px 34px -14px ${tile}` } : {}) }}
    >
      {shown}
    </div>
  );
}

export default function Npat({ net, onScore }: BoardProps) {
  const logs = net.logs as Answers[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const iSent = st.submitted[net.me];
  const [vals, setVals] = useState<string[]>(['', '', '', '']);
  const [now, setNow] = useState(Date.now());
  const started = useRef({ round: -1, at: Date.now(), stopAt: Infinity });
  const [review, setReview] = useState<number | null>(null);
  const valsRef = useRef(vals);
  valsRef.current = vals;

  useEffect(() => onScore(st.totals[net.me] ?? 0), [st.totals[net.me]]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new round: show the last round's answers first, then spin the letter.
  useEffect(() => {
    if (started.current.round === st.round) return;
    const prev = started.current.round;
    started.current = { round: st.round, at: Date.now() + (prev >= 0 ? 4500 : 0) + 1100, stopAt: Infinity };
    setVals(['', '', '', '']);
    if (prev >= 0) {
      setReview(prev);
      const t = setTimeout(() => setReview(null), 4500);
      return () => clearTimeout(t);
    }
  }, [st.round]);
  // Someone finished: everyone else gets ten more seconds.
  const othersDone = st.submitted.some((d, i) => d && i !== net.me);
  if (othersDone && started.current.stopAt === Infinity && !iSent) started.current.stopAt = Date.now() + AFTER_STOP_SEC * 1000;
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const deadline = Math.min(started.current.at + ROUND_SEC * 1000, started.current.stopAt);
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  const live = !st.done && review === null && now >= started.current.at && !iSent;
  const submit = () => {
    if (iSent || st.done) return;
    sfx('whoosh');
    net.play(valsRef.current.map((v) => v.trim().slice(0, 40)));
  };
  useEffect(() => {
    if (live && left === 0) submit();
  }, [live, left]); // eslint-disable-line react-hooks/exhaustive-deps

  // Changing the number of players before the first answer restarts the round.
  const seatCount = net.seats.length;
  const firstSeats = useRef(seatCount);
  useEffect(() => {
    if (firstSeats.current === seatCount) return;
    firstSeats.current = seatCount;
    started.current = { round: st.round, at: Date.now() + 1100, stopAt: Infinity };
    setVals(['', '', '', '']);
  }, [seatCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Computer players write their answers like people: most take a while, and they hurry once someone stops the clock.
  const subKey = st.submitted.join();
  useEffect(() => {
    if (!net.drivesBots || st.done || review !== null) return;
    const anyDone = st.submitted.some(Boolean);
    const timers: ReturnType<typeof setTimeout>[] = [];
    net.seats.forEach((seat, i) => {
      if (!seat.bot || seat.left || st.submitted[i]) return;
      const startIn = Math.max(0, started.current.at - Date.now());
      const wait = anyDone ? 2500 + Math.random() * 6000 : startIn + (24 + Math.random() * 30) * 1000;
      const round = st.round;
      timers.push(setTimeout(() => round === st.round && net.bot(i, botAnswers(letterFor(net.seed, round))), wait));
    });
    return () => timers.forEach(clearTimeout);
  }, [net.drivesBots, st.round, st.done, review, subKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const text = st.winners.length === 1 ? (st.winners[0] === net.me ? `You won · ${st.totals[net.me]} pts` : `${net.seats[st.winners[0]!]!.name} won · ${st.totals[st.winners[0]!]} pts`) : 'It’s a tie';
  useResult(net, 'npat', st.done, net.seats.length === 1 ? [0] : st.winners, text);
  const letterRound = review !== null ? review : st.round;
  const letter = letterFor(net.seed, Math.min(letterRound, ROUNDS - 1));

  return (
    <div className="absolute inset-0 flex flex-col items-center overflow-y-auto">
      {net.seats.length > 1 && <Players net={net} scores={st.totals} />}
      {net.solo && <SeatPicker net={net} max={6} min={1} />}
      <div className="flex w-full max-w-md flex-1 flex-col items-center gap-4 px-5 pb-6 pt-2">
        <div className="flex w-full items-center justify-between text-[13px] font-semibold muted">
          <span>Round {Math.min(letterRound + 1, ROUNDS)} of {ROUNDS}</span>
          {live && <span className={`tabular-nums ${left <= 10 ? 'animate-pulse text-red-500' : ''}`}>⏱ {left}s</span>}
          {net.seats.length === 1 && <span>{st.totals[0]} pts</span>}
        </div>
        {review !== null ? (
          <RoundReview net={net} logs={logs} round={review} points={st.points[review]!} letter={letterFor(net.seed, review)} />
        ) : !st.done ? (
          <>
            <LetterWheel letter={letter} k={st.round} />
            <div className="w-full space-y-2.5">
              {CATS.map((cat, c) => {
                const letterOk = rightLetter(vals[c]!, letter);
                const ok = letterOk && isReal(c, vals[c]!);
                return (
                  <label key={cat} className="flex items-center gap-3 rounded-[18px] bg-black/[0.04] px-4 py-2.5 dark:bg-white/[0.06]" style={{ animation: `rise 420ms var(--ease-spring) ${c * 60}ms both` }}>
                    <span className="w-14 shrink-0 text-[13px] font-semibold muted">{cat}</span>
                    <input
                      value={vals[c]}
                      disabled={!live}
                      onChange={(e) => setVals((v) => v.map((x, i) => (i === c ? e.target.value : x)))}
                      onKeyDown={(e) => e.key === 'Enter' && c === 3 && submit()}
                      placeholder={live ? `${letter}…` : ''}
                      maxLength={40}
                      autoCapitalize="words"
                      autoComplete="off"
                      className="min-w-0 flex-1 bg-transparent text-[16px] font-medium outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
                    />
                    {vals[c] && (
                      <span
                        title={ok ? 'Real answer' : letterOk ? `Not a ${cat.toLowerCase()} we know` : `Must start with ${letter}`}
                        className={`text-[14px] font-bold ${ok ? 'text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent' : letterOk ? 'text-amber-500' : 'text-red-500'}`}
                      >
                        {ok ? '✓' : letterOk ? '?' : '✕'}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
            {live && (() => {
              const odd = CATS.map((cat, c) => (rightLetter(vals[c]!, letter) && !isReal(c, vals[c]!) ? `“${vals[c]!.trim()}” isn’t a ${cat.toLowerCase()} we know` : '')).filter(Boolean);
              return (
                <div className={`-mt-1 w-full text-center text-[12.5px] ${odd.length ? 'text-amber-600 dark:text-amber-400' : 'muted'}`}>
                  {odd.length ? `${odd[0]}, so it won’t score` : 'Only real names, places, animals and things score'}
                </div>
              );
            })()}
            {iSent ? (
              <div className="animate-pop text-center text-[14px] muted">
                Sent! Waiting for {net.seats.filter((s, i) => !st.submitted[i] && !s.left).map((s) => s.name).join(', ') || 'the next round'}…
              </div>
            ) : (
              <button className="btn-primary w-full disabled:opacity-40" disabled={!live} onClick={submit}>
                {net.seats.length > 1 ? 'Done: stop the clock' : 'Done'}
              </button>
            )}
          </>
        ) : null}
      </div>
      {st.done && review === null && (
        <ResultPanel
          net={net}
          winners={net.seats.length === 1 ? [0] : st.winners}
          detail={net.seats.length === 1 ? `${st.totals[0]} points from ${ROUNDS} rounds` : net.seats.map((s, i) => `${s.me ? 'You' : s.name} ${st.totals[i]}`).join(' · ')}
        />
      )}
    </div>
  );
}

function RoundReview({ net, logs, round, points, letter }: { net: BoardProps['net']; logs: Answers[][]; round: number; points: number[][]; letter: string }) {
  return (
    <div className="w-full animate-pop">
      <div className="mb-3 text-center text-[15px] font-semibold">Round {round + 1} · letter {letter}</div>
      <div className="space-y-2">
        {CATS.map((cat, c) => (
          <div key={cat} className="rounded-[18px] bg-black/[0.04] p-3 dark:bg-white/[0.06]">
            <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wider muted">{cat}</div>
            <div className="space-y-1">
              {net.seats.map((s, i) => {
                const a = logs[i]?.[round]?.[c] ?? '';
                const p = points[i]?.[c] ?? 0;
                return (
                  <div key={s.id} className="flex items-center gap-2 text-[14px]">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SEAT_COLORS[i] }} />
                    <span className="w-16 shrink-0 truncate text-[12.5px] muted">{s.me ? 'You' : s.name}</span>
                    <span className={`min-w-0 flex-1 truncate font-medium ${p ? '' : 'line-through opacity-40'}`}>{a || '—'}</span>
                    <span className={`w-9 text-right font-bold tabular-nums ${p === 10 ? 'text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent' : p ? 'text-amber-500' : 'opacity-40'}`}>+{p}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
