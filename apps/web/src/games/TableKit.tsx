import { duckMusic, sfx, type Sfx } from './audio';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { idbKV } from '../lib/idb';
import { games } from '../lib/gameplay';
import { SEAT_COLORS, type Net } from './net';

/** Pieces every table game shares: the players strip, the turn line, computer players and the result. */

export const winsKey = (id: string) => `games.wins.${id}`;

export function Players({ net, turn, scores, label, colors = SEAT_COLORS }: { net: Net; turn?: number; scores?: (number | string)[]; label?: (seat: number) => ReactNode; colors?: string[] }) {
  return (
    <div className="no-scrollbar flex w-full shrink-0 justify-center gap-2 overflow-x-auto px-3 py-2">
      {net.seats.map((s, i) => {
        const on = turn === i;
        return (
          <div
            key={s.id}
            className={`relative flex min-w-0 shrink-0 items-center gap-2 rounded-full border-2 py-1 pl-1 pr-3 transition-all duration-300 ${on ? 'scale-105 border-current shadow-[0_6px_18px_-8px_currentColor]' : 'border-transparent bg-black/[0.04] opacity-75 dark:bg-white/[0.06]'} ${s.left ? 'opacity-35' : ''}`}
            style={{ color: colors[i % colors.length] }}
          >
            <span className={`grid h-7 w-7 place-items-center rounded-full text-[12px] font-bold text-white ${on ? 'animate-pulse' : ''}`} style={{ background: colors[i % colors.length] }}>
              {label ? label(i) : s.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="max-w-[84px] truncate text-[13px] font-semibold text-ink-900 dark:text-ink-50">{who(net, i)}</span>
            {s.bot && (
              <span title="Computer player" className="-ml-1 text-[11px] opacity-60">
                🤖
              </span>
            )}
            {scores && <span className="text-[13px] font-bold tabular-nums text-ink-900 dark:text-ink-50">{scores[i]}</span>}
          </div>
        );
      })}
    </div>
  );
}

export function TurnLine({ net, turn, done, children }: { net: Net; turn: number; done?: boolean; children?: ReactNode }) {
  const s = net.seats[turn];
  const mine = turn === net.me;
  return (
    <div className="flex h-9 shrink-0 items-center justify-center">
      {done ? null : children ? (
        children
      ) : (
        <div key={`${turn}`} className={`animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold ${mine ? 'text-white' : 'bg-black/[0.05] dark:bg-white/[0.07]'}`} style={mine ? { background: SEAT_COLORS[turn] } : undefined}>
          {mine ? (net.hotseat ? `${s?.name}’s turn` : 'Your turn') : s?.left ? `${s.name} left` : `${s?.name ?? '…'} is playing…`}
        </div>
      )}
    </div>
  );
}

/**
 * Plays for a computer seat the way a person would: a pause to think that varies from move to move
 * (now and then a long one), so the table never feels mechanical. Runs only on the device that drives bots.
 */
export function useBot(net: Net, turn: number, done: boolean, pick: () => unknown, delay = 700, key: unknown = undefined) {
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const total = net.logs.reduce((n, l) => n + l.length, 0);
  useEffect(() => {
    if (!done) net.onTurn?.(turn);
  }, [turn, done]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (done || !net.drivesBots || !net.seats[turn]?.bot) return;
    const r = Math.random();
    const wait = delay * (r < 0.15 ? 0.55 : r > 0.85 ? 2.2 + Math.random() * 1.5 : 0.8 + Math.random() * 0.9);
    const t = setTimeout(() => {
      const m = pickRef.current();
      if (m !== undefined) net.bot(turn, m);
    }, wait);
    return () => clearTimeout(t);
  }, [turn, total, done, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** When the game ends: records the result (in the chat, and my win count) once. */
export function useResult(net: Net, id: string, done: boolean, winners: number[], text: string) {
  const sent = useRef(false);
  useEffect(() => {
    if (!done || sent.current) return;
    sent.current = true;
    sfx(winners.includes(net.me) ? 'win' : 'lose');
    if (winners.includes(net.me)) setTimeout(() => sfx('cheer', 0.6), 350);
    duckMusic(true);
    if (winners.includes(net.me)) void idbKV.get<number>(winsKey(id)).then((n) => idbKV.set(winsKey(id), (n ?? 0) + 1));
    if (!net.solo) net.over({ text });
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** How to call a seat: "You" for me (unless friends share this device), otherwise their name. */
export function who(net: Net, seat: number) {
  const s = net.seats[seat];
  return s?.me && !net.hotseat ? 'You' : (s?.name ?? '');
}

export function resultText(net: Net, winners: number[]) {
  if (!winners.length) return 'It’s a draw';
  if (winners.length > 1) return `Tie: ${winners.map((w) => who(net, w)).join(' & ')}`;
  return net.hotseat || winners[0] !== net.me ? `${net.seats[winners[0]!]!.name} won` : 'You won';
}

export function ResultPanel({ net, winners, detail, extra }: { net: Net; winners: number[]; detail?: ReactNode; extra?: ReactNode }) {
  const won = net.hotseat ? winners.length > 0 : winners.includes(net.me);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 650); // let the last move land first
    return () => clearTimeout(t);
  }, []);
  if (!show) return null;
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/55 p-6 backdrop-blur-[3px] dark:bg-black/45">
      {won && <Confetti />}
      <div className="w-full max-w-xs animate-pop rounded-[26px] bg-white p-6 text-center shadow-[0_24px_60px_-20px_rgba(0,0,0,0.45)] dark:bg-ink-900">
        <div className="text-[44px] leading-none">{!winners.length ? '🤝' : won ? '🏆' : '🎯'}</div>
        <div className="mt-2 text-[21px] font-bold tracking-tight">{resultText(net, winners)}</div>
        {detail && <div className="mt-2 text-[13.5px] muted">{detail}</div>}
        {extra}
        <div className="mt-5 flex gap-2">
          <button className="btn-primary flex-1" onClick={() => net.again()}>
            {net.solo ? 'Play again' : 'Rematch'}
          </button>
          <button className="flex-1 rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10" onClick={() => games.close()}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function Confetti({ n = 60 }: { n?: number }) {
  const [bits] = useState(() =>
    Array.from({ length: n }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 0.6,
      dur: 1.6 + Math.random() * 1.4,
      size: 6 + Math.random() * 6,
      color: SEAT_COLORS[i % SEAT_COLORS.length],
      spin: Math.random() * 720 - 360,
      drift: Math.random() * 80 - 40,
    })),
  );
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {bits.map((b, i) => (
        <span
          key={i}
          className="absolute top-[-20px] block rounded-[2px]"
          style={{ left: `${b.left}%`, width: b.size, height: b.size * 0.45, background: b.color, animation: `confetti ${b.dur}s cubic-bezier(.2,.6,.4,1) ${b.delay}s forwards`, ['--spin' as string]: `${b.spin}deg`, ['--drift' as string]: `${b.drift}px` }}
        />
      ))}
    </div>
  );
}

/** Alone, in games for 3+: a small picker for how many computer players. */
export function SeatPicker({ net, max, min = 2 }: { net: Net; max: number; min?: number }) {
  if (!net.setSeats || !net.logs.every((l) => l.length === 0)) return null;
  return (
    <div className="flex items-center justify-center gap-1.5 pb-1 text-[12.5px]">
      <span className="muted">Players</span>
      {[1, 2, 3, 4, 5, 6].filter((n) => n >= min && n <= max).map((n) => (
        <button key={n} onClick={() => net.setSeats!(n)} className={`h-7 w-7 rounded-full font-semibold transition ${net.seats.length === n ? 'bg-accent text-ink-950' : 'bg-black/[0.05] dark:bg-white/[0.07]'}`}>
          {n}
        </button>
      ))}
    </div>
  );
}

/** Plays a sound whenever anyone (you, a friend or a computer player) makes a move. */
export function useMoveSound(net: Net, sound: Sfx | (() => Sfx | null)) {
  const total = net.logs.reduce((a, l) => a + l.length, 0);
  const prev = useRef(total);
  useEffect(() => {
    if (total > prev.current) {
      const s = typeof sound === 'function' ? sound() : sound;
      if (s) sfx(s);
    }
    prev.current = total;
  }, [total]); // eslint-disable-line react-hooks/exhaustive-deps
}
