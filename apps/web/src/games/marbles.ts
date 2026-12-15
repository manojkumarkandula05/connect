import { particles, popups as popupKit, rng, shaker, text, type CreateGame, type Game, type Input } from './core';
import { palette } from './palette';
import { sfx } from './audio';
import { skin } from './skins';

/** Marble Chain: a chain of marbles rolls along a spiral; shoot marbles into it to make groups of three. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const R = rng(seed);
  const W = 320;
  const H = 460;
  const CX = 160;
  const CY = 196;
  const fx = particles();
  const pops = popupKit();
  const shake = shaker();
  let pushBack = 0;
  let recoil = 0;
  const RAD = 8;
  const D = 16;
  const BASE = [P.danger, P.gold, P.blue, P.accent, P.violet];
  const SETS: Record<string, string[]> = {
    candy: ['#ff8fc7', '#ffe08a', '#8fdcff', '#a8f0b0', '#c9a8ff'],
    planets: ['#c2703d', '#d9b26f', '#4a7bd1', '#7fb069', '#9b6bc9'],
  };
  /** Marble colours in the chosen set. */
  const ALL = new Proxy(BASE, { get: (tgt, k) => (SETS[skin('marbles', 'set')] ?? tgt)[k as unknown as number] ?? Reflect.get(tgt, k) }) as string[];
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
  let danger = 0;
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
    pops.add(p.x, p.y, combo > 1 ? `+${pts} ×${combo}` : `+${pts}`, combo > 1 ? ALL[c]! : P.ink, combo > 1 ? 13 : 11);
    fx.burst(p.x, p.y, [ALL[c]!, '#fff'], 8 + n * 3, 120 + combo * 30, { life: 0.7 });
    sfx(combo > 1 ? 'capture' : 'pop', 0.6 + combo * 0.2);
    shake.kick(1.5 + combo * 1.5);
    if (combo > 1) pushBack += 60 * combo;
    navigator.vibrate?.(10 * n);
    tail += n * D * 0.5; // the back of the chain closes part of the gap
    // The two sides now touch: if they match, that can set off another group (a combo).
    if (a > 0 && a < chain.length && chain[a - 1] === chain[a]) removeRuns(a, combo + 1);
  };

  const game: Game & { hud: string } = {
    width: W,
    height: H,
    score: 0,
    over: false,
    hud: 'Level 1',
    bg: P.bg,
    update(dt: number, input: Input) {
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      recoil = Math.max(0, recoil - dt * 6);
      if (clearT > 0) {
        if ((clearT -= dt) <= 0) {
          level++;
          sfx('level');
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
      if (pushBack > 0) {
        const k = Math.min(pushBack, dt * 240);
        pushBack -= k;
        tail -= k;
      }
      if (head >= LEN - 260 && Math.floor(performance.now() / 400) % 2 === 0) danger = 1;
      else danger = Math.max(0, danger - dt);
      const ease = Math.min(1, dt * 10);
      for (let i = 0; i < chain.length; i++) pos[i] = (pos[i] ?? tail + i * D) + (tail + i * D - pos[i]!) * ease;
      if (head >= LEN) {
        game.over = true;
        sfx('boom');
        shake.kick(8);
        return;
      }
      const ptr = input.pointer;
      if ((ptr.down || ptr.tapped || !ptr.released) && ptr.y < H - 70) aim = Math.atan2(ptr.y - CY, ptr.x - CX);
      if (input.held.has('left')) aim -= dt * 3;
      if (input.held.has('right')) aim += dt * 3;
      const swap = input.pressed.has('b') || (ptr.tapped && (Math.hypot(ptr.x - CX, ptr.y - CY) < 22 || ptr.y > H - 70));
      if (swap) sfx('flip', 0.5);
      if (swap) [current, nextC] = [nextC, current];
      else if (!shot && (input.pressed.has('a') || input.pressed.has('up') || ptr.tapped)) {
        sfx('whoosh', 0.5);
        shot = { x: CX + Math.cos(aim) * 20, y: CY + Math.sin(aim) * 20, vx: Math.cos(aim) * 520, vy: Math.sin(aim) * 520, c: current };
        recoil = 1;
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
                sfx('win');
                fx.burst(CX, CY, ALL, 60, 220, { shape: 'star', life: 1.2 });
                clearT = 1.5;
              }
              break;
            }
          }
      }
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      g.fillStyle = P.bg;
      g.fillRect(-10, -10, W + 20, H + 20);
      const o = shake.offset();
      g.save();
      g.translate(o.x, o.y);
      // soft vortex behind the spiral
      const vg = g.createRadialGradient(CX, CY, 10, CX, CY, 170);
      vg.addColorStop(0, theme.dark ? 'rgba(120,90,200,0.18)' : 'rgba(120,90,200,0.10)');
      vg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = vg;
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
      g.arc(end.x, end.y, 13 + Math.sin(t * 4) * 1.5, 0, Math.PI * 2);
      g.fill();
      if (danger) {
        g.strokeStyle = P.danger;
        g.lineWidth = 3;
        g.globalAlpha = danger;
        g.beginPath();
        g.arc(end.x, end.y, 18, 0, Math.PI * 2);
        g.stroke();
        g.globalAlpha = 1;
      }
      // aim guide
      if (!shot) {
        g.fillStyle = ALL[current]!;
        for (let d = 40; d < 300; d += 14) {
          const x = CX + Math.cos(aim) * d;
          const y = CY + Math.sin(aim) * d;
          if (x < 0 || x > W || y < 0 || y > H - 70) break;
          g.globalAlpha = 0.5 * (1 - d / 300);
          g.beginPath();
          g.arc(x, y, 2, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
      }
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
      marble(CX + Math.cos(aim) * (9 - recoil * 5), CY + Math.sin(aim) * (9 - recoil * 5), current, 9);
      marble(CX - Math.cos(aim) * 11, CY - Math.sin(aim) * 11, nextC, 5);
      if (shot) marble(shot.x, shot.y, shot.c);
      fx.draw(g);
      pops.draw(g);
      g.restore();
      // bottom tray: next marble, progress
      g.fillStyle = P.panel;
      g.fillRect(0, H - 62, W, 62);
      text(g, 'NEXT', 22, H - 40, 9, P.dim);
      marble(36, H - 22, nextC, 10);
      text(g, 'TAP HERE TO SWAP', W / 2, H - 30, 9, P.dim, 'center');
      const prog = Math.max(0, Math.min(1, (tail + (chain.length - 1) * D) / LEN));
      g.fillStyle = P.grid;
      g.fillRect(W / 2 - 70, H - 16, 140, 4);
      g.fillStyle = prog > 0.8 ? P.danger : P.accent;
      g.fillRect(W / 2 - 70, H - 16, 140 * prog, 4);
      text(g, `${chain.length}`, W - 22, H - 30, 14, P.ink, 'right');
      text(g, 'LEFT', W - 22, H - 14, 8, P.dim, 'right');
      text(g, game.hud, 8, 12, 10, P.dim);
      if (clearT > 0) text(g, 'Chain cleared!', W / 2, 40, 16, P.gold, 'center');
    },
  };
  return game;
};
