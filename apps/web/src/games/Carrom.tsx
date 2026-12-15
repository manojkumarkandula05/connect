import { useEffect, useMemo, useRef, useState } from 'react';
import type { BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult } from './TableKit';
import { sfx } from './audio';
import { skin, useSkin } from './skins';

/**
 * Carrom for two. You play the white coins from the bottom line, your opponent the black from the top.
 * A move is a shot: where the striker sits on your line and the flick (velocity). Every device runs the same
 * physics (only + − × ÷ and √, fixed steps), so a shot plays out identically everywhere.
 * Pocket your own coin to shoot again. The red queen is 3 points but must be covered by one of your coins in
 * the same turn, or it goes back. Pocketing the striker is a foul: one of your coins comes back.
 * First to pocket all nine wins.
 */
type Shot = { x: number; vx: number; vy: number };
const R_COIN = 0.0215;
const R_STRIKER = 0.03;
const R_POCKET = 0.048;
const POCKETS = [[0.035, 0.035], [0.965, 0.035], [0.035, 0.965], [0.965, 0.965]] as const;
const LINE_Y = [0.835, 0.165];
const LINE_X: [number, number] = [0.22, 0.78];
const DT = 1 / 240;
const FRICTION = 0.62; // speed lost per second (units/s²)
const MAX_SPEED = 3.2;

interface Body { x: number; y: number; vx: number; vy: number; r: number; m: number; kind: 0 | 1 | 2 | 3; on: boolean } // 0 white, 1 black, 2 queen, 3 striker

function rack(): Body[] {
  const b: Body[] = [{ x: 0.5, y: 0.5, vx: 0, vy: 0, r: R_COIN, m: 1, kind: 2, on: true }];
  const ring = (n: number, d: number, off: number, kinds: (i: number) => 0 | 1) => {
    for (let i = 0; i < n; i++) {
      const a = off + (i * Math.PI * 2) / n;
      b.push({ x: 0.5 + Math.cos(a) * d, y: 0.5 + Math.sin(a) * d, vx: 0, vy: 0, r: R_COIN, m: 1, kind: kinds(i), on: true });
    }
  };
  ring(6, R_COIN * 2.02, Math.PI / 6, (i) => (i % 2 ? 1 : 0));
  ring(12, R_COIN * 4.04, 0, (i) => (i % 2 ? 0 : 1));
  return b;
}
// The rack's positions are computed once with Math.cos/sin and then frozen, so every device starts identically.
const RACK = rack().map((c) => ({ ...c, x: Math.round(c.x * 1e6) / 1e6, y: Math.round(c.y * 1e6) / 1e6 }));

/** Runs one shot to rest. `frame` (if given) sees every few steps, for the live animation. */
function simulate(coins: Body[], shot: Shot, seat: number, frame?: (bodies: Body[], hits: { wall: number; coin: number }) => void) {
  const bodies = coins.map((c) => ({ ...c }));
  const sx = Math.max(LINE_X[0], Math.min(LINE_X[1], shot.x));
  const s: Body = { x: sx, y: LINE_Y[seat]!, vx: shot.vx, vy: shot.vy, r: R_STRIKER, m: 1.6, kind: 3, on: true };
  const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy);
  if (sp > MAX_SPEED) ((s.vx *= MAX_SPEED / sp), (s.vy *= MAX_SPEED / sp));
  bodies.push(s);
  const pocketed: number[] = [];
  const hits = { wall: 0, coin: 0 };
  for (let step = 0; step < 240 * 14; step++) {
    let moving = false;
    for (const b of bodies) {
      if (!b.on) continue;
      const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (v < 0.004) {
        b.vx = 0;
        b.vy = 0;
        continue;
      }
      moving = true;
      const nv = Math.max(0, v - FRICTION * DT);
      b.vx *= nv / v;
      b.vy *= nv / v;
      b.x += b.vx * DT;
      b.y += b.vy * DT;
      // cushions
      if (b.x < b.r) ((b.x = b.r), (b.vx = -b.vx * 0.72), hits.wall++);
      if (b.x > 1 - b.r) ((b.x = 1 - b.r), (b.vx = -b.vx * 0.72), hits.wall++);
      if (b.y < b.r) ((b.y = b.r), (b.vy = -b.vy * 0.72), hits.wall++);
      if (b.y > 1 - b.r) ((b.y = 1 - b.r), (b.vy = -b.vy * 0.72), hits.wall++);
      for (const [px, py] of POCKETS) {
        const dx = b.x - px;
        const dy = b.y - py;
        if (dx * dx + dy * dy < R_POCKET * R_POCKET * 0.72) {
          b.on = false;
          b.vx = 0;
          b.vy = 0;
          pocketed.push(bodies.indexOf(b));
        }
      }
    }
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]!;
      if (!a.on) continue;
      for (let j = i + 1; j < bodies.length; j++) {
        const c = bodies[j]!;
        if (!c.on) continue;
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const rr = a.r + c.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const rel = (a.vx - c.vx) * nx + (a.vy - c.vy) * ny;
        const overlap = rr - d;
        const tm = a.m + c.m;
        a.x -= nx * overlap * (c.m / tm);
        a.y -= ny * overlap * (c.m / tm);
        c.x += nx * overlap * (a.m / tm);
        c.y += ny * overlap * (a.m / tm);
        if (rel <= 0) continue;
        const imp = ((1 + 0.9) * rel) / tm;
        a.vx -= imp * c.m * nx;
        a.vy -= imp * c.m * ny;
        c.vx += imp * a.m * nx;
        c.vy += imp * a.m * ny;
        hits.coin++;
      }
    }
    if (frame && step % 4 === 0) frame(bodies, hits);
    if (!moving) break;
  }
  return { bodies: bodies.slice(0, -1), striker: bodies[bodies.length - 1]!, pocketed: pocketed.map((i) => (i === bodies.length - 1 ? -1 : i)) };
}

