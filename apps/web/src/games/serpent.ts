import { rng, roundRect, text, type CreateGame, type Key } from './core';
import { palette } from './palette';

/** Serpent: classic snake. Eat to grow; walls appear as the levels go up. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const R = rng(seed);
  const N = 20;
  const C = 16;
  type Pt = { x: number; y: number };
  const DIRS: Record<string, Pt> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };
  let snake: Pt[] = [{ x: 9, y: 10 }, { x: 8, y: 10 }, { x: 7, y: 10 }];
  let dir: Pt = DIRS.right!;
  const queue: Pt[] = [];
  const walls = new Set<string>();
  const key = (p: Pt) => `${p.x},${p.y}`;
  let food: Pt = { x: 14, y: 10 };
  let bonus: (Pt & { t: number }) | null = null;
  let level = 1;
  let eaten = 0;
  let acc = 0;
  let grow = 0;
  let deadFlash = 0;

  const free = (): Pt => {
    for (;;) {
      const p = { x: R.int(0, N - 1), y: R.int(0, N - 1) };
      if (!walls.has(key(p)) && !snake.some((s) => s.x === p.x && s.y === p.y) && !(p.x === food.x && p.y === food.y)) return p;
    }
  };
  const addWalls = () => {
    // A short wall segment away from the snake's head.
    for (let tries = 0; tries < 40; tries++) {
      const horizontal = R.chance(0.5);
      const len = R.int(3, 6);
      const x0 = R.int(1, N - 2 - (horizontal ? len : 0));
      const y0 = R.int(1, N - 2 - (horizontal ? 0 : len));
      const cells = Array.from({ length: len }, (_, i) => ({ x: x0 + (horizontal ? i : 0), y: y0 + (horizontal ? 0 : i) }));
      const head = snake[0]!;
      if (cells.some((c) => Math.abs(c.x - head.x) + Math.abs(c.y - head.y) < 5 || snake.some((s) => s.x === c.x && s.y === c.y) || (c.x === food.x && c.y === food.y))) continue;
      cells.forEach((c) => walls.add(key(c)));
      return;
    }
  };

  const game = {
    width: 320,
    height: 320,
    score: 0,
    over: false,
    hud: 'Level 1',
    update(dt: number, input: { pressed: Set<Key> }) {
      for (const k of ['left', 'right', 'up', 'down'] as const) {
        if (!input.pressed.has(k)) continue;
        const d = DIRS[k]!;
        const last = queue[queue.length - 1] ?? dir;
        if (d.x !== -last.x || d.y !== -last.y) if (queue.length < 3) queue.push(d);
      }
      if (bonus && (bonus.t -= dt) <= 0) bonus = null;
      const step = Math.max(0.055, 0.14 - (level - 1) * 0.012);
      acc += dt;
      while (acc >= step && !game.over) {
        acc -= step;
        if (queue.length) dir = queue.shift()!;
        const head = snake[0]!;
        const next = { x: head.x + dir.x, y: head.y + dir.y };
        const body = grow > 0 ? snake : snake.slice(0, -1);
        if (next.x < 0 || next.y < 0 || next.x >= N || next.y >= N || walls.has(key(next)) || body.some((s) => s.x === next.x && s.y === next.y)) {
          game.over = true;
          deadFlash = 1;
          return;
        }
        snake.unshift(next);
        if (grow > 0) grow--;
        else snake.pop();
        if (next.x === food.x && next.y === food.y) {
          game.score += 10 * level;
          grow += 2;
          eaten++;
          food = free();
          if (eaten % 5 === 0) bonus = { ...free(), t: 6 };
          if (eaten % 8 === 0) {
            level++;
            game.hud = `Level ${level}`;
            addWalls();
          }
        }
        if (bonus && next.x === bonus.x && next.y === bonus.y) {
          game.score += Math.round(50 * level * (0.5 + bonus.t / 6));
          grow += 3;
          bonus = null;
        }
      }
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      g.fillStyle = P.bg;
      g.fillRect(0, 0, 320, 320);
      g.fillStyle = P.grid;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if ((x + y) % 2 === 0) g.fillRect(x * C, y * C, C, C);
      g.fillStyle = P.dim;
      for (const w of walls) {
        const [x, y] = w.split(',').map(Number);
        roundRect(g, x! * C + 1, y! * C + 1, C - 2, C - 2, 3);
        g.fill();
      }
      // food: a pulsing berry
      const pulse = 1 + Math.sin(t * 6) * 0.08;
      g.fillStyle = P.danger;
      g.beginPath();
      g.arc(food.x * C + 8, food.y * C + 9, 5.5 * pulse, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = P.accent;
      g.fillRect(food.x * C + 7, food.y * C + 2, 3, 3);
      if (bonus) {
        g.save();
        g.translate(bonus.x * C + 8, bonus.y * C + 8);
        g.rotate(t * 2);
        g.fillStyle = P.gold;
        g.fillRect(-5, -5, 10, 10);
        g.restore();
        g.fillStyle = P.gold;
        g.fillRect(bonus.x * C, bonus.y * C + 15, (C * bonus.t) / 6, 1.5);
      }
      snake.forEach((s, i) => {
        const k = i / Math.max(1, snake.length - 1);
        g.fillStyle = deadFlash && Math.floor(t * 10) % 2 ? P.danger : i === 0 ? P.accentDark : k > 0.5 ? P.accent : P.accent;
        g.globalAlpha = 1 - k * 0.35;
        roundRect(g, s.x * C + 1, s.y * C + 1, C - 2, C - 2, i === 0 ? 5 : 4);
        g.fill();
      });
      g.globalAlpha = 1;
      const h = snake[0]!;
      g.fillStyle = '#fff';
      const ex = dir.y !== 0 ? 3.5 : 0;
      const ey = dir.x !== 0 ? 3.5 : 0;
      for (const s of [-1, 1]) {
        g.beginPath();
        g.arc(h.x * C + 8 + dir.x * 3 + ex * s, h.y * C + 8 + dir.y * 3 + ey * s, 2, 0, Math.PI * 2);
        g.fill();
      }
      text(g, game.hud, 6, 8, 9, P.dim);
    },
  };
  return game;
};
