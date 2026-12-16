import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { ResultPanel, TurnLine, resultText, useBot, useResult, who } from './TableKit';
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
      <span className={`absolute inset-0 grid place-items-center font-black italic drop-shadow-[0_2px_2px_rgba(0,0,0,0.45)] ${c.v === 6 || c.v === 9 ? 'underline decoration-[0.06em] underline-offset-[0.08em]' : ''}`} style={{ fontSize: w * (g.length > 1 ? 0.42 : 0.55) }}>
        {g}
      </span>
      <span className={`absolute left-[9%] top-[4%] font-black italic ${c.v === 6 || c.v === 9 ? 'underline' : ''}`} style={{ fontSize: w * 0.2 }}>
        {g}
      </span>
      <span className={`absolute bottom-[4%] right-[9%] rotate-180 font-black italic ${c.v === 6 || c.v === 9 ? 'underline' : ''}`} style={{ fontSize: w * 0.2 }}>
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

/** Where each seat sits round the table (percent of the table area). Me at the bottom, the rest on an arc. */
function seatSpots(n: number, me: number) {
  const spots: { x: number; y: number }[] = [];
  const others = Array.from({ length: n - 1 }, (_, k) => (me + 1 + k) % n);
  spots[me] = { x: 50, y: 108 };
  others.forEach((s, k) => {
    const t = (k + 1) / others.length / 1 - 0.5 / others.length;
    const a = Math.PI * (1.08 + t * 0.84);
    spots[s] = { x: 50 + Math.cos(a) * 43, y: 46 + Math.sin(a) * 36 };
  });
  return spots;
}
const DECK_AT = { x: 36, y: 50 };
const PILE_AT = { x: 62, y: 50 };

type Fly = { k: number; from: { x: number; y: number }; to: { x: number; y: number }; id?: number; delay: number; rot: number };