function replay(logs: Shot[][], left: boolean[]) {
  let coins: Body[] = RACK.map((c) => ({ ...c }));
  const scores: [number, number] = [0, 0];
  const used = [0, 0];
  let turn = 0;
  let k = 0;
  let queenPending = -1; // seat that pocketed the queen and must cover it this turn
  let last: { seat: number; text: string } | null = null;
  const before: Body[][] = [];
  let lastShot: Shot | null = null;
  for (let g = 0; g < 600; g++) {
    if (scores[0] === 9 || scores[1] === 9) break;
    const m = logs[turn]?.[used[turn]!];
    if (m === undefined) break;
    used[turn]!++;
    before.push(coins);
    lastShot = m;
    const res = simulate(coins, m, turn);
    coins = res.bodies;
    k++;
    const mine = turn as 0 | 1;
    const got = res.pocketed.filter((i) => i >= 0);
    const own = got.filter((i) => coins[i]!.kind === mine).length;
    const theirs = got.filter((i) => coins[i]!.kind === 1 - mine).length;
    const queen = got.some((i) => coins[i]!.kind === 2);
    const foul = res.pocketed.includes(-1);
    scores[mine] += own;
    scores[(1 - mine) as 0 | 1] += theirs;
    const notes: string[] = [];
    if (own) notes.push(`+${own}`);
    if (queen) {
      queenPending = mine;
      if (!own) notes.push('queen! cover it');
    }
    if (queenPending === mine && own) {
      scores[mine] += 3;
      queenPending = -1;
      notes.push('queen covered +3');
    }
    // pocketing the queen earns one more shot to cover it
    let again = (own > 0 || (queen && queenPending === mine)) && !foul;
    if (foul) {
      notes.push('foul!');
      if (scores[mine]! > 0) {
        scores[mine]!--;
        const back = coins.find((c) => c.kind === mine && !c.on);
        if (back) Object.assign(back, { on: true, x: 0.5, y: 0.5, vx: 0, vy: 0 });
      }
    }
    if (queenPending === mine && (foul || (!queen && !own))) {
      // not covered: the queen goes back to the centre
      const q = coins.find((c) => c.kind === 2)!;
      Object.assign(q, { on: true, x: 0.5, y: 0.5 });
      queenPending = -1;
      notes.push('queen returned');
    }
    // anything returned to the centre that lands on another coin is nudged aside
    for (const c of coins) if (c.on && c.x === 0.5 && c.y === 0.5) for (const o of coins) if (o !== c && o.on && Math.hypot(o.x - 0.5, o.y - 0.5) < R_COIN * 2) c.y += R_COIN * 2.1;
    last = { seat: mine, text: notes.join(' · ') || (theirs ? `pocketed ${theirs} for the other side` : 'no coin') };
    if (!again) turn = 1 - turn;
    if (left[turn]) break;
  }
  const quit = left.findIndex((l) => l);
  const done = scores[0] === 9 || scores[1] === 9 || quit >= 0;
  const winners = quit >= 0 ? [1 - quit] : done ? [scores[0] === 9 ? 0 : 1] : [];
  return { coins, scores, turn, k, last, done, winners, before, lastShot };
}

