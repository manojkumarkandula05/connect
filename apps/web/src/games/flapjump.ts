import { clamp, particles, popups, rng, shaker, text, type CreateGame, type Game, type Input } from './core';

/** Flap Jump: tap to flap between chimneys and hanging lanterns. Same course for everyone in a race. */
export const create: CreateGame = (seed, theme, size) => {
  const W = size?.width ?? 300;
  const H = size?.height ?? 520;
  const R = rng(seed);
  const GROUND = H - 54;
  const GAP0 = 150;
  const SPEED = 118;
  const fx = particles();
  const pops = popups();
  const shake = shaker();

  const bird = { x: W * 0.3, y: H * 0.42, vy: 0, rot: 0, flap: 0 };
  interface Col { x: number; gapY: number; gap: number; passed: boolean; amp: number; phase: number; spark: boolean; sparkTaken: boolean }
  const cols: Col[] = [];
  let next = W + 60;
  let n = 0;
  const spawn = () => {
    const gap = Math.max(108, GAP0 - n * 1.6);
    const gapY = R.int(90 + gap / 2, GROUND - 40 - gap / 2);
    cols.push({ x: next, gapY, gap, passed: false, amp: n > 12 ? R.int(0, Math.min(40, (n - 12) * 3)) : 0, phase: R.next() * 6, spark: R.chance(0.45), sparkTaken: false });
    next += R.int(168, 196);
    n++;
  };
  for (let i = 0; i < 4; i++) spawn();

  const clouds = Array.from({ length: 6 }, (_, i) => ({ x: R.next() * W, y: 30 + R.next() * (H * 0.4), s: 0.6 + R.next() * 0.8, k: i }));
  const city = Array.from({ length: 14 }, () => ({ w: 24 + R.next() * 34, h: 40 + R.next() * 90 }));
  let started = false;
  let t = 0;
  let scroll = 0;
  let dead = 0;
  const colGapY = (c: Col) => c.gapY + Math.sin(t * 1.6 + c.phase) * c.amp;

  const game: Game = {
    width: W,
    height: H,
    score: 0,
    over: false,
    bg: theme.dark ? '#0f1726' : '#bfe3ff',
    update(dt: number, input: Input) {
      t += dt;
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      const flap = input.pressed.has('a') || input.pressed.has('up') || input.pointer.tapped;
      if (dead) {
        dead += dt;
        bird.vy += 1100 * dt;
        bird.y = Math.min(GROUND - 10, bird.y + bird.vy * dt);
        bird.rot = Math.min(1.5, bird.rot + dt * 6);
        if (dead > 0.9) game.over = true;
        return;
      }
      if (!started) {
        bird.y = H * 0.42 + Math.sin(t * 3) * 6;
        bird.flap += dt * 8;
        if (flap) started = true;
        else return;
      }
      if (flap) {
        bird.vy = -285;
        bird.flap = 0;
        fx.burst(bird.x - 8, bird.y + 4, theme.dark ? '#e9eef8' : '#ffffff', 4, 50, { g: 60, life: 0.5, size: 2.2 });
      }
      bird.flap += dt * 14;
      bird.vy = Math.min(430, bird.vy + 980 * dt);
      bird.y += bird.vy * dt;
      bird.rot = clamp(bird.vy / 520, -0.45, 1.2);
      const sp = SPEED + Math.min(60, game.score * 1.2);
      scroll += sp * dt;
      for (const c of cols) c.x -= sp * dt;
      next -= sp * dt;
      while (cols.length && cols[0]!.x < -60) cols.shift();
      while (next < W + 220) spawn();
      for (const cl of clouds) {
        cl.x -= sp * dt * 0.15 * cl.s;
        if (cl.x < -60) cl.x = W + 40;
      }
      const hitR = 10;
      for (const c of cols) {
        const gy = colGapY(c);
        if (!c.passed && c.x + 26 < bird.x) {
          c.passed = true;
          game.score += 1;
          pops.add(bird.x, bird.y - 22, '+1', '#fff');
        }
        if (c.spark && !c.sparkTaken && Math.hypot(bird.x - (c.x + 26), bird.y - gy) < 20) {
          c.sparkTaken = true;
          game.score += 3;
          fx.burst(c.x + 26, gy, ['#ffe066', '#ffb703', '#fff'], 16, 120, { g: 40, shape: 'star', size: 2.6 });
          pops.add(c.x + 26, gy - 16, '+3', '#ffd43b', 11);
        }
        const inX = bird.x + hitR > c.x && bird.x - hitR < c.x + 52;
        if (inX && (bird.y - hitR < gy - c.gap / 2 || bird.y + hitR > gy + c.gap / 2)) die();
      }
      if (bird.y > GROUND - hitR || bird.y < -40) die();
    },
    draw(g: CanvasRenderingContext2D, time: number) {
      const o = shake.offset();
      g.save();
      g.translate(o.x, o.y);
      // Sky: day turning to dusk as the score climbs
      const dusk = Math.min(1, game.score / 40);
      const sky = g.createLinearGradient(0, 0, 0, H);
      if (theme.dark) {
        sky.addColorStop(0, '#0b1020');
        sky.addColorStop(1, '#1e2a4a');
      } else {
        sky.addColorStop(0, mix('#7cc6ff', '#f7a072', dusk));
        sky.addColorStop(1, mix('#d9f0ff', '#ffd7a8', dusk));
      }
      g.fillStyle = sky;
      g.fillRect(-10, -10, W + 20, H + 20);
      if (theme.dark)
        for (let i = 0; i < 40; i++) {
          g.fillStyle = `rgba(255,255,255,${0.3 + 0.3 * Math.sin(time * 2 + i)})`;
          g.fillRect((i * 73) % W, (i * 41) % (H * 0.5), 1.5, 1.5);
        }
      // clouds
      g.fillStyle = theme.dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.85)';
      for (const c of clouds) {
        g.beginPath();
        g.ellipse(c.x, c.y, 26 * c.s, 10 * c.s, 0, 0, Math.PI * 2);
        g.ellipse(c.x + 14 * c.s, c.y - 6 * c.s, 16 * c.s, 9 * c.s, 0, 0, Math.PI * 2);
        g.fill();
      }
      // far city (parallax)
      g.fillStyle = theme.dark ? '#18223a' : mix('#a9c9e6', '#c99a8a', dusk);
      let cx = -((scroll * 0.25) % 400);
      for (let k = 0; k < 3; k++)
        for (const b of city) {
          g.fillRect(cx, GROUND - b.h, b.w, b.h);
          if (theme.dark) {
            g.fillStyle = 'rgba(255,214,102,0.5)';
            for (let wy = GROUND - b.h + 8; wy < GROUND - 8; wy += 12) g.fillRect(cx + 6, wy, 3, 4);
            g.fillStyle = '#18223a';
          }
          cx += b.w + 4;
        }
      // columns: chimneys from below, lanterns from above
      for (const c of cols) {
        const gy = colGapY(c);
        const topH = gy - c.gap / 2;
        const botY = gy + c.gap / 2;
        brick(g, c.x, botY, 52, GROUND - botY, theme.dark);
        g.fillStyle = theme.dark ? '#7b3b2e' : '#9c4a35';
        g.fillRect(c.x - 5, botY, 62, 12);
        // smoke
        g.fillStyle = 'rgba(255,255,255,0.35)';
        for (let i = 0; i < 3; i++) {
          const k = (time * 0.8 + i / 3) % 1;
          g.beginPath();
          g.arc(c.x + 26 + Math.sin(k * 6 + c.phase) * 6, botY - k * 30, 4 + k * 6, 0, Math.PI * 2);
          g.globalAlpha = 0.5 * (1 - k);
          g.fill();
        }
        g.globalAlpha = 1;
        // hanging column with a lantern
        g.fillStyle = theme.dark ? '#2b3550' : '#46617a';
        g.fillRect(c.x + 6, -10, 40, topH + 10);
        g.fillStyle = theme.dark ? '#3a4766' : '#5b7a96';
        g.fillRect(c.x + 6, -10, 8, topH + 10);
        g.fillStyle = '#ffcf5a';
        g.shadowColor = '#ffcf5a';
        g.shadowBlur = 14;
        g.beginPath();
        g.ellipse(c.x + 26, topH - 6, 12, 9, 0, 0, Math.PI * 2);
        g.fill();
        g.shadowBlur = 0;
        if (c.spark && !c.sparkTaken) {
          const s = 7 + Math.sin(time * 6) * 1.5;
          g.save();
          g.translate(c.x + 26, gy);
          g.rotate(time * 2);
          g.fillStyle = '#ffd43b';
          g.shadowColor = '#ffd43b';
          g.shadowBlur = 12;
          g.beginPath();
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4;
            const r = k % 2 ? s * 0.45 : s;
            g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
          g.fill();
          g.restore();
        }
      }
      // ground
      g.fillStyle = theme.dark ? '#243022' : '#7fc46a';
      g.fillRect(-10, GROUND, W + 20, H - GROUND + 10);
      g.fillStyle = theme.dark ? '#1b2419' : '#5fa64d';
      for (let x = -((scroll % 24) + 24); x < W + 24; x += 24) g.fillRect(x, GROUND, 12, 6);
      g.fillStyle = theme.dark ? '#2e2a20' : '#d9b77a';
      g.fillRect(-10, GROUND + 14, W + 20, H);
      fx.draw(g);
      // the flier
      g.save();
      g.translate(bird.x, bird.y);
      g.rotate(bird.rot);
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.beginPath();
      g.ellipse(2, 13, 11, 3, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = theme.accent;
      g.beginPath();
      g.arc(0, 0, 13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.beginPath();
      g.arc(-4, -5, 5, 0, Math.PI * 2);
      g.fill();
      // wing
      const wing = Math.sin(bird.flap) * 0.9;
      g.fillStyle = shadeHex(theme.accent);
      g.beginPath();
      g.ellipse(-5, 2, 9, 5, wing, 0, Math.PI * 2);
      g.fill();
      // goggles + beak
      g.fillStyle = '#1b1f1a';
      g.fillRect(-1, -7, 13, 5);
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(7, -4.5, 3.2, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#1b1f1a';
      g.beginPath();
      g.arc(8, -4.5, 1.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ff9f1c';
      g.beginPath();
      g.moveTo(11, 0);
      g.lineTo(19, 3);
      g.lineTo(11, 6);
      g.fill();
      g.restore();
      pops.draw(g);
      g.restore();
      text(g, String(game.score), W / 2, 44, 30, '#fff', 'center');
      if (!started) {
        g.globalAlpha = 0.6 + Math.sin(time * 4) * 0.3;
        text(g, 'TAP TO FLAP', W / 2, H * 0.62, 14, theme.dark ? '#fff' : '#1b3a5c', 'center');
        g.globalAlpha = 1;
      }
    },
  };
  function die() {
    if (dead) return;
    dead = 0.0001;
    bird.vy = -200;
    shake.kick(9);
    navigator.vibrate?.(60);
    fx.burst(bird.x, bird.y, [theme.accent, '#fff', '#ffcf5a'], 26, 180, { life: 0.8 });
  }
  return game;
};

function brick(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, dark: boolean) {
  g.fillStyle = dark ? '#5a2d24' : '#b5573e';
  g.fillRect(x, y, w, h);
  g.fillStyle = dark ? '#4a241d' : '#9c4a35';
  for (let row = 0, yy = y + 12; yy < y + h; yy += 9, row++) {
    g.fillRect(x, yy, w, 1.5);
    for (let xx = x + (row % 2 ? 0 : 9); xx < x + w; xx += 18) g.fillRect(xx, yy, 1.5, 9);
  }
  g.fillStyle = 'rgba(255,255,255,0.08)';
  g.fillRect(x, y, 8, h);
}

function mix(a: string, b: string, k: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i]! - v) * k)).join(',')})`;
}
function shadeHex(c: string) {
  const m = c.match(/\d+/g);
  if (!m) return c;
  return `rgb(${m.slice(0, 3).map((v) => Math.round(Number(v) * 0.72)).join(',')})`;
}
