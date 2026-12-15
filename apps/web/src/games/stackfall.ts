import { particles, popups, rng, roundRect, shaker, text, type CreateGame, type Game, type Input } from './core';
import { palette } from './palette';
import { sfx } from './audio';
import { skin } from './skins';

/** Stackfall: falling-block puzzle with hold, a three-piece preview, combos and hard drops. */
const SHAPES: number[][][] = [
  [[1, 1, 1, 1]],
  [[1, 1], [1, 1]],
  [[0, 1, 0], [1, 1, 1]],
  [[1, 0, 0], [1, 1, 1]],
  [[0, 0, 1], [1, 1, 1]],
  [[0, 1, 1], [1, 1, 0]],
  [[1, 1, 0], [0, 1, 1]],
];

export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const BASE = [P.blue, P.gold, P.violet, P.orange, P.accent, P.pink, P.danger];
  const SETS: Record<string, string[]> = {
    pastel: ['#a5d8ff', '#ffe8a3', '#d0bfff', '#ffc9a8', '#b2f2bb', '#fcc2d7', '#ffa8a8'],
    neon: ['#19e3ff', '#f5ff3b', '#b14dff', '#ff8a00', '#39ff88', '#ff2bd6', '#ff3b5c'],
    glass: ['rgba(120,190,255,0.75)', 'rgba(255,220,120,0.75)', 'rgba(190,160,255,0.75)', 'rgba(255,170,120,0.75)', 'rgba(140,240,170,0.75)', 'rgba(255,160,210,0.75)', 'rgba(255,130,130,0.75)'],
  };
  /** Block colours in the chosen set (read each frame, so a change shows at once). */
  const COLORS = new Proxy(BASE, { get: (tgt, k) => (SETS[skin('stackfall', 'blocks')] ?? tgt)[k as unknown as number] ?? Reflect.get(tgt, k) }) as string[];
  const R = rng(seed);
  const W = 10;
  const H = 20;
  const C = 18;
  const OX = 8;
  const OY = 28;
  const SW = 300;
  const SH = 400;
  const board: number[][] = Array.from({ length: H }, () => Array(W).fill(0));
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  let bag: number[] = [];
  const draw7 = () => {
    if (!bag.length) {
      bag = [0, 1, 2, 3, 4, 5, 6];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = R.int(0, i);
        [bag[i], bag[j]] = [bag[j]!, bag[i]!];
      }
    }
    return bag.pop()!;
  };
  type Piece = { k: number; m: number[][]; x: number; y: number };
  const make = (k: number): Piece => ({ k, m: SHAPES[k]!.map((r) => [...r]), x: Math.floor((W - SHAPES[k]![0]!.length) / 2), y: 0 });
  let cur = make(draw7());
  const queue = [draw7(), draw7(), draw7()];
  let hold: number | null = null;
  let held = false;
  let fall = 0;
  let lock = 0;
  let lines = 0;
  let level = 1;
  let das = 0;
  let combo = -1;
  let landPulse = 0;
  let clearing: { rows: number[]; t: number } | null = null;
  let trail: { x: number; y0: number; y1: number; t: number; w: number } | null = null;

  const fits = (m: number[][], x: number, y: number) =>
    m.every((row, r) => row.every((v, c) => !v || (x + c >= 0 && x + c < W && y + r < H && (y + r < 0 || !board[y + r]![x + c]))));
  const rotate = (m: number[][], cw: boolean) => (cw ? m[0]!.map((_, c) => m.map((row) => row[c]!).reverse()) : m[0]!.map((_, c) => m.map((row) => row[row.length - 1 - c]!)));
  const tryRotate = (cw: boolean) => {
    const m = rotate(cur.m, cw);
    for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, -1]] as const)
      if (fits(m, cur.x + dx, cur.y + dy)) return Object.assign(cur, { m, x: cur.x + dx, y: cur.y + dy }), (lock = Math.min(lock, 0.25));
  };
  const ghostY = () => {
    let y = cur.y;
    while (fits(cur.m, cur.x, y + 1)) y++;
    return y;
  };
  const place = () => {
    cur.m.forEach((row, r) => row.forEach((v, c) => v && cur.y + r >= 0 && (board[cur.y + r]![cur.x + c] = cur.k + 1)));
    landPulse = 1;
    const full = board.map((row, i) => (row.every(Boolean) ? i : -1)).filter((i) => i >= 0);
    if (full.length) {
      clearing = { rows: full, t: 0.28 };
      for (const r of full)
        for (let x = 0; x < W; x++) fx.burst(OX + x * C + C / 2, OY + r * C + C / 2, [COLORS[board[r]![x]! - 1]!, '#fff'], 3, 120, { life: 0.7, shape: 'square', size: 3 });
      sfx(full.length >= 4 ? 'win' : 'capture', 0.5 + full.length * 0.15);
      shake.kick(2 + full.length * 1.5);
      navigator.vibrate?.(full.length * 15);
    } else {
      combo = -1;
      spawn();
    }
  };
  const spawn = (k?: number) => {
    cur = make(k ?? queue.shift()!);
    if (k === undefined) queue.push(draw7());
    lock = 0;
    fall = 0;
    if (!fits(cur.m, cur.x, cur.y)) {
      game.over = true;
      sfx('lose');
      shake.kick(8);
    }
  };

  const game: Game = {
    width: SW,
    height: SH,
    score: 0,
    over: false,
    bg: P.bg,
    update(dt: number, input: Input) {
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      landPulse = Math.max(0, landPulse - dt * 5);
      if (trail && (trail.t -= dt * 4) <= 0) trail = null;
      if (clearing) {
        if ((clearing.t -= dt) > 0) return;
        for (const r of clearing.rows.sort((a, b) => a - b)) {
          board.splice(r, 1);
          board.unshift(Array(W).fill(0));
        }
        const n = clearing.rows.length;
        combo++;
        const perfect = board.every((row) => row.every((v) => !v));
        const pts = [0, 100, 300, 500, 800][n]! * level + combo * 50 * level + (perfect ? 2000 * level : 0);
        game.score += pts;
        const label = n === 4 ? 'STACKFALL!' : n === 3 ? 'TRIPLE' : n === 2 ? 'DOUBLE' : '';
        const y = OY + clearing.rows[0]! * C;
        if (label) pops.add(OX + (W * C) / 2, y, label, P.gold, n === 4 ? 16 : 12);
        if (combo > 0) pops.add(OX + (W * C) / 2, y + 18, `COMBO ×${combo}`, P.accent, 10);
        if (perfect) pops.add(OX + (W * C) / 2, OY + 140, 'ALL CLEAR', P.pink, 16);
        pops.add(OX + (W * C) / 2, y - 16, `+${pts}`, P.ink, 10);
        const was = level;
        lines += n;
        level = 1 + Math.floor(lines / 10);
        if (level > was) {
          pops.add(OX + (W * C) / 2, OY + 180, `LEVEL ${level}`, P.blue, 16);
          sfx('level');
          fx.burst(OX + (W * C) / 2, OY + 180, [P.blue, P.gold, '#fff'], 30, 160, { shape: 'star' });
        }
        clearing = null;
        spawn();
        return;
      }
      const p = input.pressed;
      if (p.has('c') && !held) {
        held = true;
        const k = cur.k;
        if (hold === null) {
          sfx('whoosh', 0.4);
          hold = k;
          spawn();
        } else {
          const h = hold;
          hold = k;
          spawn(h);
        }
        return;
      }
      if (p.has('up')) sfx('flip', 0.5);
      if (p.has('up')) tryRotate(true);
      if (p.has('b')) tryRotate(false);
      const move = (dx: number) => fits(cur.m, cur.x + dx, cur.y) && ((cur.x += dx), (lock = Math.min(lock, 0.25)));
      if (p.has('left')) (move(-1), (das = 0));
      if (p.has('right')) (move(1), (das = 0));
      const hd = input.held.has('left') ? -1 : input.held.has('right') ? 1 : 0;
      if (hd) {
        das += dt;
        if (das > 0.16) (move(hd), (das = 0.12));
      }
      if (p.has('a')) {
        const y = ghostY();
        game.score += (y - cur.y) * 2;
        const cols = cur.m[0]!.length;
        trail = { x: cur.x, y0: cur.y, y1: y, t: 1, w: cols };
        cur.y = y;
        sfx('thud', 0.8);
        shake.kick(2.5);
        held = false;
        return place();
      }
      const gravity = input.held.has('down') ? 0.035 : Math.max(0.06, 0.8 - (level - 1) * 0.07);
      fall += dt;
      if (fits(cur.m, cur.x, cur.y + 1)) {
        lock = 0;
        if (fall >= gravity) {
          fall = 0;
          cur.y++;
          if (input.held.has('down')) game.score += 1;
        }
      } else if ((lock += dt) > 0.5) {
        held = false;
        sfx('place', 0.5);
        place();
      }
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      const o = shake.offset();
      g.fillStyle = P.bg;
      g.fillRect(-10, -10, SW + 20, SH + 20);
      g.save();
      g.translate(o.x, o.y + landPulse * 1.5);
      g.fillStyle = P.panel;
      roundRect(g, OX - 4, OY - 4, W * C + 8, H * C + 8, 10);
      g.fill();
      g.fillStyle = P.grid;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g.fillRect(OX + x * C + C / 2 - 0.75, OY + y * C + C / 2 - 0.75, 1.5, 1.5);
      const cell = (x: number, y: number, color: string, alpha = 1, ox = OX, oy = OY, s = C) => {
        g.globalAlpha = alpha;
        g.fillStyle = color;
        roundRect(g, ox + x * s + 0.5, oy + y * s + 0.5, s - 1, s - 1, s * 0.2);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.28)';
        g.fillRect(ox + x * s + 2.5, oy + y * s + 2.5, s - 6, 2.5);
        g.fillStyle = 'rgba(0,0,0,0.15)';
        g.fillRect(ox + x * s + 2.5, oy + y * s + s - 4, s - 5, 2);
        g.globalAlpha = 1;
      };
      board.forEach((row, y) =>
        row.forEach((v, x) => {
          if (!v) return;
          if (clearing?.rows.includes(y)) {
            const k = clearing.t / 0.28;
            g.globalAlpha = k;
            g.fillStyle = '#fff';
            const s = C * (0.4 + 0.6 * k);
            roundRect(g, OX + x * C + (C - s) / 2, OY + y * C + (C - s) / 2, s, s, 3);
            g.fill();
            g.globalAlpha = 1;
            return;
          }
          cell(x, y, COLORS[v - 1]!);
        }),
      );
      if (trail) {
        const grd = g.createLinearGradient(0, OY + trail.y0 * C, 0, OY + trail.y1 * C);
        grd.addColorStop(0, 'rgba(255,255,255,0)');
        grd.addColorStop(1, `rgba(255,255,255,${0.35 * trail.t})`);
        g.fillStyle = grd;
        g.fillRect(OX + trail.x * C, OY + trail.y0 * C, trail.w * C, (trail.y1 - trail.y0) * C);
      }
      if (!clearing && !game.over) {
        const gy = ghostY();
        g.strokeStyle = COLORS[cur.k]!;
        g.lineWidth = 1.5;
        cur.m.forEach((row, r) =>
          row.forEach((v, c) => {
            if (!v) return;
            g.globalAlpha = 0.45;
            roundRect(g, OX + (cur.x + c) * C + 1.5, OY + (gy + r) * C + 1.5, C - 3, C - 3, 3);
            g.stroke();
            g.globalAlpha = 1;
          }),
        );
        const flick = lock > 0 ? 0.65 + Math.sin(t * 30) * 0.35 : 1;
        cur.m.forEach((row, r) => row.forEach((v, c) => v && cur.y + r >= 0 && cell(cur.x + c, cur.y + r, COLORS[cur.k]!, flick)));
      }
      fx.draw(g);
      pops.draw(g);
      g.restore();
      // side panel
      const sx = OX + W * C + 14;
      const mini = (k: number, x: number, y: number, s: number, alpha = 1) => {
        const m = SHAPES[k]!;
        const ox = x + (4 - m[0]!.length) * s * 0.5;
        m.forEach((row, r) => row.forEach((v, c) => v && cell(c, r, COLORS[k]!, alpha, ox, y, s)));
      };
      text(g, 'HOLD', sx, OY + 2, 9, P.dim);
      g.fillStyle = P.panel;
      roundRect(g, sx - 4, OY + 12, 76, 38, 8);
      g.fill();
      if (hold !== null) mini(hold, sx + 2, OY + 18, 13, held ? 0.35 : 1);
      text(g, 'NEXT', sx, OY + 66, 9, P.dim);
      g.fillStyle = P.panel;
      roundRect(g, sx - 4, OY + 76, 76, 116, 8);
      g.fill();
      queue.forEach((k, i) => mini(k, sx + 2 + (i ? 6 : 0), OY + 84 + i * 36, i ? 10 : 13, i ? 0.7 : 1));
      const stat = (label: string, v: string, y: number) => {
        text(g, label, sx, y, 9, P.dim);
        text(g, v, sx, y + 15, 14, P.ink);
      };
      stat('SCORE', game.score.toLocaleString(), OY + 214);
      stat('LINES', String(lines), OY + 256);
      stat('LEVEL', String(level), OY + 298);
      if (combo > 0) text(g, `COMBO ×${combo}`, sx, OY + 340, 10, P.accent);
    },
  };
  return game;
};