/** Where to aim the striker so it sends a coin into a pocket (ghost-ball aiming). */
function botShot(coins: Body[], seat: number): Shot {
  const y = LINE_Y[seat]!;
  let best: { shot: Shot; score: number } | null = null;
  const targets = coins.filter((c) => c.on && (c.kind === seat || c.kind === 2));
  for (let tries = 0; tries < 28; tries++) {
    const c = targets[Math.floor(Math.random() * targets.length)] ?? coins.find((x) => x.on)!;
    const [px, py] = POCKETS[Math.floor(Math.random() * 4)]!;
    const dx = px - c.x;
    const dy = py - c.y;
    const d = Math.hypot(dx, dy);
    const gx = c.x - (dx / d) * (R_COIN + R_STRIKER);
    const gy = c.y - (dy / d) * (R_COIN + R_STRIKER);
    const x = LINE_X[0] + Math.random() * (LINE_X[1] - LINE_X[0]);
    const ax = gx - x;
    const ay = gy - y;
    const ad = Math.hypot(ax, ay);
    const power = Math.min(MAX_SPEED, 1.3 + (ad + d) * 1.6) * (0.85 + Math.random() * 0.3);
    const jitter = (Math.random() - 0.5) * 0.09; // a human hand isn’t perfect
    const ang = Math.atan2(ay, ax) + jitter;
    const shot = { x: q(x), vx: q(Math.cos(ang) * power), vy: q(Math.sin(ang) * power) };
    const res = simulate(coins, shot, seat);
    const got = res.pocketed.filter((i) => i >= 0);
    const score = got.filter((i) => coins[i]!.kind === seat).length * 10 + (got.some((i) => coins[i]!.kind === 2) ? 6 : 0) - got.filter((i) => coins[i]!.kind === 1 - seat).length * 7 - (res.pocketed.includes(-1) ? 14 : 0) + Math.random();
    if (!best || score > best.score) best = { shot, score };
  }
  return best!.shot;
}
const q = (v: number) => Math.round(v * 10000) / 10000;

const BOARD_LOOKS: Record<string, { wood: [string, string]; rail: [string, string]; ink: string }> = {
  maple: { wood: ['#f3d9a6', '#dcb47a'], rail: ['#6b3416', '#3d1c0a'], ink: '#7a2e12' },
  teak: { wood: ['#c98f55', '#a36a35'], rail: ['#3b2414', '#1c1009'], ink: '#3b1a08' },
  arena: { wood: ['#1e2838', '#121924'], rail: ['#0a0f17', '#05080c'], ink: '#19e3ff' },
};
const STRIKERS: Record<string, [string, string]> = { ivory: ['#fffdf5', '#d8d0bc'], jade: ['#5ee0a0', '#178a55'], ruby: ['#ff5a6e', '#9b0f22'], gold: ['#ffe08a', '#b8860b'] };