export default function Cards({ net }: BoardProps) {
  const logs = net.logs as Move[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const back = useSkin('cards', 'back');
  const [pickWild, setPickWild] = useState<number | null>(null);
  const n = net.seats.length;
  const spots = useMemo(() => seatSpots(n, net.me), [n, net.me]);

  // Opening: shuffle the deck, deal seven each round the table, turn the first card. Only for a new game.
  const fresh = useRef(logs.every((l) => l.length === 0));
  const [intro, setIntro] = useState<'shuffle' | 'deal' | 'flip' | null>(fresh.current ? 'shuffle' : null);
  const [dealt, setDealt] = useState(fresh.current ? 0 : 7 * n);
  useEffect(() => {
    if (!fresh.current) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    sfx('shuffle');
    timers.push(setTimeout(() => sfx('shuffle', 0.8), 600));
    timers.push(setTimeout(() => setIntro('deal'), 1300));
    for (let i = 1; i <= 7 * n; i++)
      timers.push(
        setTimeout(() => {
          setDealt(i);
          if (i % 2) sfx('card', 0.35);
        }, 1300 + i * 70),
      );
    timers.push(setTimeout(() => (setIntro('flip'), sfx('flip')), 1450 + 7 * n * 70));
    timers.push(setTimeout(() => setIntro(null), 1950 + 7 * n * 70));
    return () => timers.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const myTurn = !st.done && !intro && st.turn === net.me;
  useBot(net, st.turn, st.done || !!intro, () => botMove(st, st.turn, n), 900, `${st.drew}${!!intro}`);
  useResult(net, 'cards', st.done, st.winners, resultText(net, st.winners));

  // Cards in flight, a callout for action cards and a flash when the colour changes.
  const [flies, setFlies] = useState<Fly[]>([]);
  const [callout, setCallout] = useState<{ text: string; color: string; k: number } | null>(null);
  const [hidden, setHidden] = useState<number | null>(null); // the played card, until it lands on the pile
  const lastK = useRef(st.k);
  useEffect(() => {
    if (st.k === lastK.current) return;
    lastK.current = st.k;
    const e = st.event;
    if (!e) return;
    const k = Date.now();
    const from = spots[e.seat]!;
    if (e.kind === 'draw') {
      sfx('card');
      setFlies((f) => [...f, { k, from: DECK_AT, to: from, delay: 0, rot: 0 }]);
    } else if (e.kind === 'pass') {
      sfx('tap');
      setCallout({ text: 'PASS', color: '#64748b', k });
    } else if (e.card !== undefined) {
      const c = DECK[e.card]!;
      setHidden(e.card);
      setFlies((f) => [...f, { k, from, to: PILE_AT, id: e.card, delay: 0, rot: ((e.card! * 37) % 24) - 12 }]);
      setTimeout(() => setHidden(null), 420);
      const v = c.v;
      sfx(v === WILD4 || v === PLUS2 ? 'boom' : v === WILD ? 'power' : v === SKIP ? 'error' : v === TURN ? 'whoosh' : 'card', 0.7);
      const col = c.c === 4 ? COLS[st.colour]! : COLS[c.c]!;
      const text = v === SKIP ? 'SKIP!' : v === TURN ? 'REVERSE!' : v === PLUS2 ? '+2' : v === WILD4 ? `+4 · ${COL_NAMES[st.colour]!.toUpperCase()}` : v === WILD ? COL_NAMES[st.colour]!.toUpperCase() : '';
      if (text) setTimeout(() => setCallout({ text, color: col, k }), 350);
      if (e.n) {
        // the penalty cards fly from the deck to the next player
        const victim = st.hands.findIndex((_, i) => i !== e.seat && i === nextOf(e.seat));
        setTimeout(() => sfx('shuffle', 0.7), 250);
        if (victim >= 0) setFlies((f) => [...f, ...Array.from({ length: e.n! }, (_, i) => ({ k: k + i + 1, from: DECK_AT, to: spots[victim]!, delay: 380 + i * 110, rot: 0 }))]);
      }
    }
    if (st.hands.some((h, i) => h.length === 1 && !net.seats[i]!.left) && !st.done) {
      const who1 = st.hands.findIndex((h) => h.length === 1);
      setTimeout(() => (sfx('level'), setCallout({ text: `${who1 === net.me && !net.hotseat ? 'YOU' : net.seats[who1]!.name.toUpperCase()}: LAST CARD!`, color: '#f59e0b', k: k + 99 })), 900);
    }
  }, [st.k]); // eslint-disable-line react-hooks/exhaustive-deps
  // who comes after a seat (same rule as the replay: direction, skipping those who left)
  function nextOf(seat: number) {
    for (let j = 1; j <= n; j++) {
      const s = (seat + st.dir * j + n * 4) % n;
      if (!net.seats[s]!.left) return s;
    }
    return seat;
  }
  useEffect(() => {
    if (!flies.length) return;
    const t = setTimeout(() => setFlies((f) => f.filter((x) => Date.now() - x.k < 1800)), 2000);
    return () => clearTimeout(t);
  }, [flies]);
  useEffect(() => {
    if (!callout) return;
    const t = setTimeout(() => setCallout(null), 1100);
    return () => clearTimeout(t);
  }, [callout]);

  const top = st.discard[st.discard.length - 1]!;
  const topCard = DECK[top]!;
  const mineRaw = st.hands[net.me] ?? [];
  // Show my hand sorted by colour then value; during the deal, only the cards dealt so far.
  const dealtTo = (seat: number) => Math.min(7, Math.floor((dealt - seat + n - 1) / n) + (dealt > seat ? 0 : 0));
  const visibleCount = (seat: number) => (intro && intro !== 'flip' ? Math.max(0, Math.min(7, Math.ceil((dealt - seat) / n))) : st.hands[seat]!.length);
  void dealtTo;
  const mine = [...mineRaw].sort((a, b) => DECK[a]!.c - DECK[b]!.c || DECK[a]!.v - DECK[b]!.v).slice(0, visibleCount(net.me));
  const drawnId = st.drew ? mineRaw[mineRaw.length - 1] : undefined;
  const canPlay = (id: number) => myTurn && playable(DECK[id]!, topCard, st.colour) && (!st.drew || id === drawnId);
  const play = (id: number) => {
    if (!canPlay(id)) return;
    sfx('tap', 0.5);
    if (DECK[id]!.c === 4) return setPickWild(id);
    net.play({ p: id });
  };
  const others = net.seats.map((_, i) => i).filter((i) => i !== net.me);
  const vw = Math.min(typeof window === 'undefined' ? 400 : window.innerWidth, 560);
  const W = Math.round(Math.min(92, Math.max(56, vw * 0.2)));
  const vis = mine.length > 1 ? Math.max(0.2, Math.min(0.72, (vw - 28 - W) / (W * (mine.length - 1)))) : 1;
  const turnSpot = spots[st.turn]!;
  const colour = COLS[st.colour]!;

  return (
    <div className="absolute inset-0 flex flex-col items-center overflow-hidden" style={{ background: 'radial-gradient(ellipse at 50% 40%, #1c2a4a 0%, #101a33 55%, #070b17 100%)' }}>
      <TurnLine net={net} turn={st.turn} done={st.done || !!intro}>
        {intro ? (
          <div className="animate-pop rounded-full bg-white/10 px-4 py-1.5 text-[13.5px] font-semibold text-white backdrop-blur">{intro === 'shuffle' ? 'Shuffling…' : intro === 'deal' ? 'Dealing…' : 'First card!'}</div>
        ) : myTurn ? (
          <div className="animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold text-white shadow-[0_6px_18px_-6px_currentColor]" style={{ background: SEAT_COLORS[net.me] }}>
            {net.hotseat ? `${net.seats[net.me]!.name}: ` : ''}
            {st.drew ? 'play the card you drew, or pass' : net.hotseat ? 'match colour or symbol' : 'Your turn: match colour or symbol'}
          </div>
        ) : undefined}
      </TurnLine>
      {/* the table */}
      <div className="relative min-h-0 w-full max-w-[640px] flex-1" style={{ containerType: 'size' }}>
        {/* felt oval, tinted with the colour in play */}
        <div className="absolute inset-x-[4%] inset-y-[6%] rounded-[50%] transition-[box-shadow,background] duration-700" style={{ background: `radial-gradient(ellipse at 50% 45%, color-mix(in oklab, ${colour} 22%, #173a2c) 0%, #10291f 70%)`, boxShadow: `inset 0 0 0 6px #3b2516, inset 0 0 0 9px #6b4526, inset 0 0 60px rgba(0,0,0,0.55), 0 0 70px -10px ${colour}88` }} />
        {/* direction of play: a slowly turning ring of arrows round the centre */}
        <svg className="pointer-events-none absolute left-1/2 top-1/2 h-[58%] max-h-[260px] -translate-x-1/2 -translate-y-1/2 opacity-70" viewBox="-50 -50 100 100" style={{ aspectRatio: '1', animation: `spin 10s linear infinite ${st.dir > 0 ? 'normal' : 'reverse'}` }}>
          <circle r="44" fill="none" stroke={colour} strokeWidth="1.4" strokeDasharray="10 8" opacity="0.7" />
          {[0, 1, 2, 3].map((q) => (
            <path key={q} d="M0 -48 l4 4 l-4 4" fill="none" stroke={colour} strokeWidth="2" strokeLinecap="round" transform={`rotate(${q * 90 + (st.dir > 0 ? 8 : -8)}) ${st.dir > 0 ? '' : 'scale(-1 1)'}`} />
          ))}
        </svg>
        {/* turn spotlight */}
        {!st.done && !intro && <div className="pointer-events-none absolute h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-500" style={{ left: `${turnSpot.x}%`, top: `${Math.min(92, turnSpot.y)}%`, background: `radial-gradient(circle, ${SEAT_COLORS[st.turn]}55, transparent 70%)` }} />}
        {/* opponents round the table */}
        {others.map((i) => {
          const sp = spots[i]!;
          const count = visibleCount(i);
          const on = st.turn === i && !st.done && !intro;
          return (
            <div key={i} className={`absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-opacity ${net.seats[i]!.left ? 'opacity-30' : ''}`} style={{ left: `${sp.x}%`, top: `${sp.y}%` }}>
              <div className="relative h-[46px]" style={{ width: 26 + Math.min(8, count) * 6 }}>
                {Array.from({ length: Math.min(8, count) }, (_, j) => (
                  <div key={j} className="absolute top-0 transition-all duration-300" style={{ left: j * 6, transform: `rotate(${(j - Math.min(8, count) / 2) * 4}deg)` }}>
                    <CardBack w={30} style={back} />
                  </div>
                ))}
              </div>
              <div className={`mt-1 flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2 text-[11px] font-bold text-white transition-all duration-300 ${on ? 'scale-110 shadow-[0_0_18px_currentColor]' : ''}`} style={{ background: on ? SEAT_COLORS[i] : 'rgba(0,0,0,0.45)', color: on ? 'white' : undefined }}>
                <span className="grid h-5 w-5 place-items-center rounded-full text-[10px]" style={{ background: SEAT_COLORS[i] }}>
                  {net.seats[i]!.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[70px] truncate">{net.seats[i]!.name}</span>
                <span className="rounded-full bg-white/20 px-1.5 tabular-nums">{count}</span>
              </div>
            </div>
          );
        })}
        {/* deck */}
        <button
          onClick={() => myTurn && !st.drew && net.play('d')}
          disabled={!myTurn || st.drew}
          className="absolute -translate-x-1/2 -translate-y-1/2 transition active:scale-95"
          style={{ left: `${DECK_AT.x}%`, top: `${DECK_AT.y}%` }}
          aria-label="Draw a card"
        >
          {intro === 'shuffle' ? (
            <div className="relative" style={{ width: 62, height: 90 }}>
              {/* a riffle: two halves fan out and slot back together */}
              {Array.from({ length: 10 }, (_, j) => (
                <div key={j} className="absolute left-0 top-0" style={{ animation: `riffle 650ms ${j * 30}ms ease-in-out 2 alternate`, ['--rx' as string]: `${j % 2 ? 34 : -34}px`, ['--rr' as string]: `${j % 2 ? 14 : -14}deg` }}>
                  <CardBack w={62} style={back} />
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="absolute left-1 top-1"><CardBack w={62} style={back} /></div>
              <div className="absolute left-0.5 top-0.5"><CardBack w={62} style={back} /></div>
              <div className={myTurn && !st.drew ? 'animate-pulse' : ''} style={myTurn && !st.drew ? { filter: `drop-shadow(0 0 10px ${SEAT_COLORS[net.me]})` } : undefined}><CardBack w={62} style={back} /></div>
            </>
          )}
          <div className="mt-1 text-center text-[11px] font-semibold text-white/70">{intro ? '' : `${st.pile} left`}</div>
        </button>
        {/* discard pile */}
        <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${PILE_AT.x}%`, top: `${PILE_AT.y}%`, width: 80, height: 116 }}>
          {(intro === 'shuffle' || intro === 'deal' ? [] : st.discard.slice(-5)).map((id, i, arr) =>
            id === hidden && i === arr.length - 1 ? null : (
              <div key={`${id}-${st.discard.length - arr.length + i}`} className="absolute left-0 top-0" style={{ transform: `rotate(${((id * 37) % 24) - 12}deg)` }}>
                <div style={{ animation: intro === 'flip' ? 'card-flip 480ms ease-out both' : i === arr.length - 1 ? 'pile-land 260ms ease-out' : undefined }}>
                  <CardFace id={id} w={80} />
                </div>
              </div>
            ),
          )}
          {!intro && (
            <div className="absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white shadow transition-colors duration-500" style={{ background: colour }}>
              {COL_NAMES[st.colour]}
            </div>
          )}
        </div>
        {/* cards in flight */}
        {flies.map((f) => (
          <div key={f.k} onAnimationEnd={() => setFlies((all) => all.filter((x) => x.k !== f.k))} className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2" style={{ left: `${f.to.x}%`, top: `${f.to.y}%`, animation: `card-fly 420ms ${f.delay}ms cubic-bezier(.25,.8,.35,1) both`, ['--fx' as string]: `${f.from.x - f.to.x}cqw`, ['--fy' as string]: `${f.from.y - f.to.y}cqh`, ['--tr' as string]: `${f.rot}deg` }}>
            {f.id !== undefined ? <CardFace id={f.id} w={80} /> : <CardBack w={50} style={back} />}
          </div>
        ))}
        {/* deal: a stream of cards from the deck to each seat */}
        {intro === 'deal' && dealt > 0 && dealt <= 7 * n && (
          <div key={dealt} className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2" style={{ left: `${spots[(dealt - 1) % n]!.x}%`, top: `${Math.min(96, spots[(dealt - 1) % n]!.y)}%`, animation: 'card-fly 260ms cubic-bezier(.25,.8,.35,1) both', ['--fx' as string]: `${DECK_AT.x - spots[(dealt - 1) % n]!.x}cqw`, ['--fy' as string]: `${DECK_AT.y - Math.min(96, spots[(dealt - 1) % n]!.y)}cqh`, ['--tr' as string]: '0deg' }}>
            <CardBack w={44} style={back} />
          </div>
        )}
        {/* action callout */}
        {callout && (
          <div key={callout.k} className="pointer-events-none absolute inset-0 z-30 grid place-items-center">
            <div className="rounded-[18px] px-6 py-2 text-[clamp(26px,9vw,44px)] font-black italic tracking-tight text-white" style={{ background: callout.color, boxShadow: `0 0 0 3px rgba(255,255,255,0.9), 0 18px 50px -10px ${callout.color}`, animation: 'callout 1100ms cubic-bezier(.2,1.4,.4,1) both', textShadow: '0 3px 0 rgba(0,0,0,0.25)' }}>
              {callout.text}
            </div>
          </div>
        )}
      </div>
      {/* my hand */}
      <div className="w-full px-2 pb-3">
        <div className="mb-1 flex h-9 items-center justify-center gap-2">
          <span className="flex items-center gap-1.5 rounded-full bg-black/35 py-0.5 pl-0.5 pr-2.5 text-[12px] font-bold text-white" style={st.turn === net.me && !st.done && !intro ? { background: SEAT_COLORS[net.me], boxShadow: `0 0 16px ${SEAT_COLORS[net.me]}` } : undefined}>
            <span className="grid h-6 w-6 place-items-center rounded-full text-[11px]" style={{ background: SEAT_COLORS[net.me] }}>
              {net.seats[net.me]!.name.slice(0, 1).toUpperCase()}
            </span>
            {who(net, net.me)} · {visibleCount(net.me)}
          </span>
          {myTurn && st.drew && (
            <button className="animate-pop rounded-full bg-white px-5 py-1.5 text-[13px] font-bold text-ink-950 shadow-lg active:scale-95" onClick={() => net.play('x')}>
              Pass
            </button>
          )}
        </div>
        <div className="flex justify-center" style={{ paddingTop: 18 }}>
          {mine.map((id, i) => {
            const ok = canPlay(id);
            const mid = (mine.length - 1) / 2;
            return (
              <div key={id} className="transition-all duration-300" style={{ marginLeft: i ? -W * (1 - vis) : 0, transform: `rotate(${(i - mid) * 2.5}deg) translateY(${Math.abs(i - mid) * 2.2}px)`, zIndex: i, animation: intro === 'deal' && i === mine.length - 1 ? 'card-in 260ms ease-out both' : undefined, ['--from' as string]: '0px, -160px' }}>
                <CardFace id={id} w={W} lift={ok} dim={myTurn && !ok} onClick={ok ? () => play(id) : undefined} />
              </div>
            );
          })}
        </div>
      </div>
      {pickWild !== null && (
        <div className="absolute inset-0 z-40 grid place-items-center bg-black/55 backdrop-blur-sm" onClick={() => setPickWild(null)}>
          <div className="animate-pop rounded-[28px] bg-[#111827] p-5 text-center text-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 text-[15px] font-semibold">Choose the colour</div>
            <div className="relative grid grid-cols-2 gap-2.5">
              {COLS.map((c, i) => (
                <button key={c} className="h-20 w-28 rounded-[18px] text-[14px] font-black italic text-white shadow-lg transition hover:scale-105 active:scale-95" style={{ background: `linear-gradient(150deg, color-mix(in oklab, ${c} 75%, white), ${c})`, boxShadow: `0 10px 24px -10px ${c}` }} onClick={() => (sfx('power', 0.6), net.play({ p: pickWild, c: i }), setPickWild(null))}>
                  {COL_NAMES[i]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {st.done && <ResultPanel net={net} winners={st.winners} detail={net.seats.map((_, i) => `${who(net, i)} ${st.hands[i]!.length} left`).join(' · ')} />}
    </div>
  );
}
