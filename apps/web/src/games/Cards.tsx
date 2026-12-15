import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, SeatPicker, TurnLine, resultText, useBot, useResult } from './TableKit';
import { sfx } from './audio';
import { useSkin } from './skins';

/**
 * Colour Clash: match the top card by colour or symbol, first to empty their hand wins.
 * 108 cards: per colour one 0, two each of 1–9, Skip, Turn and +2; four Wild and four Wild +4.
 * The deck order comes from the shared seed, so every device deals the same game.
 * Moves: { p: card, c?: colour } plays a card; 'd' draws; 'x' passes after drawing.
 */
type Move = { p: number; c?: number } | 'd' | 'x';
const SKIP = 10;
const TURN = 11;
const PLUS2 = 12;
const WILD = 13;
const WILD4 = 14;
const COLS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6'];
const COL_NAMES = ['Red', 'Gold', 'Green', 'Blue'];

interface Card { c: number; v: number }
const DECK: Card[] = (() => {
  const d: Card[] = [];
  for (let c = 0; c < 4; c++) {
    d.push({ c, v: 0 });
    for (let v = 1; v <= 12; v++) d.push({ c, v }, { c, v });
  }
  for (let i = 0; i < 4; i++) d.push({ c: 4, v: WILD }, { c: 4, v: WILD4 });
  return d;
})();

