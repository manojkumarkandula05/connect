import { rng, type Rng } from './core';

/** Sudoku puzzles: a random full grid, then clues removed while the answer stays unique. */
export type Level = 'easy' | 'medium' | 'hard';
const CLUES: Record<Level, number> = { easy: 40, medium: 32, hard: 26 };
export const BASE: Record<Level, number> = { easy: 1000, medium: 2000, hard: 3200 };

export const peers = Array.from({ length: 81 }, (_, i) => {
  const r = Math.floor(i / 9);
  const c = i % 9;
  const set = new Set<number>();
  for (let k = 0; k < 9; k++) (set.add(r * 9 + k), set.add(k * 9 + c));
  const br = r - (r % 3);
  const bc = c - (c % 3);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) set.add((br + y) * 9 + bc + x);
  set.delete(i);
  return [...set];
});

/** Fills `g` in place (random order when `R` is given); returns the number of solutions found, up to `limit`. */
export function solve(g: number[], limit: number, R?: Rng): number {
  let best = -1;
  let bestMask = 0;
  let bestCount = 10;
  for (let i = 0; i < 81; i++) {
    if (g[i]) continue;
    let mask = 0x3fe;
    for (const p of peers[i]!) mask &= ~(1 << g[p]!);
    const n = popcount(mask);
    if (n < bestCount) {
      best = i;
      bestMask = mask;
      bestCount = n;
      if (n <= 1) break;
    }
  }
  if (best < 0) return 1;
  const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => bestMask & (1 << d));
  if (R) for (let i = digits.length - 1; i > 0; i--) {
    const j = R.int(0, i);
    [digits[i], digits[j]] = [digits[j]!, digits[i]!];
  }
  let found = 0;
  for (const d of digits) {
    g[best] = d;
    found += solve(g, limit - found, R);
    if (found >= limit) return found;
  }
  g[best] = 0;
  return found;
}
const popcount = (m: number) => {
  let n = 0;
  while (m) (m &= m - 1), n++;
  return n;
};

export function generate(seed: number, level: Level) {
  const R = rng(seed);
  const solution = Array(81).fill(0);
  solve(solution, 1, R);
  const puzzle = [...solution];
  const order = Array.from({ length: 81 }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = R.int(0, i);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  let clues = 81;
  for (const i of order) {
    if (clues <= CLUES[level]) break;
    const keep = puzzle[i];
    puzzle[i] = 0;
    if (solve([...puzzle], 2) !== 1) puzzle[i] = keep;
    else clues--;
  }
  return { puzzle, solution };
}

