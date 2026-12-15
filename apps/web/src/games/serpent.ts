import { particles, popups, rng, roundRect, shaker, text, type CreateGame, type Game, type Input } from './core';
import { palette } from './palette';
import { sfx } from './audio';
import { skin } from './skins';

/** Serpent: eat to grow. Golden fruit is worth more, blue fruit slows time; walls appear as levels go up. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const R = rng(seed);
  const COLS = 15;
  const ROWS = 20;
  const C = 20;
  const TOP = 20;
  const W = COLS * C;
  const H = ROWS * C + TOP;
  type Pt = { x: number; y: number };
  const DIRS: Record<string, Pt> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };
  let snake: Pt[] = [{ x: 7, y: 12 }, { x: 7, y: 13 }, { x: 7, y: 14 }];
  let prev: Pt[] = snake.map((p) => ({ ...p }));
  let dir: Pt = DIRS.up!;
  const queue: Pt[] = [];
  const walls = new Set<string>();
  const key = (p: Pt) => `${p.x},${p.y}`;
  let food: Pt = { x: 7, y: 6 };
  let gold: (Pt & { t: number }) | null = null;
  let blue: (Pt & { t: number }) | null = null;
  let slow = 0;
  let level = 1;
  let eaten = 0;
  let acc = 0;
  let grow = 0;
  let dead = 0;
  let frac = 0;
  const fx = particles();
  const pops = popups();
  const shake = shaker();

  const taken = (p: Pt) => walls.has(key(p)) || snake.some((s) => s.x === p.x && s.y === p.y) || (p.x === food.x && p.y === food.y) || (gold && gold.x === p.x && gold.y === p.y) || (blue && blue.x === p.x && blue.y === p.y);
  const free = (): Pt => {
    for (;;) {
      const p = { x: R.int(0, COLS - 1), y: R.int(0, ROWS - 1) };
      if (!taken(p)) return p;
    }
  };
  const addWalls = () => {
    for (let tries = 0; tries < 40; tries++) {
      const horizontal = R.chance(0.5);
      const len = R.int(3, 5);
      const x0 = R.int(1, COLS - 2 - (horizontal ? len : 0));
      const y0 = R.int(1, ROWS - 2 - (horizontal ? 0 : len));
      const cells = Array.from({ length: len }, (_, i) => ({ x: x0 + (horizontal ? i : 0), y: y0 + (horizontal ? 0 : i) }));
      const head = snake[0]!;
      if (cells.some((c) => Math.abs(c.x - head.x) + Math.abs(c.y - head.y) < 5 || taken(c))) continue;
      cells.forEach((c) => walls.add(key(c)));
      return;
    }
  };
  const px = (x: number) => x * C + C / 2;
  const py = (y: number) => TOP + y * C + C / 2;

  const game: Game = {
    width: W,
    height: H,
    score: 0,
    over: false,
    bg: P.bg,
    update(dt: number, input: Input) {
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      if (dead) {
        dead += dt;
        if (dead > 0.8) game.over = true;
        return;
      }
      for (const k of ['left', 'right', 'up', 'down'] as const) {
        if (!input.pressed.has(k)) continue;
        const d = DIRS[k]!;
        const last = queue[queue.length - 1] ?? dir;
        if ((d.x !== -last.x || d.y !== -last.y) && (d.x !== last.x || d.y !== last.y) && queue.length < 3) queue.push(d);
      }
      if (gold && (gold.t -= dt) <= 0) gold = null;
      if (blue && (blue.t -= dt) <= 0) blue = null;
      slow = Math.max(0, slow - dt);
      const step = Math.max(0.06, 0.15 - (level - 1) * 0.011) * (slow ? 1.7 : 1);
      acc += dt;
      while (acc >= step && !dead) {
        acc -= step;
        if (queue.length) sfx('step', 0.4);
        if (queue.length) dir = queue.shift()!;
        const head = snake[0]!;
        const next = { x: head.x + dir.x, y: head.y + dir.y };
        const body = grow > 0 ? snake : snake.slice(0, -1);
        if (next.x < 0 || next.y < 0 || next.x >= COLS || next.y >= ROWS || walls.has(key(next)) || body.some((s) => s.x === next.x && s.y === next.y)) {
          dead = 0.0001;
          sfx('boom', 0.6);
          shake.kick(8);
          navigator.vibrate?.(80);
          snake.forEach((s, i) => i % 2 === 0 && fx.burst(px(s.x), py(s.y), [P.accent, P.accentDark], 3, 80, { life: 0.7 }));
          return;
        }
        prev = snake.map((p) => ({ ...p }));
        snake.unshift(next);
        if (grow > 0) {
          grow--;
          prev.push({ ...prev[prev.length - 1]! });
        } else snake.pop();
        if (next.x === food.x && next.y === food.y) {
          const pts = 10 * level;
          game.score += pts;
          grow += 2;
          eaten++;
          sfx('pop');
          fx.burst(px(food.x), py(food.y), [P.danger, '#ff9b8f', P.accent], 12, 90);
          pops.add(px(food.x), py(food.y) - 10, `+${pts}`, P.ink, 9);
          food = free();
          if (eaten % 5 === 0) gold = { ...free(), t: 6 };
          if (eaten % 7 === 3 && !blue) blue = { ...free(), t: 7 };
          if (eaten % 8 === 0) {
            sfx('level');
            level++;
            pops.add(W / 2, H / 2, `LEVEL ${level}`, P.accent, 16);
            addWalls();
          }
        }
        if (gold && next.x === gold.x && next.y === gold.y) {
          const pts = Math.round(50 * level * (0.5 + gold.t / 6));
          game.score += pts;
          grow += 3;
          sfx('coin');
          fx.burst(px(gold.x), py(gold.y), [P.gold, '#fff3bf'], 22, 130, { shape: 'star' });
          pops.add(px(gold.x), py(gold.y) - 10, `+${pts}`, P.gold, 11);
          gold = null;
        }
        if (blue && next.x === blue.x && next.y === blue.y) {
          slow = 5;
          sfx('zap', 0.6);
          fx.burst(px(blue.x), py(blue.y), [P.blue, '#bfe0ff'], 18, 110);
          pops.add(px(blue.x), py(blue.y) - 10, 'SLOW-MO', P.blue, 10);
          blue = null;
        }
      }
      frac = Math.min(1, acc / step);
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      const o = shake.offset();
      g.save();
      g.translate(o.x, o.y);
      g.fillStyle = P.bg;
      g.fillRect(-10, -10, W + 20, H + 20);
      g.fillStyle = P.grid;
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if ((x + y) % 2 === 0) g.fillRect(x * C, TOP + y * C, C, C);
      if (slow) {
        g.fillStyle = `rgba(76,155,232,${0.08 + Math.sin(t * 6) * 0.03})`;
        g.fillRect(0, TOP, W, H - TOP);
      }
      for (const w of walls) {
        const [x, y] = w.split(',').map(Number);
        g.fillStyle = P.dim;
        roundRect(g, x! * C + 1, TOP + y! * C + 1, C - 2, C - 2, 4);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.15)';
        g.fillRect(x! * C + 3, TOP + y! * C + 3, C - 6, 3);
      }
      // fruit
      const bob = Math.sin(t * 5) * 1.5;
      fruit(g, px(food.x), py(food.y) + bob, P.danger, 7 + Math.sin(t * 6) * 0.6);
      if (gold) {
        g.globalAlpha = gold.t < 1.5 ? 0.5 + Math.sin(t * 20) * 0.5 : 1;
        g.shadowColor = P.gold;
        g.shadowBlur = 10;
        fruit(g, px(gold.x), py(gold.y) - bob, P.gold, 8);
        g.shadowBlur = 0;
        g.globalAlpha = 1;
      }
      if (blue) {
        g.globalAlpha = blue.t < 1.5 ? 0.5 + Math.sin(t * 20) * 0.5 : 1;
        g.save();
        g.translate(px(blue.x), py(blue.y));
        g.rotate(t * 1.5);
        g.fillStyle = P.blue;
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          g.lineTo(Math.cos(a) * 7, Math.sin(a) * 7);
        }
        g.fill();
        g.restore();
        g.globalAlpha = 1;
      }
      // the snake: one smooth body, eased between grid steps
      if (!dead || Math.floor(dead * 12) % 2 === 0) {
        const f = dead ? 1 : frac;
        const pts = snake.map((s, i) => {
          const p = prev[i] ?? s;
          return { x: px(p.x + (s.x - p.x) * f), y: py(p.y + (s.y - p.y) * f) };
        });
        g.lineCap = 'round';
        g.lineJoin = 'round';
        const sk = SNAKES[skin('serpent', 'skin')] ?? [P.accent, P.accentDark];
        g.strokeStyle = sk[1]!;
        g.lineWidth = C * 0.82;
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        g.stroke();
        if (sk.length > 2) {
          // banded skin: each segment its own colour
          g.lineWidth = C * 0.62;
          for (let i = 1; i < pts.length; i++) {
            g.strokeStyle = sk[2 + (i % (sk.length - 2))]!;
            g.beginPath();
            g.moveTo(pts[i - 1]!.x, pts[i - 1]!.y);
            g.lineTo(pts[i]!.x, pts[i]!.y);
            g.stroke();
          }
        } else {
          g.strokeStyle = sk[0]!;
          g.lineWidth = C * 0.62;
          g.stroke();
        }
        g.strokeStyle = 'rgba(255,255,255,0.22)';
        g.lineWidth = C * 0.16;
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(p.x - 2, p.y - 2) : g.moveTo(p.x - 2, p.y - 2)));
        g.stroke();
        const h = pts[0]!;
        // tongue
        if (Math.sin(t * 9) > 0.4) {
          g.strokeStyle = P.danger;
          g.lineWidth = 1.6;
          g.beginPath();
          g.moveTo(h.x + dir.x * 8, h.y + dir.y * 8);
          g.lineTo(h.x + dir.x * 14, h.y + dir.y * 14);
          g.stroke();
        }
        g.fillStyle = P.accentDark;
        g.beginPath();
        g.arc(h.x, h.y, C * 0.5, 0, Math.PI * 2);
        g.fill();
        const ex = dir.y !== 0 ? 4.5 : 0;
        const ey = dir.x !== 0 ? 4.5 : 0;
        for (const s of [-1, 1]) {
          g.fillStyle = '#fff';
          g.beginPath();
          g.arc(h.x + dir.x * 3 + ex * s, h.y + dir.y * 3 + ey * s, 3, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = '#111';
          g.beginPath();
          g.arc(h.x + dir.x * 4 + ex * s, h.y + dir.y * 4 + ey * s, 1.5, 0, Math.PI * 2);
          g.fill();
        }
      }
      fx.draw(g);
      pops.draw(g);
      g.restore();
      text(g, `LEVEL ${level}`, 6, 10, 9, P.dim);
      if (slow) text(g, `SLOW ${slow.toFixed(1)}s`, W - 6, 10, 9, P.blue, 'right');
    },
  };
  return game;
};

function fruit(g: CanvasRenderingContext2D, x: number, y: number, color: string, r: number) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y + 1, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.beginPath();
  g.arc(x - r * 0.35, y - r * 0.25, r * 0.3, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#3f9b3a';
  g.beginPath();
  g.ellipse(x + 2, y - r, 3.2, 1.6, -0.5, 0, Math.PI * 2);
  g.fill();
}

/** Snake skins: [main, outline, …bands]. Emerald uses the app's accent. */
const SNAKES: Record<string, string[]> = {
  coral: ['#ff6b6b', '#b23a48', '#ff6b6b', '#ffd166'],
  rainbow: ['#ff595e', '#3a2d5c', '#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93'],
  gold: ['#f5c518', '#8a6508', '#f5c518', '#ffe27a'],
  shadow: ['#3b3f5c', '#14151f', '#3b3f5c', '#8d99ae'],
};
