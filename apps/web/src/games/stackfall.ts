import { rng, roundRect, text, type CreateGame, type Input } from './core';
import { palette } from './palette';

/** Stackfall: falling-block puzzle. Turn and drop pieces to complete rows. */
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
  const COLORS = [P.blue, P.gold, P.violet, P.orange, P.accent, P.pink, P.danger];
  const R = rng(seed);
  const W = 10;
  const H = 20;
  const C = 15;
  const OX = 12;
  const OY = 22;
  const board: number[][] = Array.from({ length: H }, () => Array(W).fill(0));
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
  let next = draw7();
  let fall = 0;
  let lock = 0;
  let lines = 0;
  let level = 1;
  let das = 0;
  let clearing: { rows: number[]; t: number } | null = null;

  const fits = (m: number[][], x: number, y: number) =>
    m.every((row, r) => row.every((v, c) => !v || (x + c >= 0 && x + c < W && y + r < H && (y + r < 0 || !board[y + r]![x + c]))));
  const rotate = (m: number[][], cw: boolean) => (cw ? m[0]!.map((_, c) => m.map((row) => row[c]!).reverse()) : m[0]!.map((_, c) => m.map((row) => row[row.length - 1 - c]!)));
  const tryRotate = (cw: boolean) => {
    const m = rotate(cur.m, cw);
    for (const dx of [0, -1, 1, -2, 2]) if (fits(m, cur.x + dx, cur.y)) return Object.assign(cur, { m, x: cur.x + dx }), (lock = Math.min(lock, 0.25));
  };
  const ghostY = () => {
    let y = cur.y;
    while (fits(cur.m, cur.x, y + 1)) y++;
    return y;
  };
  const place = () => {
    cur.m.forEach((row, r) => row.forEach((v, c) => v && cur.y + r >= 0 && (board[cur.y + r]![cur.x + c] = cur.k + 1)));
    const full = board.map((row, i) => (row.every(Boolean) ? i : -1)).filter((i) => i >= 0);
    if (full.length) clearing = { rows: full, t: 0.22 };
    else spawn();
  };
  const spawn = () => {
    cur = make(next);
    next = draw7();
    lock = 0;
    if (!fits(cur.m, cur.x, cur.y)) game.over = true;
  };

  const game = {
    width: 250,
    height: 340,
    score: 0,
    over: false,
    update(dt: number, input: Input) {
      if (clearing) {
        if ((clearing.t -= dt) > 0) return;
        for (const r of clearing.rows.sort((a, b) => a - b)) {
          board.splice(r, 1);
          board.unshift(Array(W).fill(0));
        }
        const n = clearing.rows.length;
        game.score += [0, 100, 300, 500, 800][n]! * level;
        lines += n;
        level = 1 + Math.floor(lines / 10);
        clearing = null;
        spawn();
        return;
      }
      const p = input.pressed;
      if (p.has('up') || p.has('b')) tryRotate(!p.has('b') || p.has('up'));
      const move = (dx: number) => fits(cur.m, cur.x + dx, cur.y) && ((cur.x += dx), (lock = Math.min(lock, 0.25)));
      if (p.has('left')) (move(-1), (das = 0));
      if (p.has('right')) (move(1), (das = 0));
      const held = input.held.has('left') ? -1 : input.held.has('right') ? 1 : 0;
      if (held) {
        das += dt;
        if (das > 0.17) (move(held), (das = 0.12));
      }
      if (p.has('a')) {
        const y = ghostY();
        game.score += (y - cur.y) * 2;
        cur.y = y;
        return place();
      }
      const gravity = input.held.has('down') ? 0.035 : Math.max(0.07, 0.8 - (level - 1) * 0.07);
      fall += dt;
      if (fits(cur.m, cur.x, cur.y + 1)) {
        lock = 0;
        if (fall >= gravity) {
          fall = 0;
          cur.y++;
          if (input.held.has('down')) game.score += 1;
        }
      } else if ((lock += dt) > 0.5) place();
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      g.fillStyle = P.bg;
      g.fillRect(0, 0, 250, 340);
      g.fillStyle = P.panel;
      roundRect(g, OX - 4, OY - 4, W * C + 8, H * C + 8, 8);
      g.fill();
      g.fillStyle = P.grid;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g.fillRect(OX + x * C + C / 2 - 0.5, OY + y * C + C / 2 - 0.5, 1, 1);
      const cell = (x: number, y: number, color: string, alpha = 1) => {
        g.globalAlpha = alpha;
        g.fillStyle = color;
        roundRect(g, OX + x * C + 0.5, OY + y * C + 0.5, C - 1, C - 1, 3);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.25)';
        g.fillRect(OX + x * C + 2, OY + y * C + 2, C - 5, 2);
        g.globalAlpha = 1;
      };
      board.forEach((row, y) =>
        row.forEach((v, x) => {
          if (!v) return;
          const flash = clearing?.rows.includes(y);
          cell(x, y, flash ? (Math.floor(t * 20) % 2 ? '#fff' : COLORS[v - 1]!) : COLORS[v - 1]!);
        }),
      );
      if (!clearing && !game.over) {
        const gy = ghostY();
        cur.m.forEach((row, r) => row.forEach((v, c) => v && cell(cur.x + c, gy + r, COLORS[cur.k]!, 0.2)));
        cur.m.forEach((row, r) => row.forEach((v, c) => v && cur.y + r >= 0 && cell(cur.x + c, cur.y + r, COLORS[cur.k]!)));
      }
      const sx = OX + W * C + 16;
      text(g, 'NEXT', sx, OY + 4, 9, P.dim);
      const nm = SHAPES[next]!;
      nm.forEach((row, r) =>
        row.forEach((v, c) => {
          if (!v) return;
          g.fillStyle = COLORS[next]!;
          roundRect(g, sx + c * 11, OY + 16 + r * 11, 10, 10, 2);
          g.fill();
        }),
      );
      const stat = (label: string, v: string, y: number) => {
        text(g, label, sx, y, 9, P.dim);
        text(g, v, sx, y + 14, 13, P.ink);
      };
      stat('SCORE', game.score.toLocaleString(), OY + 72);
      stat('LINES', String(lines), OY + 112);
      stat('LEVEL', String(level), OY + 152);
    },
  };
  return game;
};