function shuffled(ids: number[], seed: number) {
  const R = rng(seed);
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(R.next() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const playable = (card: Card, top: Card, colour: number) => card.c === 4 || card.c === colour || card.v === top.v;

function replay(seed: number, logs: Move[][], left: boolean[]) {
  const n = logs.length;
  let pile = shuffled(DECK.map((_, i) => i), seed ^ 0xc0ffee);
  const hands: number[][] = logs.map(() => []);
  for (let r = 0; r < 7; r++) for (let s = 0; s < n; s++) hands[s]!.push(pile.pop()!);
  // first face-up card: never a Wild +4
  let first = pile.findIndex((id) => DECK[id]!.v !== WILD4);
  const discard = [pile.splice(first, 1)[0]!];
  let colour = DECK[discard[0]!]!.c === 4 ? 0 : DECK[discard[0]!]!.c;
  let dir = 1;
  let turn = 0;
  let drew = false; // the current player has drawn and may now play that card or pass
  let reshuffles = 0;
  const used = logs.map(() => 0);
  let event: { seat: number; kind: 'play' | 'draw' | 'pass' | 'penalty'; card?: number; n?: number } | null = null;
  let k = 0;
  const live = (s: number) => !left[s] && hands[s]!.length > 0;
  const step = (t: number, by = 1) => {
    let s = t;
    for (let i = 0; i < by; i++) {
      for (let j = 0; j < n; j++) {
        s = (s + dir + n) % n;
        if (!left[s]) break;
      }
    }
    return s;
  };
  const draw = (s: number, count: number) => {
    for (let i = 0; i < count; i++) {
      if (!pile.length) {
        const top = discard.pop()!;
        pile = shuffled(discard.splice(0), seed ^ (++reshuffles * 7919));
        discard.push(top);
        if (!pile.length) return;
      }
      hands[s]!.push(pile.pop()!);
    }
  };
  if (left[0]) turn = step(0);
  let winner = -1;
  for (let g = 0; g < 4000 && winner < 0; g++) {
    const m = logs[turn]?.[used[turn]!];
    if (m === undefined) break;
    const hand = hands[turn]!;
    const top = DECK[discard[discard.length - 1]!]!;
    if (m === 'd') {
      if (drew) break;
      draw(turn, 1);
      const got = hand[hand.length - 1]!;
      used[turn]!++;
      k++;
      event = { seat: turn, kind: 'draw', n: 1 };
      if (got !== undefined && playable(DECK[got]!, top, colour)) drew = true;
      else turn = step(turn);
      continue;
    }
    if (m === 'x') {
      if (!drew) break;
      used[turn]!++;
      k++;
      drew = false;
      event = { seat: turn, kind: 'pass' };
      turn = step(turn);
      continue;
    }
    const at = hand.indexOf(m.p);
    if (at < 0) break;
    const card = DECK[m.p]!;
    if (!playable(card, top, colour)) break;
    if (drew && m.p !== hand[hand.length - 1]) break; // after drawing, only the drawn card may be played
    used[turn]!++;
    k++;
    drew = false;
    hand.splice(at, 1);
    discard.push(m.p);
    colour = card.c === 4 ? Math.max(0, Math.min(3, m.c ?? 0)) : card.c;
    event = { seat: turn, kind: 'play', card: m.p };
    if (!hand.length) {
      winner = turn;
      break;
    }
    const active = logs.map((_, i) => i).filter((i) => !left[i]).length;
    if (card.v === TURN) {
      dir = -dir;
      turn = active === 2 ? turn : step(turn);
      if (active !== 2) continue;
      continue;
    }
    if (card.v === SKIP) {
      turn = step(turn, 2);
      continue;
    }
    if (card.v === PLUS2 || card.v === WILD4) {
      const victim = step(turn);
      draw(victim, card.v === PLUS2 ? 2 : 4);
      event = { seat: turn, kind: 'play', card: m.p, n: card.v === PLUS2 ? 2 : 4 };
      turn = step(turn, 2);
      continue;
    }
    turn = step(turn);
  }
  void live;
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  const done = winner >= 0 || (n > 1 && active.length <= 1);
  const winners = winner >= 0 ? [winner] : done ? active : [];
  return { hands, discard, colour, dir, turn, drew, done, winners, event, k, pile: pile.length };
}

/** A computer player's choice, like a decent human: save wilds, punish a player about to win. */
function botMove(st: ReturnType<typeof replay>, seat: number, n: number): Move {
  const hand = st.hands[seat]!;
  const top = DECK[st.discard[st.discard.length - 1]!]!;
  const options = (st.drew ? [hand[hand.length - 1]!] : hand).filter((id) => playable(DECK[id]!, top, st.colour));
  if (!options.length) return st.drew ? 'x' : 'd';
  const nextSeat = (seat + st.dir + n) % n;
  const danger = (st.hands[nextSeat]?.length ?? 9) <= 2;
  const score = (id: number) => {
    const c = DECK[id]!;
    let s = Math.random() * 2;
    if (c.c === 4) s -= hand.length > 3 ? 8 : 0;
    if (danger && (c.v === PLUS2 || c.v === WILD4 || c.v === SKIP)) s += 12;
    if (c.v >= SKIP && c.v <= PLUS2) s += 3;
    s += c.c === st.colour ? 2 : 0;
    s += c.v <= 9 ? c.v * 0.3 : 0;
    return s;
  };
  const pick = options.reduce((a, b) => (score(b) > score(a) ? b : a));
  if (DECK[pick]!.c === 4) {
    const counts = [0, 0, 0, 0];
    for (const id of hand) if (id !== pick && DECK[id]!.c < 4) counts[DECK[id]!.c]!++;
    return { p: pick, c: counts.indexOf(Math.max(...counts)) };
  }
  return { p: pick };
}

const BACKS: Record<string, { bg: string; mark: string }> = {
  midnight: { bg: 'linear-gradient(145deg,#232b52,#11152b)', mark: '#d4a542' },
  crimson: { bg: 'linear-gradient(145deg,#a3142f,#5c0716)', mark: '#ffffff' },
  mint: { bg: 'linear-gradient(145deg,#14968a,#0b4f49)', mark: '#ccfbf1' },
  holo: { bg: 'linear-gradient(135deg,#ff2bd6,#7b5cff 40%,#19e3ff 70%,#b6ff3b)', mark: '#ffffff' },
};

function glyph(v: number) {
  if (v <= 9) return String(v);
  return v === SKIP ? '⊘' : v === TURN ? '⇆' : v === PLUS2 ? '+2' : v === WILD ? '✦' : '+4';
}

function CardFace({ id, w, lift, dim, onClick }: { id: number; w: number; lift?: boolean; dim?: boolean; onClick?: () => void }) {
  const c = DECK[id]!;
  const wild = c.c === 4;
  const col = wild ? '#1b1b22' : COLS[c.c]!;
  const g = glyph(c.v);
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className="relative shrink-0 overflow-hidden rounded-[12%/8.5%] text-white transition-all duration-200"
      style={{
        width: w,
        height: w * 1.45,
        background: wild ? 'conic-gradient(from 45deg,#ef4444 0 25%,#f59e0b 0 50%,#22c55e 0 75%,#3b82f6 0)' : `linear-gradient(150deg, color-mix(in oklab, ${col} 80%, white), ${col} 45%, color-mix(in oklab, ${col} 70%, black))`,
        boxShadow: lift ? `0 14px 26px -8px rgba(0,0,0,0.55), 0 0 0 2px rgba(255,255,255,0.95), 0 0 18px ${wild ? '#fff' : col}` : '0 6px 14px -6px rgba(0,0,0,0.55), 0 0 0 2px rgba(255,255,255,0.92)',
        transform: lift ? 'translateY(-14%)' : undefined,
        filter: dim ? 'saturate(0.35) brightness(0.7)' : undefined,
      }}
    >
      {/* a slanted panel with the symbol: this game's own look */}
      <span className="absolute inset-[9%] rounded-[14%] border-2 border-white/80" style={{ background: wild ? 'rgba(20,20,28,0.82)' : 'rgba(255,255,255,0.16)', transform: 'skewY(-8deg)' }} />
      <span className="absolute inset-0 grid place-items-center font-black italic drop-shadow-[0_2px_2px_rgba(0,0,0,0.45)]" style={{ fontSize: w * (g.length > 1 ? 0.42 : 0.55) }}>
        {g}
      </span>
      <span className="absolute left-[9%] top-[4%] font-black italic" style={{ fontSize: w * 0.2 }}>
        {g}
      </span>
      <span className="absolute bottom-[4%] right-[9%] rotate-180 font-black italic" style={{ fontSize: w * 0.2 }}>
        {g}
      </span>
      <span className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,transparent_35%,rgba(255,255,255,0.35)_48%,transparent_60%)]" />
    </button>
  );
}

