/** Shared pieces for the canvas games: input, seeded randomness and a few drawing helpers. */

export type Key = 'left' | 'right' | 'up' | 'down' | 'a' | 'b' | 'c';

export interface Input {
  /** Keys held down right now. */
  held: Set<Key>;
  /** Keys that went down since the last frame. */
  pressed: Set<Key>;
  /** Pointer in game coordinates. `tapped` is true for one frame after a press. */
  pointer: { x: number; y: number; down: boolean; tapped: boolean; released?: boolean; startX?: number; startY?: number; startT?: number; right?: boolean };
  /** Mouse movement while the pointer is locked to the game (desktop mouse-look), in pixels; the game resets it. */
  look: number;
  /** Analog stick, -1..1 on each axis (touch thumb-stick); 0 when not used. */
  stick: { x: number; y: number };
}

export interface Game {
  readonly width: number;
  readonly height: number;
  score: number;
  over: boolean;
  /** Colour around the game, so it fills the screen edge to edge. */
  bg?: string;
  /** Short line shown over the game (level, lives…). */
  hud?: string;
  /** How far through the current level, 0–1 (side-scrollers), and which level. Used by automated checks. */
  progress?: number;
  level?: number;
  update(dt: number, input: Input): void;
  draw(g: CanvasRenderingContext2D, t: number): void;
}

export type CreateGame = (seed: number, theme: Theme, size?: { width: number; height: number }) => Game;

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

/** Sparks, dust and confetti: a tiny particle system the games share. */
export interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; g: number; shape?: 'dot' | 'square' | 'star' }
export function particles() {
  const list: Particle[] = [];
  return {
    list,
    burst(x: number, y: number, color: string | string[], n = 12, speed = 90, opts: { g?: number; life?: number; size?: number; shape?: Particle['shape']; up?: number } = {}) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.35 + Math.random() * 0.65);
        const life = (opts.life ?? 0.6) * (0.6 + Math.random() * 0.6);
        list.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (opts.up ?? 0), life, max: life, size: (opts.size ?? 2.2) * (0.6 + Math.random() * 0.8), color: Array.isArray(color) ? color[i % color.length]! : color, g: opts.g ?? 160, shape: opts.shape });
      }
    },
    update(dt: number) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i]!;
        p.life -= dt;
        if (p.life <= 0) {
          list.splice(i, 1);
          continue;
        }
        p.vy += p.g * dt;
        p.vx *= 1 - dt * 1.5;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    },
    draw(g: CanvasRenderingContext2D, ox = 0, oy = 0) {
      for (const p of list) {
        g.globalAlpha = Math.min(1, (p.life / p.max) * 1.6);
        g.fillStyle = p.color;
        const s = p.size * (0.5 + (p.life / p.max) * 0.5);
        if (p.shape === 'square') g.fillRect(p.x - ox - s / 2, p.y - oy - s / 2, s, s);
        else if (p.shape === 'star') {
          g.beginPath();
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4;
            const rr = k % 2 ? s * 0.45 : s * 1.3;
            g.lineTo(p.x - ox + Math.cos(a) * rr, p.y - oy + Math.sin(a) * rr);
          }
          g.fill();
        } else {
          g.beginPath();
          g.arc(p.x - ox, p.y - oy, s, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.globalAlpha = 1;
    },
  };
}

/** Screen shake: call kick() on impacts, apply offset() before drawing. */
export function shaker() {
  let amount = 0;
  return {
    kick(a: number) {
      amount = Math.max(amount, a);
    },
    update(dt: number) {
      amount = Math.max(0, amount - dt * 30);
    },
    offset() {
      return amount ? { x: (Math.random() - 0.5) * amount, y: (Math.random() - 0.5) * amount } : { x: 0, y: 0 };
    },
  };
}

/** Floating "+100" labels. */
export function popups() {
  const list: { x: number; y: number; text: string; color: string; life: number; size: number }[] = [];
  return {
    add(x: number, y: number, s: string, color = '#fff', size = 9) {
      list.push({ x, y, text: s, color, life: 0.9, size });
    },
    update(dt: number) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i]!;
        p.life -= dt;
        p.y -= dt * 28;
        if (p.life <= 0) list.splice(i, 1);
      }
    },
    draw(g: CanvasRenderingContext2D, ox = 0, oy = 0) {
      for (const p of list) {
        g.globalAlpha = Math.min(1, p.life * 2.5);
        text(g, p.text, p.x - ox, p.y - oy, p.size + (1 - p.life) * 2, p.color, 'center');
      }
      g.globalAlpha = 1;
    },
  };
}

export const ease = {
  outBack: (t: number) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOut: (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
};