function drawBoard(g: CanvasRenderingContext2D, S: number, look: (typeof BOARD_LOOKS)[string]) {
  const rail = S * 0.07;
  const grd = g.createLinearGradient(0, 0, S, S);
  grd.addColorStop(0, look.rail[0]);
  grd.addColorStop(1, look.rail[1]);
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  const inner = S - rail * 2;
  const wood = g.createRadialGradient(S / 2, S / 2, inner * 0.1, S / 2, S / 2, inner * 0.75);
  wood.addColorStop(0, look.wood[0]);
  wood.addColorStop(1, look.wood[1]);
  g.fillStyle = wood;
  g.fillRect(rail, rail, inner, inner);
  // wood grain
  g.globalAlpha = 0.07;
  g.strokeStyle = '#000';
  for (let i = 0; i < 40; i++) {
    g.beginPath();
    const y = rail + (i / 40) * inner;
    g.moveTo(rail, y);
    g.bezierCurveTo(rail + inner * 0.3, y + Math.sin(i) * 6, rail + inner * 0.7, y - Math.cos(i) * 6, rail + inner, y);
    g.stroke();
  }
  g.globalAlpha = 1;
  const u = (v: number) => rail + v * inner;
  g.strokeStyle = look.ink;
  g.lineWidth = Math.max(1, S * 0.003);
  // base lines with end circles
  for (const y of LINE_Y)
    for (const off of [-0.018, 0.018]) {
      g.beginPath();
      g.moveTo(u(LINE_X[0]), u(y + off));
      g.lineTo(u(LINE_X[1]), u(y + off));
      g.stroke();
    }
  for (const y of LINE_Y)
    for (const x of LINE_X) {
      g.beginPath();
      g.arc(u(x), u(y), inner * 0.018, 0, Math.PI * 2);
      g.fillStyle = look.ink;
      g.globalAlpha = 0.85;
      g.fill();
      g.globalAlpha = 1;
    }
  // side lines (for the other two sides; decorative in a two-player game)
  for (const x of [0.165, 0.835])
    for (const off of [-0.018, 0.018]) {
      g.beginPath();
      g.moveTo(u(x + off), u(LINE_X[0]));
      g.lineTo(u(x + off), u(LINE_X[1]));
      g.stroke();
    }
  // centre circles and star
  for (const r of [0.12, 0.03]) {
    g.beginPath();
    g.arc(u(0.5), u(0.5), inner * r, 0, Math.PI * 2);
    g.stroke();
  }
  g.save();
  g.translate(u(0.5), u(0.5));
  g.fillStyle = look.ink;
  g.globalAlpha = 0.5;
  for (let i = 0; i < 8; i++) {
    g.rotate(Math.PI / 4);
    g.beginPath();
    g.moveTo(0, inner * 0.035);
    g.lineTo(inner * 0.012, inner * 0.1);
    g.lineTo(-inner * 0.012, inner * 0.1);
    g.fill();
  }
  g.restore();
  g.globalAlpha = 1;
  // diagonal arrows toward pockets
  for (const [px, py] of POCKETS) {
    g.beginPath();
    g.moveTo(u(0.5 + (px - 0.5) * 0.42), u(0.5 + (py - 0.5) * 0.42));
    g.lineTo(u(0.5 + (px - 0.5) * 0.78), u(0.5 + (py - 0.5) * 0.78));
    g.stroke();
  }
  // pockets
  for (const [px, py] of POCKETS) {
    const pg = g.createRadialGradient(u(px), u(py), 0, u(px), u(py), inner * R_POCKET);
    pg.addColorStop(0, '#000');
    pg.addColorStop(0.75, '#111');
    pg.addColorStop(1, '#3a2a1a');
    g.fillStyle = pg;
    g.beginPath();
    g.arc(u(px), u(py), inner * R_POCKET, 0, Math.PI * 2);
    g.fill();
  }
  // inner shadow under the rail
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = S * 0.012;
  g.strokeRect(rail + S * 0.006, rail + S * 0.006, inner - S * 0.012, inner - S * 0.012);
  return { rail, inner };
}

function drawCoin(g: CanvasRenderingContext2D, x: number, y: number, r: number, kind: number, strikerCols: [string, string]) {
  const cols: Record<number, [string, string, string]> = { 0: ['#fffaf0', '#e8dcc0', '#b8a888'], 1: ['#4a4a52', '#1d1d22', '#000'], 2: ['#ff6070', '#c8102e', '#6e0010'], 3: [strikerCols[0], strikerCols[0], strikerCols[1]] };
  const [a, b, c] = cols[kind]!;
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath();
  g.ellipse(x + r * 0.18, y + r * 0.28, r, r * 0.95, 0, 0, Math.PI * 2);
  g.fill();
  const grd = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grd.addColorStop(0, a);
  grd.addColorStop(0.55, b);
  grd.addColorStop(1, c);
  g.fillStyle = grd;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = kind === 1 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.18)';
  g.lineWidth = r * 0.12;
  g.beginPath();
  g.arc(x, y, r * 0.62, 0, Math.PI * 2);
  g.stroke();
  if (kind === 3) {
    g.beginPath();
    g.arc(x, y, r * 0.3, 0, Math.PI * 2);
    g.stroke();
  }
}