function CardBack({ w, style }: { w: number; style: string }) {
  const b = BACKS[style] ?? BACKS.midnight!;
  return (
    <div className="relative shrink-0 overflow-hidden rounded-[12%/8.5%]" style={{ width: w, height: w * 1.45, background: b.bg, boxShadow: '0 6px 14px -6px rgba(0,0,0,0.55), 0 0 0 2px rgba(255,255,255,0.9)' }}>
      <span className="absolute inset-[12%] rounded-[16%] border-2" style={{ borderColor: b.mark, opacity: 0.7 }} />
      <span className="absolute inset-0 grid place-items-center font-black italic" style={{ color: b.mark, fontSize: w * 0.22, transform: 'rotate(-28deg)' }}>
        CLASH
      </span>
    </div>
  );
}

export default function Cards({ net }: BoardProps) {
  const logs = net.logs as Move[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const back = useSkin('cards', 'back');
  const [pickWild, setPickWild] = useState<number | null>(null);
  const myTurn = !st.done && st.turn === net.me;
  const n = net.seats.length;
  useBot(net, st.turn, st.done, () => botMove(st, st.turn, n), 900, st.drew);
  useResult(net, 'cards', st.done, st.winners, resultText(net, st.winners));

  // sounds for what just happened
  const lastK = useRef(st.k);
  useEffect(() => {
    if (st.k === lastK.current) return;
    lastK.current = st.k;
    const e = st.event;
    if (!e) return;
    if (e.kind === 'draw') sfx('card');
    else if (e.kind === 'pass') sfx('tap');
    else if (e.card !== undefined) {
      const v = DECK[e.card]!.v;
      sfx(v === WILD4 || v === PLUS2 ? 'boom' : v === WILD ? 'power' : v === SKIP ? 'error' : v === TURN ? 'whoosh' : 'card', 0.7);
      if (e.n) setTimeout(() => sfx('shuffle', 0.7), 250);
    }
    if (st.hands[net.me]!.length === 1 && !st.done) setTimeout(() => sfx('level'), 300);
  }, [st.k]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void sfx('shuffle'), []);

  const top = st.discard[st.discard.length - 1]!;
  const topCard = DECK[top]!;
  const mine = st.hands[net.me] ?? [];
  const canPlay = (id: number) => myTurn && playable(DECK[id]!, topCard, st.colour) && (!st.drew || id === mine[mine.length - 1]);
  const play = (id: number) => {
    if (!canPlay(id)) return;
    if (DECK[id]!.c === 4) return setPickWild(id);
    net.play({ p: id });
  };
  const others = net.seats.map((_, i) => i).filter((i) => i !== net.me);
  const vw = Math.min(typeof window === 'undefined' ? 400 : window.innerWidth, 560);
  const W = Math.round(Math.min(96, Math.max(58, vw * 0.21)));
  // how much of each card shows: as much as fits the width, at most three quarters
  const vis = mine.length > 1 ? Math.max(0.22, Math.min(0.78, (vw - 28 - W) / (W * (mine.length - 1)))) : 1;
  const lastPlayer = st.event?.kind === 'play' ? st.event.seat : -1;

  return (
    <div className="absolute inset-0 flex flex-col items-center overflow-hidden" style={{ background: 'radial-gradient(ellipse at 50% 45%, #1f6f4a 0%, #134a31 55%, #0b2b1d 100%)' }}>
      <Players net={net} turn={st.done ? undefined : st.turn} scores={st.hands.map((h) => h.length)} label={() => '🂠'} />
      {net.solo && <div className="h-8 shrink-0"><SeatPicker net={net} max={4} /></div>}
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {myTurn ? (
          <div className="animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold text-white" style={{ background: SEAT_COLORS[net.me] }}>
            {st.drew ? 'Play the card you drew, or pass' : 'Your turn: match colour or symbol'}
          </div>
        ) : undefined}
      </TurnLine>
      {/* opponents */}
      <div className="flex w-full justify-around px-3 pt-1">
        {others.map((i) => (
          <div key={i} className={`flex flex-col items-center gap-1 transition-opacity ${net.seats[i]!.left ? 'opacity-30' : ''}`}>
            <div className="relative h-[54px]" style={{ width: 30 + Math.min(10, st.hands[i]!.length) * 7 }}>
              {st.hands[i]!.slice(0, 10).map((_, j) => (
                <div key={j} className="absolute top-0 transition-all duration-300" style={{ left: j * 7, transform: `rotate(${(j - 4.5) * 3}deg)` }}>
                  <CardBack w={34} style={back} />
                </div>
              ))}
            </div>
            <div className={`rounded-full px-2 py-0.5 text-[11px] font-bold text-white ${st.turn === i && !st.done ? 'animate-pulse' : ''}`} style={{ background: SEAT_COLORS[i] }}>
              {net.seats[i]!.name} · {st.hands[i]!.length}
              {st.hands[i]!.length === 1 ? ' · LAST!' : ''}
            </div>
          </div>
        ))}
      </div>
      {/* table */}
      <div className="relative flex min-h-0 w-full flex-1 items-center justify-center gap-6">
        <div className="pointer-events-none absolute h-[190px] w-[190px] rounded-full border-[3px] border-dashed opacity-60" style={{ borderColor: COLS[st.colour], animation: `spin 9s linear infinite ${st.dir > 0 ? "normal" : "reverse"}`, boxShadow: `0 0 40px ${COLS[st.colour]}55` }} />
        <button
          onClick={() => myTurn && !st.drew && net.play('d')}
          disabled={!myTurn || st.drew}
          className="relative transition active:scale-95"
          aria-label="Draw a card"
        >
          <div className="absolute left-1 top-1"><CardBack w={64} style={back} /></div>
          <div className="absolute left-0.5 top-0.5"><CardBack w={64} style={back} /></div>
          <div className={myTurn && !st.drew ? 'animate-pulse' : ''}><CardBack w={64} style={back} /></div>
          <div className="mt-1 text-center text-[11px] font-semibold text-white/70">{st.pile} left</div>
        </button>
        <div className="relative" style={{ width: 84, height: 122 }}>
          {st.discard.slice(-4).map((id, i, arr) => (
            <div
              key={`${id}-${st.discard.length - arr.length + i}`}
              className="absolute left-0 top-0"
              style={{ transform: `rotate(${((id * 37) % 24) - 12}deg)`, animation: i === arr.length - 1 ? `card-in 420ms cubic-bezier(.2,.9,.3,1.2) both` : undefined, ['--from' as string]: lastPlayer === net.me ? '0px, 220px' : '0px, -220px' }}
            >
              <CardFace id={id} w={84} />
            </div>
          ))}
        </div>
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 text-[12px] font-bold text-white shadow" style={{ background: COLS[st.colour] }}>
          {COL_NAMES[st.colour]} · {st.dir > 0 ? '↻' : '↺'}
        </div>
      </div>
      {/* my hand */}
      <div className="w-full px-2 pb-3">
        {myTurn && st.drew && (
          <div className="mb-2 flex justify-center">
            <button className="rounded-full bg-white/15 px-5 py-2 text-[13px] font-semibold text-white" onClick={() => net.play('x')}>
              Pass
            </button>
          </div>
        )}
        <div className="flex justify-center" style={{ paddingTop: 16 }}>
          {mine.map((id, i) => {
            const ok = canPlay(id);
            const mid = (mine.length - 1) / 2;
            return (
              <div key={id} className="transition-all duration-300" style={{ marginLeft: i ? -W * (1 - vis) : 0, transform: `rotate(${(i - mid) * 2.5}deg) translateY(${Math.abs(i - mid) * 2}px)`, zIndex: i }}>
                <CardFace id={id} w={W} lift={ok} dim={myTurn && !ok} onClick={ok ? () => play(id) : undefined} />
              </div>
            );
          })}
        </div>
      </div>
      {pickWild !== null && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-black/50 backdrop-blur-sm" onClick={() => setPickWild(null)}>
          <div className="animate-pop rounded-[24px] bg-white p-5 text-center dark:bg-ink-900" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 text-[15px] font-semibold">Choose a colour</div>
            <div className="grid grid-cols-2 gap-3">
              {COLS.map((c, i) => (
                <button key={c} className="h-16 w-24 rounded-[16px] text-[13px] font-bold text-white shadow-lg transition active:scale-95" style={{ background: c }} onClick={() => (net.play({ p: pickWild, c: i }), setPickWild(null))}>
                  {COL_NAMES[i]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {st.done && <ResultPanel net={net} winners={st.winners} detail={net.seats.map((s, i) => `${s.me ? 'You' : s.name} ${st.hands[i]!.length} left`).join(' · ')} />}
    </div>
  );
}
