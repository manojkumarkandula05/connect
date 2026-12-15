import { clamp, particles, popups, rng, shaker, text, type CreateGame, type Game, type Input } from './core';
import { sfx } from './audio';
import { skin } from './skins';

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
        sfx('jump', 0.7);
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
          sfx('tick');
          game.score += 1;
          pops.add(bird.x, bird.y - 22, '+1', '#fff');
        }
        if (c.spark && !c.sparkTaken && Math.hypot(bird.x - (c.x + 26), bird.y - gy) < 20) {
          c.sparkTaken = true;
          game.score += 3;
          sfx('coin');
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
      const th = skin('flapjump', 'theme');
      const day = th === 'day' && !theme.dark;
      const look = th === 'day' && theme.dark ? 'night' : th;
      const dusk = Math.min(1, game.score / 40);
      // ── sky
      const sky = g.createLinearGradient(0, 0, 0, H);
      const skies: Record<string, [string, string]> = {
        night: ['#0b1020', '#1e2a4a'],
        sunset: ['#2b1846', '#ff9a62'],
        candy: ['#ffc6e5', '#c9f5ee'],
        space: ['#030312', '#1a1240'],
      };
      if (day) {
        sky.addColorStop(0, mix('#7cc6ff', '#f7a072', dusk));
        sky.addColorStop(1, mix('#d9f0ff', '#ffd7a8', dusk));
      } else {
        sky.addColorStop(0, skies[look]![0]);
        sky.addColorStop(1, skies[look]![1]);
      }
      g.fillStyle = sky;
      g.fillRect(-10, -10, W + 20, H + 20);
      if (look === 'night' || look === 'space')
        for (let i = 0; i < (look === 'space' ? 90 : 40); i++) {
          g.fillStyle = `rgba(255,255,255,${0.3 + 0.3 * Math.sin(time * 2 + i)})`;
          const sx = (((i * 73) % W) - scroll * (look === 'space' ? 0.05 * ((i % 3) + 1) : 0) + W * 4) % W;
          g.fillRect(sx, (i * 41) % (H * (look === 'space' ? 0.9 : 0.5)), i % 7 ? 1.2 : 2, i % 7 ? 1.2 : 2);
        }
      if (look === 'sunset') {
        const sun = g.createRadialGradient(W * 0.7, GROUND - 60, 4, W * 0.7, GROUND - 60, 70);
        sun.addColorStop(0, '#fff3c4');
        sun.addColorStop(0.4, '#ffb36b');
        sun.addColorStop(1, 'rgba(255,120,80,0)');
        g.fillStyle = sun;
        g.fillRect(0, 0, W, H);
        g.fillStyle = 'rgba(255,90,140,0.25)';
        for (let i = 0; i < 6; i++) g.fillRect(0, GROUND - 70 + i * 9, W, 3);
      }
      if (look === 'space') {
        g.fillStyle = '#6b5cff';
        g.beginPath();
        g.arc(W * 0.78 - ((scroll * 0.03) % (W + 120)) + 60, H * 0.22, 34, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.beginPath();
        g.ellipse(W * 0.78 - ((scroll * 0.03) % (W + 120)) + 60, H * 0.22, 56, 9, -0.3, 0, Math.PI * 2);
        g.fill();
      }
      // ── clouds
      if (look !== 'space') {
        g.fillStyle = look === 'night' ? 'rgba(255,255,255,0.06)' : look === 'candy' ? 'rgba(255,255,255,0.95)' : look === 'sunset' ? 'rgba(255,190,170,0.5)' : 'rgba(255,255,255,0.85)';
        for (const c of clouds) {
          g.beginPath();
          g.ellipse(c.x, c.y, 26 * c.s, 10 * c.s, 0, 0, Math.PI * 2);
          g.ellipse(c.x + 14 * c.s, c.y - 6 * c.s, 16 * c.s, 9 * c.s, 0, 0, Math.PI * 2);
          g.fill();
        }
      }
      // ── far skyline (parallax)
      const farCol: Record<string, string> = { night: '#18223a', sunset: '#4a1f4f', candy: '#f7a8cf', space: '#2a2550' };
      g.fillStyle = day ? mix('#a9c9e6', '#c99a8a', dusk) : farCol[look]!;
      let cx = -((scroll * 0.25) % 400);
      for (let k = 0; k < 3; k++)
        for (const b of city) {
          if (look === 'candy') {
            g.beginPath();
            g.ellipse(cx + b.w / 2, GROUND, b.w * 0.8, b.h * 0.6, 0, Math.PI, 0);
            g.fill();
          } else if (look === 'space') {
            g.beginPath();
            g.arc(cx + b.w / 2, GROUND + b.h * 0.2, b.w * 0.7, Math.PI, 0);
            g.fill();
          } else {
            g.fillRect(cx, GROUND - b.h, b.w, b.h);
            if (look === 'night') {
              g.fillStyle = 'rgba(255,214,102,0.5)';
              for (let wy = GROUND - b.h + 8; wy < GROUND - 8; wy += 12) g.fillRect(cx + 6, wy, 3, 4);
              g.fillStyle = farCol.night!;
            }
          }
          cx += b.w + 4;
        }
      // ── columns
      for (const c of cols) {
        const gy = colGapY(c);
        const topH = gy - c.gap / 2;
        const botY = gy + c.gap / 2;
        poles(g, look, day, c.x, topH, botY, GROUND, time, c.phase);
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
      // ── ground
      const grounds: Record<string, [string, string, string]> = {
        day: ['#7fc46a', '#5fa64d', '#d9b77a'],
        night: ['#243022', '#1b2419', '#2e2a20'],
        sunset: ['#3a1d3f', '#2a1230', '#1d0d22'],
        candy: ['#ffffff', '#ff9ecd', '#7b4a2e'],
        space: ['#6d6f7d', '#575a68', '#3c3e48'],
      };
      const gr = grounds[day ? 'day' : look]!;
      g.fillStyle = gr[0];
      g.fillRect(-10, GROUND, W + 20, H - GROUND + 10);
      g.fillStyle = gr[1];
      for (let x = -((scroll % 24) + 24); x < W + 24; x += 24) {
        if (look === 'space') {
          g.beginPath();
          g.ellipse(x + 6, GROUND + 9, 6, 2.5, 0, 0, Math.PI * 2);
          g.fill();
        } else g.fillRect(x, GROUND, 12, 6);
      }
      g.fillStyle = gr[2];
      g.fillRect(-10, GROUND + 14, W + 20, H);
      fx.draw(g);
      // ── the flier
      g.save();
      g.translate(bird.x, bird.y);
      g.rotate(bird.rot);
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.beginPath();
      g.ellipse(2, 13, 11, 3, 0, 0, Math.PI * 2);
      g.fill();
      flier(g, skin('flapjump', 'bird'), Math.sin(bird.flap) * 0.9, time, theme.accent);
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
    sfx('hit');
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

/** The obstacles, drawn to match the theme. */
function poles(g: CanvasRenderingContext2D, look: string, day: boolean, x: number, topH: number, botY: number, GROUND: number, time: number, phase: number) {
  if (look === 'candy') {
    // candy canes
    for (const [y0, h] of [[-10, topH + 10], [botY, GROUND - botY]] as const) {
      g.save();
      g.beginPath();
      g.rect(x + 8, y0, 36, h);
      g.clip();
      g.fillStyle = '#ffffff';
      g.fillRect(x + 8, y0, 36, h);
      g.fillStyle = '#ff4f8b';
      for (let k = -2; k < h / 14 + 2; k++) {
        g.beginPath();
        g.moveTo(x + 8, y0 + k * 14);
        g.lineTo(x + 44, y0 + k * 14 - 14);
        g.lineTo(x + 44, y0 + k * 14 - 6);
        g.lineTo(x + 8, y0 + k * 14 + 8);
        g.fill();
      }
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(x + 12, y0, 5, h);
      g.restore();
    }
    g.fillStyle = '#ff9ecd';
    g.beginPath();
    g.ellipse(x + 26, botY, 24, 9, 0, Math.PI, 0);
    g.fill();
    g.beginPath();
    g.ellipse(x + 26, topH, 24, 9, 0, 0, Math.PI);
    g.fill();
    return;
  }
  if (look === 'space') {
    // metal pylons with glowing tips
    for (const [y0, h, tip] of [[-10, topH + 10, topH], [botY, GROUND - botY, botY]] as const) {
      const grd = g.createLinearGradient(x + 6, 0, x + 46, 0);
      grd.addColorStop(0, '#3c4152');
      grd.addColorStop(0.4, '#9aa3b8');
      grd.addColorStop(1, '#2a2e3b');
      g.fillStyle = grd;
      g.fillRect(x + 8, y0, 36, h);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let yy = y0 + 10; yy < y0 + h; yy += 22) g.fillRect(x + 8, yy, 36, 2);
      g.fillStyle = '#9b7bff';
      g.shadowColor = '#9b7bff';
      g.shadowBlur = 16;
      g.fillRect(x + 4, tip - 4, 44, 8);
      g.shadowBlur = 0;
    }
    return;
  }
  if (look === 'night' || look === 'sunset') {
    // neon towers
    const neon = look === 'night' ? '#19e3ff' : '#ff5fa2';
    for (const [y0, h] of [[-10, topH + 10], [botY, GROUND - botY]] as const) {
      g.fillStyle = look === 'night' ? '#141b33' : '#2a1230';
      g.fillRect(x + 6, y0, 40, h);
      g.fillStyle = 'rgba(255,214,102,0.55)';
      for (let yy = y0 + 8; yy < y0 + h - 6; yy += 12) for (let xx = x + 11; xx < x + 42; xx += 10) if (((xx * 7 + yy * 3) | 0) % 3) g.fillRect(xx, yy, 4, 5);
    }
    g.strokeStyle = neon;
    g.shadowColor = neon;
    g.shadowBlur = 12;
    g.lineWidth = 2;
    g.strokeRect(x + 6, -12, 40, topH + 12);
    g.strokeRect(x + 6, botY, 40, GROUND - botY + 4);
    g.shadowBlur = 0;
    return;
  }
  // day: chimneys from below, lanterns hanging from above
  brick(g, x, botY, 52, GROUND - botY, !day);
  g.fillStyle = day ? '#9c4a35' : '#7b3b2e';
  g.fillRect(x - 5, botY, 62, 12);
  g.fillStyle = 'rgba(255,255,255,0.35)';
  for (let i = 0; i < 3; i++) {
    const k = (time * 0.8 + i / 3) % 1;
    g.beginPath();
    g.arc(x + 26 + Math.sin(k * 6 + phase) * 6, botY - k * 30, 4 + k * 6, 0, Math.PI * 2);
    g.globalAlpha = 0.5 * (1 - k);
    g.fill();
  }
  g.globalAlpha = 1;
  g.fillStyle = day ? '#46617a' : '#2b3550';
  g.fillRect(x + 6, -10, 40, topH + 10);
  g.fillStyle = day ? '#5b7a96' : '#3a4766';
  g.fillRect(x + 6, -10, 8, topH + 10);
  g.fillStyle = '#ffcf5a';
  g.shadowColor = '#ffcf5a';
  g.shadowBlur = 14;
  g.beginPath();
  g.ellipse(x + 26, topH - 6, 12, 9, 0, 0, Math.PI * 2);
  g.fill();
  g.shadowBlur = 0;
}

/** The player's flier, centred on 0,0 facing right. */
function flier(g: CanvasRenderingContext2D, kind: string, wing: number, time: number, accent: string) {
  const eye = (x: number, y: number, r = 3.2) => {
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1b1f1a';
    g.beginPath();
    g.arc(x + 1, y, r * 0.47, 0, Math.PI * 2);
    g.fill();
  };
  const body = (c: string, r = 13) => {
    const grd = g.createRadialGradient(-4, -5, 2, 0, 0, r + 2);
    grd.addColorStop(0, '#ffffff');
    grd.addColorStop(0.3, c);
    grd.addColorStop(1, shadeHex(c.startsWith('#') ? hexRgb(c) : c));
    g.fillStyle = grd;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
  };
  if (kind === 'rocket') {
    g.fillStyle = '#ffb020';
    g.beginPath();
    g.moveTo(-12, -5);
    g.lineTo(-22 - Math.random() * 8, 0);
    g.lineTo(-12, 5);
    g.fill();
    g.fillStyle = '#e8ecf2';
    g.beginPath();
    g.ellipse(0, 0, 15, 8, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e5484d';
    g.beginPath();
    g.moveTo(15, 0);
    g.lineTo(7, -7);
    g.lineTo(7, 7);
    g.fill();
    g.beginPath();
    g.moveTo(-8, -7);
    g.lineTo(-14, -13 - wing * 3);
    g.lineTo(-3, -7);
    g.moveTo(-8, 7);
    g.lineTo(-14, 13 + wing * 3);
    g.lineTo(-3, 7);
    g.fill();
    g.fillStyle = '#3d8bfd';
    g.beginPath();
    g.arc(2, 0, 3.2, 0, Math.PI * 2);
    g.fill();
    return;
  }
  if (kind === 'ghost') {
    g.globalAlpha = 0.92;
    g.fillStyle = '#f1f1ff';
    g.beginPath();
    g.arc(0, -2, 12, Math.PI, 0);
    for (let i = 0; i <= 4; i++) g.lineTo(12 - i * 6, 10 + (i % 2 ? -3 : 2) + Math.sin(time * 10 + i) * 1.5);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = '#1b1f1a';
    g.beginPath();
    g.ellipse(3, -3, 2, 3, 0, 0, Math.PI * 2);
    g.ellipse(9, -3, 2, 3, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(6, 3, 2, 1.6, 0, 0, Math.PI * 2);
    g.fill();
    return;
  }
  if (kind === 'bee') {
    g.fillStyle = 'rgba(220,240,255,0.75)';
    g.beginPath();
    g.ellipse(-3, -10, 6, 9, -0.5 + wing * 0.6, 0, Math.PI * 2);
    g.ellipse(4, -10, 5, 8, 0.4 - wing * 0.6, 0, Math.PI * 2);
    g.fill();
    g.save();
    g.beginPath();
    g.ellipse(0, 0, 14, 11, 0, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = '#f5c518';
    g.fillRect(-15, -12, 30, 24);
    g.fillStyle = '#222';
    for (let i = -10; i < 10; i += 8) g.fillRect(i, -12, 4, 24);
    g.restore();
    g.fillStyle = '#222';
    g.beginPath();
    g.moveTo(-14, 0);
    g.lineTo(-19, -1);
    g.lineTo(-14, 3);
    g.fill();
    eye(8, -3, 3);
    return;
  }
  if (kind === 'owl') {
    body('#9c6b3f', 13);
    g.fillStyle = '#e9d3b4';
    g.beginPath();
    g.ellipse(2, 4, 8, 7, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#6e4a2a';
    g.beginPath();
    g.moveTo(-8, -10);
    g.lineTo(-5, -17);
    g.lineTo(-2, -11);
    g.moveTo(6, -11);
    g.lineTo(9, -17);
    g.lineTo(11, -9);
    g.fill();
    g.fillStyle = '#6e4a2a';
    g.beginPath();
    g.ellipse(-6, 3, 8, 5, wing, 0, Math.PI * 2);
    g.fill();
    eye(0, -4, 4);
    eye(8, -4, 4);
    g.fillStyle = '#ff9f1c';
    g.beginPath();
    g.moveTo(3, 0);
    g.lineTo(5, 4);
    g.lineTo(7, 0);
    g.fill();
    return;
  }
  // chick (default): round, with goggles
  body(kind === 'chick' ? '#ffd23f' : accent, 13);
  g.fillStyle = '#f0a500';
  g.beginPath();
  g.ellipse(-5, 2, 9, 5, wing, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1b1f1a';
  g.fillRect(-1, -7, 13, 5);
  eye(7, -4.5);
  g.fillStyle = '#ff7a1c';
  g.beginPath();
  g.moveTo(11, 0);
  g.lineTo(19, 3);
  g.lineTo(11, 6);
  g.fill();
  g.fillStyle = '#ffd23f';
  g.beginPath();
  g.moveTo(-2, -12);
  g.quadraticCurveTo(0, -19, 3, -12);
  g.fill();
}

function hexRgb(h: string) {
  return `rgb(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',')})`;
}
