import { useEffect, useMemo, useRef, useState } from 'react';
import { rng } from './core';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, SeatPicker, resultText, useResult } from './TableKit';
import { sfx } from './audio';
import { useSkin } from './skins';

/**
 * Sketch & Guess: everyone draws once; the others race to guess the word.
 * Every move carries its round number so devices agree on what belongs where:
 *   drawer: { r, s: stroke, c: colour, w: width } · { r, u: 1 } undo · { r, x: 1 } clear · { r, e: 1 } round over
 *   guesser: { r, g: guess, t: seconds into the round }
 * The word comes from the shared seed. Correct guesses score more the faster they are; the drawer scores for
 * every player who gets it.
 */
type Move = { r: number; s?: string; c?: number; w?: number; u?: 1; x?: 1; e?: 1; g?: string; t?: number };
const ROUND_SEC = 80;
const WORDS: [string, string][] = [
  ['apple', '🍎'], ['house', '🏠'], ['cat', '🐱'], ['sun', '☀️'], ['tree', '🌳'], ['car', '🚗'], ['fish', '🐟'], ['star', '⭐'],
  ['moon', '🌙'], ['heart', '❤️'], ['umbrella', '☂️'], ['guitar', '🎸'], ['rocket', '🚀'], ['pizza', '🍕'], ['flower', '🌸'],
  ['football', '⚽'], ['clock', '⏰'], ['key', '🔑'], ['glasses', '👓'], ['cake', '🎂'], ['sailboat', '⛵'], ['bicycle', '🚲'],
  ['banana', '🍌'], ['snowman', '⛄'], ['crown', '👑'], ['ghost', '👻'], ['bell', '🔔'], ['mushroom', '🍄'], ['cactus', '🌵'],
  ['butterfly', '🦋'], ['anchor', '⚓'], ['light bulb', '💡'], ['rainbow', '🌈'], ['dog', '🐶'], ['penguin', '🐧'], ['owl', '🦉'],
  ['turtle', '🐢'], ['octopus', '🐙'], ['snail', '🐌'], ['elephant', '🐘'], ['ice cream', '🍦'], ['carrot', '🥕'], ['cherry', '🍒'],
  ['lemon', '🍋'], ['camera', '📷'], ['scissors', '✂️'], ['envelope', '✉️'], ['trophy', '🏆'], ['hammer', '🔨'], ['lock', '🔒'],
  ['airplane', '✈️'], ['train', '🚂'], ['tent', '⛺'], ['volcano', '🌋'], ['cloud', '☁️'], ['lightning', '⚡'], ['snowflake', '❄️'],
  ['balloon', '🎈'], ['gift', '🎁'], ['candle', '🕯️'], ['headphones', '🎧'], ['robot', '🤖'], ['alien', '👽'], ['bone', '🦴'],
  ['crab', '🦀'], ['whale', '🐳'], ['frog', '🐸'], ['pineapple', '🍍'], ['watermelon', '🍉'], ['burger', '🍔'], ['donut', '🍩'],
];
const INKS = ['#1b1b1f', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#8b5a2b', '#ffffff'];
const WIDTHS = [0.008, 0.016, 0.032];
const PAPERS: Record<string, { bg: string; ink0: string; grain?: string }> = {
  white: { bg: '#ffffff', ink0: '#1b1b1f' },
  chalk: { bg: '#1f3a2e', ink0: '#f5f5f0', grain: 'rgba(255,255,255,0.04)' },
  kraft: { bg: '#d2b083', ink0: '#2b1d0e', grain: 'rgba(0,0,0,0.05)' },
};

// Points as 0–4095 per axis, two base-64 characters each: small enough to send in a move.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const enc = (pts: [number, number][]) => pts.map(([x, y]) => [x, y].map((v) => { const n = Math.max(0, Math.min(4095, Math.round(v * 4095))); return B64[n >> 6]! + B64[n & 63]!; }).join('')).join('');
function dec(s: string): [number, number][] {
  const out: [number, number][] = [];
  const v = (i: number) => ((B64.indexOf(s[i]!) << 6) | B64.indexOf(s[i + 1]!)) / 4095;
  for (let i = 0; i + 3 < s.length; i += 4) out.push([v(i), v(i + 2)]);
  return out;
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
function lev(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

function wordsFor(seed: number, n: number) {
  const R = rng(seed ^ 0x5e7c);
  const idx = WORDS.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(R.next() * (i + 1));
    [idx[i], idx[j]] = [idx[j]!, idx[i]!];
  }
  return idx.slice(0, n).map((i) => WORDS[i]!);
}

interface Stroke { pts: [number, number][]; c: number; w: number }
function replay(seed: number, logs: Move[][], left: boolean[]) {
  const n = logs.length;
  const words = wordsFor(seed, n);
  const scores = logs.map(() => 0);
  const drawers = logs.map((_, i) => i).filter((i) => !left[i] || logs[i]!.some((m) => m.e));
  let round = 0;
  const rounds: { drawer: number; strokes: Stroke[]; guessed: number[]; feed: { seat: number; text: string; ok: boolean }[]; over: boolean }[] = [];
  for (let r = 0; r < n; r++) {
    const drawer = r;
    const strokes: Stroke[] = [];
    let over = left[drawer]! && !logs[drawer]!.some((m) => m.r === r && m.e); // a player who left is skipped
    for (const m of logs[drawer]!) {
      if (m.r !== r || over) continue;
      if (m.s) strokes.push({ pts: dec(m.s), c: m.c ?? 0, w: m.w ?? 1 });
      else if (m.u) strokes.pop();
      else if (m.x) strokes.length = 0;
      else if (m.e) over = true;
    }
    const word = norm(words[r]![0]);
    const guessed: number[] = [];
    const feed: { seat: number; text: string; ok: boolean; t: number }[] = [];
    for (let s = 0; s < n; s++) {
      if (s === drawer) continue;
      for (const m of logs[s]!) {
        if (m.r !== r || typeof m.g !== 'string') continue;
        if (guessed.includes(s)) break;
        const ok = norm(m.g) === word;
        feed.push({ seat: s, text: m.g.slice(0, 40), ok, t: m.t ?? ROUND_SEC });
        if (ok) {
          guessed.push(s);
          scores[s]! += 50 + Math.round(Math.max(0, ROUND_SEC - (m.t ?? ROUND_SEC)) * 2);
          scores[drawer]! += 30;
        }
      }
    }
    feed.sort((a, b) => a.t - b.t);
    rounds.push({ drawer, strokes, guessed, feed, over });
    if (!over) break;
    round = r + 1;
  }
  void drawers;
  const done = round >= n || (n > 1 && left.filter((l) => !l).length <= 1);
  let winners: number[] = [];
  if (done) {
    const best = Math.max(...scores.filter((_, i) => !left[i]));
    winners = scores.map((s, i) => (s === best && !left[i] ? i : -1)).filter((i) => i >= 0);
  }
  return { words, scores, round: Math.min(round, n - 1), cur: rounds[Math.min(round, rounds.length - 1)]!, done, winners, rounds };
}

/** A computer player draws by tracing the outlines of a picture of the word, stroke by stroke, like a person. */
function traceStrokes(emoji: string): { pts: [number, number][]; c: number }[] {
  const S = 112;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${S * 0.78}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  g.fillText(emoji, S / 2, S / 2 + S * 0.04);
  const { data } = g.getImageData(0, 0, S, S);
  const px = (x: number, y: number) => (x < 0 || y < 0 || x >= S || y >= S ? -1 : (y * S + x) * 4);
  const solid = (x: number, y: number) => { const i = px(x, y); return i >= 0 && data[i + 3]! > 110; };
  const diff = (a: number, b: number) => Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!) + Math.abs(data[a + 2]! - data[b + 2]!);
  const edge = new Uint8Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      if (!solid(x, y)) continue;
      const i = px(x, y);
      const outline = !solid(x + 1, y) || !solid(x - 1, y) || !solid(x, y + 1) || !solid(x, y - 1);
      const inner = (solid(x + 1, y) && diff(i, px(x + 1, y)) > 150) || (solid(x, y + 1) && diff(i, px(x, y + 1)) > 150);
      if (outline || inner) edge[y * S + x] = 1;
    }
  const strokes: { pts: [number, number][]; c: number }[] = [];
  const nearestInk = (i: number) => {
    let best = 0;
    let bd = 1e9;
    INKS.slice(0, 8).forEach((h, k) => {
      const r = parseInt(h.slice(1, 3), 16), gg = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
      const d = (r - data[i]!) ** 2 + (gg - data[i + 1]!) ** 2 + (b - data[i + 2]!) ** 2;
      if (d < bd) ((bd = d), (best = k));
    });
    return best;
  };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      if (!edge[y * S + x]) continue;
      const pts: [number, number][] = [];
      let cx = x, cy = y;
      const c = nearestInk(px(x, y));
      for (let guard = 0; guard < 600; guard++) {
        edge[cy * S + cx] = 0;
        pts.push([cx, cy]);
        let found = false;
        for (const r of [1, 2])
          for (let dy = -r; dy <= r && !found; dy++)
            for (let dx = -r; dx <= r && !found; dx++) {
              const nx = cx + dx, ny = cy + dy;
              if (nx >= 0 && ny >= 0 && nx < S && ny < S && edge[ny * S + nx]) ((cx = nx), (cy = ny), (found = true));
            }
        if (!found) break;
      }
      if (pts.length >= 6) strokes.push({ pts: pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1).map(([a, b]) => [0.06 + (a / S) * 0.88, 0.06 + (b / S) * 0.88]), c });
    }
  // long outlines first, like a person blocking in the shape, then details
  return strokes.sort((a, b) => b.pts.length - a.pts.length).slice(0, 34);
}

