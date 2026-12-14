/** Shared pieces for the canvas games: input, seeded randomness and a few drawing helpers. */

export type Key = 'left' | 'right' | 'up' | 'down' | 'a' | 'b';

export interface Input {
  /** Keys held down right now. */
  held: Set<Key>;
  /** Keys that went down since the last frame. */
  pressed: Set<Key>;
  /** Pointer in game coordinates. `tapped` is true for one frame after a press. */
  pointer: { x: number; y: number; down: boolean; tapped: boolean };
}

export interface Game {
  readonly width: number;
  readonly height: number;
  score: number;
  over: boolean;
  /** Short line shown over the game (level, lives…). */
  hud?: string;
  /** How far through the current level, 0–1 (side-scrollers), and which level. Used by automated checks. */
  progress?: number;
  level?: number;
  update(dt: number, input: Input): void;
  draw(g: CanvasRenderingContext2D, t: number): void;
}

export type CreateGame = (seed: number, theme: Theme) => Game;

export interface Theme {
  accent: string;
  dark: boolean;
}

/** Small, fast seeded random generator (mulberry32): same seed, same level for both players in a race. */
export function rng(seed: number) {
  let a = seed >>> 0 || 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof rng>;

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  // Older phone browsers (Android WebView before Chrome 99, iOS before 16) have no roundRect.
  if (typeof g.roundRect === 'function') return void g.roundRect(x, y, w, h, r);
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Text in the games' shared chunky style. */
export function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, size = 10, color = '#fff', align: CanvasTextAlign = 'left') {
  g.font = `700 ${size}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(s, x, y);
}

/** Turns a CSS colour (including color-mix / var results) into something canvas accepts. */
export function resolveColor(css: string) {
  const probe = document.createElement('span');
  probe.style.color = css;
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c || '#4ade80';
}

export function shade(color: string, amount: number) {
  // amount -1..1: darken / lighten an rgb() colour
  const m = color.match(/\d+(\.\d+)?/g);
  if (!m) return color;
  const [r, g, b] = m.map(Number);
  const f = (v: number) => Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount);
  return `rgb(${f(r!)}, ${f(g!)}, ${f(b!)})`;
}
