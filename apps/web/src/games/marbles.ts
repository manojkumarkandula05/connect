import { rng, text, type CreateGame, type Input } from './core';
import { palette } from './palette';

/** Marble Chain: a chain of marbles rolls along a spiral; shoot marbles into it to make groups of three. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const R = rng(seed);
  const W = 320;
  const H = 320;
  const CX = 160;
  const CY = 165;
  const RAD = 8;
  const D = 16;
  const ALL = [P.danger, P.gold, P.blue, P.accent, P.violet];
  let level = 1;
  let colors = 4;

  // Spiral path, sampled by arc length.
  const pts: { x: number; y: number; s: number }[] = [];
  {
    let s = 0;
    let prev: { x: number; y: number } | null = null;
    for (let i = 0; i <= 3000; i++) {
      const k = i / 3000;
      const a = -Math.PI / 2 + k * Math.PI * 2 * 2.15;
      const r = 150 - k * 98;
      const p = { x: CX + Math.cos(a) * r, y: CY + Math.sin(a) * r * 0.93 };
      if (prev) s += Math.hypot(p.x - prev.x, p.y - prev.y);
      pts.push({ ...p, s });
      prev = p;
    }
  }
  const LEN = pts[pts.length - 1]!.s;
  const at = (s: number) => {
    if (s <= 0) return pts[0]!;
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (pts[m]!.s < s) lo = m + 1;
      else hi = m;
    }
    return pts[Math.min(lo, pts.length - 1)]!;
  };

  let chain: number[] = [];
  /** Where each marble is drawn: eases toward its place in the chain, so gaps close by rolling instead of jumping. */
  let pos: number[] = [];
  let tail = 0;
  let speed = 0;
  let current = 0;
  let nextC = 0;
  let shot: { x: number; y: number; vx: number; vy: number; c: number } | null = null;
  let aim = -Math.PI / 2;
  let popups: { x: number; y: number; text: string; t: number }[] = [];
  let clearT = 0;

  const present = () => [...new Set(chain)];
  const pickColor = () => (chain.length ? R.pick(present()) : R.int(0, colors - 1));
  const startLevel = () => {
    colors = Math.min(ALL.length, 3 + Math.ceil(level / 2));
    const n = 34 + level * 8;
    chain = [];
    for (let i = 0; i < n; i++) {
      const prev = chain[i - 1];
      chain.push(prev !== undefined && R.chance(0.35) ? prev : R.int(0, colors - 1));
    }
    tail = -n * D;
    pos = chain.map((_, i) => tail + i * D);
    speed = 0;
    current = pickColor();
    nextC = pickColor();
  };
  startLevel();

  const removeRuns = (idx: number, combo: number): void => {
    if (idx < 0 || idx >= chain.length) return;
    const c = chain[idx]!;
    let a = idx;
    let b = idx;
    while (a > 0 && chain[a - 1] === c) a--;
    while (b < chain.length - 1 && chain[b + 1] === c) b++;
    const n = b - a + 1;
    if (n < 3) return;
    const p = at(tail + idx * D);
    chain.splice(a, n);
    pos.splice(a, n);
    const pts = n * 10 * combo;
    game.score += pts;
    popups.push({ x: p.x, y: p.y, text: combo > 1 ? `+${pts} ×${combo}` : `+${pts}`, t: 0.8 });
    tail += n * D * 0.5; // the back of the chain closes part of the gap
    // The two sides now touch: if they match, that can set off another group (a combo).
    if (a > 0 && a < chain.length && chain[a - 1] === chain[a]) removeRuns(a, combo + 1);
  };

  const game = {
    width: W,
    height: H,
    score: 0,
    over: false,
    hud: 'Level 1',
    update(dt: number, input: Input) {
      popups = popups.filter((p) => (p.t -= dt) > 0);
      if (clearT > 0) {
        if ((clearT -= dt) <= 0) {
          level++;
          game.hud = `Level ${level}`;
          startLevel();
        }
        return;
      }
      // Roll in fast, then creep.
      const head = tail + (chain.length - 1) * D;
      const target = head < 140 ? 160 : 11 + level * 2.5;
      speed += (target - speed) * Math.min(1, dt * 2);
      tail += speed * dt;
      const ease = Math.min(1, dt * 10);
      for (let i = 0; i < chain.length; i++) pos[i] = (pos[i] ?? tail + i * D) + (tail + i * D - pos[i]!) * ease;
      if (head >= LEN) {
        game.over = true;
        return;
      }
      const ptr = input.pointer;
      if (ptr.down || ptr.tapped) aim = Math.atan2(ptr.y - CY, ptr.x - CX);
      if (input.held.has('left')) aim -= dt * 3;
      if (input.held.has('right')) aim += dt * 3;
      const swap = input.pressed.has('b') || (ptr.tapped && Math.hypot(ptr.x - CX, ptr.y - CY) < 22);
      if (swap) [current, nextC] = [nextC, current];
      else if (!shot && (input.pressed.has('a') || input.pressed.has('up') || ptr.tapped)) {
        shot = { x: CX + Math.cos(aim) * 20, y: CY + Math.sin(aim) * 20, vx: Math.cos(aim) * 460, vy: Math.sin(aim) * 460, c: current };
        current = nextC;
        nextC = pickColor();
      }
      if (shot) {
        shot.x += shot.vx * dt;
        shot.y += shot.vy * dt;
        if (shot.x < -10 || shot.y < -10 || shot.x > W + 10 || shot.y > H + 10) shot = null;
        else
          for (let i = 0; i < chain.length; i++) {
            const s = pos[i]!;
            if (s < 0) continue;
            const p = at(s);
            if (Math.hypot(p.x - shot.x, p.y - shot.y) < RAD * 2) {
              const ahead = at(s + D / 2);
              const after = Math.hypot(ahead.x - shot.x, ahead.y - shot.y) < Math.hypot(at(s - D / 2).x - shot.x, at(s - D / 2).y - shot.y);
              const idx = after ? i + 1 : i;
              chain.splice(idx, 0, shot.c);
              pos.splice(idx, 0, after ? s + D / 2 : s - D / 2);
              shot = null;
              removeRuns(idx, 1);
              if (!present().includes(current)) current = pickColor();
              if (!present().includes(nextC)) nextC = pickColor();
              if (!chain.length) {
                game.score += 500 * level;
                clearT = 1.5;
              }
              break;
            }
          }
      }
    },
    draw(g: CanvasRenderingContext2D) {
      g.fillStyle = P.bg;
      g.fillRect(0, 0, W, H);
      // groove
      g.strokeStyle = P.panel;
      g.lineWidth = RAD * 2 + 6;
      g.lineCap = 'round';
      g.beginPath();
      pts.forEach((p, i) => (i % 10 === 0 ? (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)) : 0));
      g.stroke();
      const end = pts[pts.length - 1]!;
      g.fillStyle = theme.dark ? '#000' : '#2a2f29';
      g.beginPath();
      g.arc(end.x, end.y, 13, 0, Math.PI * 2);
      g.fill();
      const marble = (x: number, y: number, c: number, r = RAD) => {
        const grd = g.createRadialGradient(x - r / 3, y - r / 3, 1, x, y, r);
        grd.addColorStop(0, '#fff');
        grd.addColorStop(0.25, ALL[c]!);
        grd.addColorStop(1, 'rgba(0,0,0,0.55)');
        g.fillStyle = ALL[c]!;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = grd;
        g.globalAlpha = 0.55;
        g.fill();
        g.globalAlpha = 1;
      };
      chain.forEach((c, i) => {
        const s = pos[i]!;
        if (s < 0) return;
        const p = at(s);
        marble(p.x, p.y, c);
      });
      // shooter
      g.fillStyle = P.panel;
      g.beginPath();
      g.arc(CX, CY, 22, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = P.accent;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(CX + Math.cos(aim) * 24, CY + Math.sin(aim) * 24);
      g.lineTo(CX + Math.cos(aim) * 34, CY + Math.sin(aim) * 34);
      g.stroke();
      marble(CX + Math.cos(aim) * 9, CY + Math.sin(aim) * 9, current, 9);
      marble(CX - Math.cos(aim) * 11, CY - Math.sin(aim) * 11, nextC, 5);
      if (shot) marble(shot.x, shot.y, shot.c);
      for (const p of popups) text(g, p.text, p.x, p.y - (0.8 - p.t) * 30, 11, P.ink, 'center');
      text(g, game.hud, 8, 12, 10, P.dim);
      if (clearT > 0) text(g, 'Chain cleared!', W / 2, 40, 16, P.gold, 'center');
    },
  };
  return game;
};