export default function Sketch({ net }: BoardProps) {
  const logs = net.logs as Move[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const paper = PAPERS[useSkin('sketch', 'paper')] ?? PAPERS.white!;
  const { cur, round } = st;
  const word = st.words[round]![0];
  const drawing = cur.drawer === net.me && !st.done;
  const iGuessed = cur.guessed.includes(net.me);

  // Round clock: starts when this device sees the round begin.
  const started = useRef({ round: -1, at: 0 });
  if (started.current.round !== round) started.current = { round, at: Date.now() };
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const elapsed = Math.min(ROUND_SEC, (now - started.current.at) / 1000);
  const leftSec = Math.ceil(ROUND_SEC - elapsed);
  const active = net.seats.map((s, i) => (!s.left && i !== cur.drawer ? i : -1)).filter((i) => i >= 0);
  const allGuessed = active.length > 0 && active.every((i) => cur.guessed.includes(i));

  // The drawer's device ends the round (time up, or everyone got it). Computer drawers: the bot driver.
  const drawerBot = net.seats[cur.drawer]?.bot;
  const endsRound = !st.done && !cur.over && (drawing || (drawerBot && net.drivesBots));
  const sentEnd = useRef(-1);
  useEffect(() => {
    if (!endsRound || sentEnd.current === round) return;
    if (elapsed >= ROUND_SEC || allGuessed) {
      sentEnd.current = round;
      const m = { r: round, e: 1 as const };
      setTimeout(() => (drawing ? net.play(m) : net.bot(cur.drawer, m)), allGuessed ? 1200 : 0);
    }
  }, [endsRound, elapsed >= ROUND_SEC, allGuessed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Computer players: draw (tracing), and guess like people do (wrong a few times, faster with more drawn).
  const botPlan = useRef<{ round: number; strokes: { pts: [number, number][]; c: number }[]; next: number; know: Record<number, number>; tries: Record<number, number> } | null>(null);
  const latest = useRef({ net, st, cur, round, word, drawerBot });
  latest.current = { net, st, cur, round, word, drawerBot };
  useEffect(() => {
    if (!net.drivesBots || st.done) return;
    const t = setInterval(() => {
      const { net, st, cur, round, word, drawerBot } = latest.current;
      if (st.done) return;
      const el = (Date.now() - started.current.at) / 1000;
      if (!botPlan.current || botPlan.current.round !== round) {
        const know: Record<number, number> = {};
        net.seats.forEach((s, i) => s.bot && i !== cur.drawer && (know[i] = 14 + Math.random() * 50));
        botPlan.current = { round, strokes: drawerBot ? traceStrokes(st.words[round]![1]) : [], next: 0, know, tries: {} };
      }
      const P = botPlan.current;
      if (cur.over) return;
      if (drawerBot && P.next < P.strokes.length && el > 1.5 + P.next * 0.9 + Math.random() * 0.3) {
        const s = P.strokes[P.next++]!;
        net.bot(cur.drawer, { r: round, s: enc(s.pts), c: s.c, w: 1 });
        sfx('draw', 0.25);
      }
      const drawn = cur.strokes.length;
      for (const [k, at] of Object.entries(P.know)) {
        const seat = +k;
        if (cur.guessed.includes(seat) || net.seats[seat]?.left) continue;
        const ready = el > at && drawn >= 3;
        if (ready && Math.random() < 0.5) {
          net.bot(seat, { r: round, g: word, t: Math.round(el) });
          delete P.know[seat];
        } else if (drawn >= 2 && Math.random() < 0.05 && (P.tries[seat] ?? 0) < 4) {
          P.tries[seat] = (P.tries[seat] ?? 0) + 1;
          const wrong = WORDS[Math.floor(Math.random() * WORDS.length)]![0];
          if (norm(wrong) !== norm(word)) net.bot(seat, { r: round, g: wrong, t: Math.round(el) });
        }
      }
    }, 450);
    return () => clearInterval(t);
  }, [net.drivesBots, st.done]); // eslint-disable-line react-hooks/exhaustive-deps

  // sounds
  const prev = useRef({ guessed: cur.guessed.length, feed: cur.feed.length, round });
  useEffect(() => {
    const p = prev.current;
    if (p.round !== round) sfx('level');
    else {
      if (cur.guessed.length > p.guessed) sfx('match');
      else if (cur.feed.length > p.feed) sfx('pop', 0.4);
    }
    prev.current = { guessed: cur.guessed.length, feed: cur.feed.length, round };
  });
  useEffect(() => {
    if (leftSec <= 10 && leftSec > 0 && !cur.over) sfx('tick', 0.4);
  }, [leftSec]); // eslint-disable-line react-hooks/exhaustive-deps
  useResult(net, 'sketch', st.done, st.winners, resultText(net, st.winners));

  // Hint: letters appear as time passes.
  const hint = useMemo(() => {
    const letters = word.split('');
    const order = letters.map((_, i) => i).filter((i) => letters[i] !== ' ').sort((a, b) => ((a * 7919 + round) % 13) - ((b * 7919 + round) % 13));
    const show = Math.floor((elapsed / ROUND_SEC) * Math.max(0, order.length - 2) * 0.9);
    const shown = new Set(order.slice(0, show));
    return letters.map((ch, i) => (ch === ' ' ? '  ' : shown.has(i) ? ch : '_')).join(' ');
  }, [word, round, Math.floor(elapsed / 6)]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- drawing surface ----------
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [ink, setInk] = useState(0);
  const [width, setWidth] = useState(1);
  const live = useRef<[number, number][] | null>(null);
  const render = () => {
    const c = canvas.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const S = c.width;
    g.fillStyle = paper.bg;
    g.fillRect(0, 0, S, S);
    if (paper.grain) {
      g.fillStyle = paper.grain;
      for (let i = 0; i < 300; i++) g.fillRect(((i * 73) % 997) / 997 * S, ((i * 151) % 991) / 991 * S, 2, 2);
    }
    const line = (s: Stroke) => {
      const col = s.c === 0 ? paper.ink0 : s.c === 8 ? paper.bg : INKS[s.c]!;
      g.strokeStyle = col;
      g.fillStyle = col;
      g.lineWidth = WIDTHS[s.w]! * S;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const p = s.pts;
      if (p.length === 1) {
        g.beginPath();
        g.arc(p[0]![0] * S, p[0]![1] * S, g.lineWidth / 2, 0, Math.PI * 2);
        g.fill();
        return;
      }
      g.beginPath();
      g.moveTo(p[0]![0] * S, p[0]![1] * S);
      for (let i = 1; i < p.length - 1; i++) {
        const mx = ((p[i]![0] + p[i + 1]![0]) / 2) * S;
        const my = ((p[i]![1] + p[i + 1]![1]) / 2) * S;
        g.quadraticCurveTo(p[i]![0] * S, p[i]![1] * S, mx, my);
      }
      g.lineTo(p[p.length - 1]![0] * S, p[p.length - 1]![1] * S);
      g.stroke();
    };
    cur.strokes.forEach(line);
    if (live.current) line({ pts: live.current, c: ink, w: width });
  };
  useEffect(() => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w) return;
    const fit = () => {
      const size = Math.min(w.clientWidth, w.clientHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.style.width = c.style.height = `${size}px`;
      c.width = c.height = Math.round(size * dpr);
      render();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(w);
    return () => ro.disconnect();
  });
  const pt = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
  };
  const canDraw = drawing && !cur.over && elapsed < ROUND_SEC;
  const down = (e: React.PointerEvent) => {
    if (!canDraw) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    live.current = [pt(e)];
    render();
  };
  const move = (e: React.PointerEvent) => {
    if (!live.current) return;
    const p = pt(e);
    const last = live.current[live.current.length - 1]!;
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.004) return;
    live.current.push(p);
    render();
  };
  const up = () => {
    if (!live.current) return;
    const pts = live.current;
    live.current = null;
    // keep it light: at most 120 points per stroke
    const step = Math.ceil(pts.length / 120);
    const slim = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    net.play({ r: round, s: enc(slim), c: ink, w: width });
    sfx('draw', 0.3);
  };

  // ---------- guessing ----------
  const [guess, setGuess] = useState('');
  const [close, setClose] = useState(false);
  useEffect(() => setGuess(''), [round]);
  const sendGuess = () => {
    const g = guess.trim();
    if (!g || drawing || iGuessed || cur.over) return;
    const d = lev(norm(g), norm(word));
    setClose(d === 1 && norm(word).length > 3);
    net.play({ r: round, g: g.slice(0, 40), t: Math.round(elapsed) });
    setGuess('');
  };
  const feedRef = useRef<HTMLDivElement>(null);
  useEffect(() => void feedRef.current?.scrollTo({ top: 1e6, behavior: 'smooth' }), [cur.feed.length]);

  const drawerName = cur.drawer === net.me ? 'You' : net.seats[cur.drawer]!.name;
  return (
    <div className="absolute inset-0 flex flex-col items-center overflow-hidden bg-[radial-gradient(circle_at_50%_0%,#2a2350,#0e0b1c)] text-white">
      <Players net={net} turn={st.done ? undefined : cur.drawer} scores={st.scores} label={(i) => (i === cur.drawer ? '✏️' : cur.guessed.includes(i) ? '✓' : '')} />
      {net.solo && <div className="h-8 shrink-0"><SeatPicker net={net} max={6} /></div>}
      {/* word / hint + clock */}
      <div className="flex w-full max-w-md items-center gap-3 px-4 py-2">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[14px] font-bold tabular-nums" style={{ background: `conic-gradient(${leftSec <= 10 ? '#ef4444' : SEAT_COLORS[cur.drawer]} ${(1 - elapsed / ROUND_SEC) * 360}deg, rgba(255,255,255,0.12) 0)` }}>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[#15122a]">{cur.over ? '✓' : leftSec}</span>
        </div>
        <div className="min-w-0 flex-1 text-center">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-white/55">
            Round {round + 1}/{net.seats.length} · {drawerName} {drawing ? 'draw' : 'is drawing'}
          </div>
          <div className="truncate font-mono text-[20px] font-bold tracking-[0.12em]">{drawing || iGuessed || cur.over ? word.toUpperCase() : hint.toUpperCase()}</div>
        </div>
        <div className="w-11 text-right text-[11px] text-white/55">{word.replace(/ /g, '').length} letters</div>
      </div>
      {/* canvas */}
      <div ref={wrap} className="relative flex min-h-0 w-full flex-1 items-center justify-center px-3">
        <canvas ref={canvas} className={`touch-none rounded-[18px] shadow-[0_24px_50px_-20px_rgba(0,0,0,0.8)] ${canDraw ? 'cursor-crosshair' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        {cur.over && !st.done && (
          <div className="absolute animate-pop rounded-[18px] bg-black/70 px-5 py-3 text-center backdrop-blur">
            <div className="text-[12px] text-white/60">The word was</div>
            <div className="text-[22px] font-extrabold">{word}</div>
          </div>
        )}
      </div>
      {drawing ? (
        <>
        <div className="flex h-5 w-full max-w-md items-center justify-center gap-3 overflow-hidden px-3 pt-1 text-[12.5px]">
          {cur.feed.slice(-2).map((f, i) => (
            <span key={`${cur.feed.length}-${i}`} className={`animate-pop truncate ${f.ok ? 'font-semibold text-green-400' : 'text-white/75'}`}>
              <span style={{ color: SEAT_COLORS[f.seat] }}>{net.seats[f.seat]!.name}</span>: {f.ok ? 'got it! ✓' : f.text}
            </span>
          ))}
        </div>
        <div className="flex w-full max-w-md flex-wrap items-center justify-center gap-1.5 px-3 py-2">
          {INKS.map((c, i) => (
            <button key={c} aria-label={i === 8 ? 'Eraser' : `Colour ${i + 1}`} onClick={() => setInk(i)} className="grid h-8 w-8 place-items-center rounded-full transition" style={{ background: i === 8 ? paper.bg : i === 0 ? paper.ink0 : c, boxShadow: ink === i ? '0 0 0 3px #fff, 0 0 12px rgba(255,255,255,0.6)' : '0 0 0 1px rgba(255,255,255,0.3)', transform: ink === i ? 'scale(1.1)' : undefined }}>
              {i === 8 && <span className="text-[13px]">🧽</span>}
            </button>
          ))}
          <span className="mx-1 h-6 w-px bg-white/20" />
          {WIDTHS.map((_, i) => (
            <button key={i} aria-label={`Brush ${i + 1}`} onClick={() => setWidth(i)} className={`grid h-8 w-8 place-items-center rounded-full ${width === i ? 'bg-white/25' : 'bg-white/8'}`}>
              <span className="rounded-full bg-white" style={{ width: 4 + i * 5, height: 4 + i * 5 }} />
            </button>
          ))}
          <button className="h-8 rounded-full bg-white/10 px-3 text-[12px] font-semibold" onClick={() => canDraw && net.play({ r: round, u: 1 })}>
            ↶ Undo
          </button>
          <button className="h-8 rounded-full bg-white/10 px-3 text-[12px] font-semibold" onClick={() => canDraw && net.play({ r: round, x: 1 })}>
            Clear
          </button>
        </div>
        </>
      ) : (
        <div className="w-full max-w-md px-3 pb-3 pt-1">
          <div ref={feedRef} className="no-scrollbar mb-2 flex h-[64px] flex-col gap-1 overflow-y-auto text-[13px]">
            {cur.feed.map((f, i) => (
              <div key={i} className={`animate-pop ${f.ok ? 'font-semibold text-green-400' : 'text-white/80'}`}>
                <span style={{ color: SEAT_COLORS[f.seat] }}>{f.seat === net.me ? 'You' : net.seats[f.seat]!.name}</span>: {f.ok ? (f.seat === net.me ? `got it! ${word}` : 'guessed it! ✓') : f.text}
              </div>
            ))}
            {close && !iGuessed && <div className="text-amber-300">So close!</div>}
          </div>
          {!st.done && (
            <div className="flex items-center gap-2 rounded-[16px] bg-white/95 p-1.5 pl-4 text-ink-900 dark:bg-ink-900/95 dark:text-white">
              <input value={guess} onChange={(e) => setGuess(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendGuess()} disabled={iGuessed || cur.over} placeholder={iGuessed ? 'You got it! Wait for the others' : 'Type your guess'} maxLength={40} autoComplete="off" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
              <button className="btn-primary !px-4" onClick={sendGuess} disabled={iGuessed || cur.over}>
                Guess
              </button>
            </div>
          )}
        </div>
      )}
      {st.done && <ResultPanel net={net} winners={st.winners} detail={net.seats.map((s, i) => `${s.me ? 'You' : s.name} ${st.scores[i]}`).join(' · ')} />}
    </div>
  );
}