export default function Carrom({ net }: BoardProps) {
  const logs = net.logs as Shot[][];
  const st = useMemo(() => replay(logs, net.seats.map((s) => s.left)), [logs, net.seats]);
  const look = BOARD_LOOKS[useSkin('carrom', 'board')] ?? BOARD_LOOKS.maple!;
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [anim, setAnim] = useState(false);
  const flip = net.me === 1; // you always shoot from the bottom of your screen
  const myTurn = !st.done && !anim && st.turn === net.me;
  // Aim lives in a ref (pointer events can arrive faster than renders); the state copy only triggers redraws.
  type Aim = { x: number; dragging: boolean; pull: [number, number] | null };
  const aimRef = useRef<Aim>({ x: 0.5, dragging: false, pull: null });
  const [aim, setAimState] = useState<Aim>(aimRef.current);
  const setAim = (a: Aim) => {
    aimRef.current = a;
    setAimState(a);
  };

  // Live replay of the newest shot.
  const shownK = useRef(st.k);
  const live = useRef<{ bodies: Body[] } | null>(null);
  useEffect(() => {
    if (st.k === shownK.current || st.k === 0) {
      shownK.current = st.k;
      return;
    }
    shownK.current = st.k;
    const shooter = st.last!.seat;
    const shot = st.lastShot!;
    const prev = st.before[st.before.length - 1]!;
    const frames: Body[][] = [];
    let lastWall = 0;
    let lastCoin = 0;
    const sounds: { at: number; s: 'wall' | 'coin' }[] = [];
    simulate(prev, shot, shooter, (b, h) => {
      frames.push(b.map((c) => ({ ...c })));
      if (h.coin > lastCoin) sounds.push({ at: frames.length, s: 'coin' });
      if (h.wall > lastWall) sounds.push({ at: frames.length, s: 'wall' });
      lastCoin = h.coin;
      lastWall = h.wall;
    });
    setAnim(true);
    sfx('clack', 1);
    let i = 0;
    let raf = 0;
    const t0 = performance.now();
    const pocketedBefore = new Set(prev.map((c, j) => (c.on ? -1 : j)));
    const tick = (t: number) => {
      const target = Math.floor(((t - t0) / 1000) * 60); // 4 sim steps per frame at 240 Hz = real time
      while (i < Math.min(target, frames.length - 1)) {
        i++;
        for (const s of sounds) if (s.at === i) sfx(s.s === 'coin' ? 'clack' : 'thud', 0.5);
        const fr = frames[i]!;
        fr.forEach((c, j) => {
          if (j < prev.length && !c.on && !pocketedBefore.has(j) && (frames[i - 1]![j]?.on ?? false)) sfx('pop', 0.8);
        });
      }
      live.current = { bodies: frames[i]! };
      draw();
      if (i < frames.length - 1) raf = requestAnimationFrame(tick);
      else {
        live.current = null;
        setAnim(false);
        if (st.last && /\+|covered/.test(st.last.text)) sfx('match');
        if (/foul/.test(st.last?.text ?? '')) sfx('error');
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [st.k]); // eslint-disable-line react-hooks/exhaustive-deps

  useBot(net, st.turn, st.done || anim, () => botShot(st.coins, st.turn), 1400, anim);
  useResult(net, 'carrom', st.done && !anim, st.winners, resultText(net, st.winners));

  const draw = () => {
    const c = canvas.current;
    if (!c) return;
    const S = c.width;
    const g = c.getContext('2d')!;
    g.save();
    if (flip) {
      g.translate(S, S);
      g.rotate(Math.PI);
    }
    const { rail, inner } = drawBoard(g, S, look);
    const u = (v: number) => rail + v * inner;
    const strikerCols = STRIKERS[skin('carrom', 'striker')] ?? STRIKERS.ivory!;
    const bodies = live.current?.bodies ?? st.coins;
    for (const b of bodies) if (b.on) drawCoin(g, u(b.x), u(b.y), inner * b.r, b.kind, b.kind === 3 ? strikerCols : strikerCols);
    if (!live.current && myTurn) {
      const sy = LINE_Y[net.me]!;
      const sx = aim.x;
      // aiming guide
      if (aim.pull) {
        const [dx, dy] = aim.pull;
        const p = Math.min(1, Math.hypot(dx, dy) / 0.25);
        const ang = Math.atan2(-dy, -dx);
        g.strokeStyle = `rgba(255,255,255,${0.35 + p * 0.5})`;
        g.setLineDash([inner * 0.012, inner * 0.01]);
        g.lineWidth = inner * 0.004;
        g.beginPath();
        g.moveTo(u(sx), u(sy));
        g.lineTo(u(sx + Math.cos(ang) * 0.6 * p + Math.cos(ang) * 0.1), u(sy + Math.sin(ang) * 0.6 * p + Math.sin(ang) * 0.1));
        g.stroke();
        g.setLineDash([]);
        g.strokeStyle = `hsl(${120 - p * 120} 90% 55%)`;
        g.lineWidth = inner * 0.01;
        g.beginPath();
        g.arc(u(sx), u(sy), inner * R_STRIKER * 1.6, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        g.stroke();
      }
      drawCoin(g, u(sx), u(sy), inner * R_STRIKER, 3, strikerCols);
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.lineWidth = inner * 0.004;
      g.beginPath();
      g.arc(u(sx), u(sy), inner * R_STRIKER * 1.25 + Math.sin(performance.now() / 200) * 2, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  };

  useEffect(() => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w) return;
    const fit = () => {
      const size = Math.min(w.clientWidth, w.clientHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.style.width = `${size}px`;
      c.style.height = `${size}px`;
      c.width = Math.round(size * dpr);
      c.height = Math.round(size * dpr);
      draw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(w);
    return () => ro.disconnect();
  }); // redraw every render
  useEffect(() => {
    if (!myTurn) return;
    let raf = 0;
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });

  /** Pointer → board units (0–1), from my side of the board. */
  const toBoard = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const rail = 0.07;
    let x = ((e.clientX - r.left) / r.width - rail) / (1 - rail * 2);
    let y = ((e.clientY - r.top) / r.height - rail) / (1 - rail * 2);
    if (flip) ((x = 1 - x), (y = 1 - y));
    return [x, y] as const;
  };
  const onDown = (e: React.PointerEvent) => {
    if (!myTurn) return;
    try {
      (e.target as Element).setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    const aim = aimRef.current;
    const [x, y] = toBoard(e);
    const sy = LINE_Y[net.me]!;
    const onStriker = Math.hypot(x - aim.x, y - sy) < 0.07;
    const nearLine = Math.abs(y - sy) < 0.05;
    if (onStriker) setAim({ ...aim, pull: [0, 0], dragging: false });
    else if (nearLine) setAim({ x: Math.max(LINE_X[0], Math.min(LINE_X[1], x)), dragging: true, pull: null });
  };
  const onMove = (e: React.PointerEvent) => {
    if (!myTurn) return;
    const aim = aimRef.current;
    const [x, y] = toBoard(e);
    if (aim.dragging) setAim({ ...aim, x: Math.max(LINE_X[0], Math.min(LINE_X[1], x)) });
    else if (aim.pull) setAim({ ...aim, pull: [x - aim.x, y - LINE_Y[net.me]!] });
  };
  const onUp = () => {
    if (!myTurn) return;
    const aim = aimRef.current;
    if (aim.pull) {
      const [dx, dy] = aim.pull;
      const p = Math.min(1, Math.hypot(dx, dy) / 0.25);
      if (p > 0.08) {
        const ang = Math.atan2(-dy, -dx);
        const speed = 0.4 + p * (MAX_SPEED - 0.4);
        net.play({ x: q(aim.x), vx: q(Math.cos(ang) * speed), vy: q(Math.sin(ang) * speed) });
      }
    }
    setAim({ ...aim, dragging: false, pull: null });
  };

  return (
    <div className="absolute inset-0 flex flex-col items-center" style={{ background: 'radial-gradient(circle at 50% 40%, #3a2a1c, #120c07)' }}>
      <Players net={net} turn={st.done ? undefined : st.turn} scores={st.scores} label={(i) => (i === 0 ? '⚪' : '⚫')} />
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {anim && st.last ? (
          <div className="animate-pop rounded-full bg-black/45 px-4 py-1.5 text-[13px] font-semibold text-white">{st.last.text}</div>
        ) : myTurn ? (
          <div className="animate-pop rounded-full px-4 py-1.5 text-[13px] font-semibold text-white" style={{ background: SEAT_COLORS[net.me] }}>
            Slide the striker, then pull back and let go
          </div>
        ) : undefined}
      </TurnLine>
      <div ref={wrap} className="flex min-h-0 w-full flex-1 items-center justify-center p-3">
        <canvas ref={canvas} className="touch-none rounded-[10px] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.8)]" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
      </div>
      <div className="pb-3 text-[12px] text-white/60">You play {net.me === 0 ? 'white ⚪' : 'black ⚫'} · queen 🔴 +3 when covered</div>
      {st.done && !anim && <ResultPanel net={net} winners={st.winners} detail={`${st.scores[0]} – ${st.scores[1]}`} />}
    </div>
  );
}
