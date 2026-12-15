import { clamp, particles, popups, rng, roundRect, shaker, text, type CreateGame, type Game, type Input } from './core';
import { moveBody, overlap } from './platform';
import { palette } from './palette';
import { skin } from './skins';
import { sfx } from './audio';

/** Hop Quest: run and jump across the hills, pop crates for gems, stomp beetles, reach the beacon. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const T = 16;
  const ROWS = 14;
  const VW = 400;
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  let coins: { x: number; y: number; taken: boolean }[] = [];
  let starCrates = new Set<string>();
  let star: { x: number; y: number; vx: number; vy: number; w: number; h: number } | null = null;
  let power = 0;
  let coinCount = 0;
  let wasGround = true;
  const VH = 224;
  let level = 1;
  let cols = 0;
  let tiles: number[][] = []; // 0 air, 1 ground, 2 brick, 3 crate, 4 used crate
  let gems: { x: number; y: number; taken: boolean; pop?: number }[] = [];
  let beetles: { x: number; y: number; w: number; h: number; vx: number; vy: number; dead: number }[] = [];
  let beacon = 0;
  let checkpoint = 0;
  const hero = { x: 32, y: 100, w: 11, h: 14, vx: 0, vy: 0 };
  let face = 1;
  let lives = 3;
  let time = 300;
  let ground = false;
  let jumpBuffer = 0; // a jump pressed just before landing still counts
  let jumpHold = 0;
  let hurt = 0;
  let cam = 0;
  let won = 0;
  let clouds: { x: number; y: number; w: number }[] = [];

  const build = () => {
    const R = rng(seed + level * 7717);
    cols = 170 + level * 25;
    tiles = Array.from({ length: ROWS }, () => Array(cols).fill(0));
    gems = [];
    beetles = [];
    coins = [];
    starCrates = new Set();
    star = null;
    power = 0;
    const arc = (x0: number, len: number, top: number) => {
      for (let i = 0; i < len; i++) coins.push({ x: (x0 + i) * T + 5, y: (top - 2) * T - Math.sin((i / Math.max(1, len - 1)) * Math.PI) * 26, taken: false });
    };
    clouds = Array.from({ length: 12 }, () => ({ x: R.int(0, cols * T), y: R.int(10, 70), w: R.int(24, 48) }));
    let h = 12;
    const fill = (x: number, top: number) => {
      for (let y = top; y < ROWS; y++) tiles[y]![x] = 1;
    };
    let x = 0;
    for (; x < 12; x++) fill(x, h);
    while (x < cols - 16) {
      const kind = R.int(0, 9);
      if (kind <= 1) {
        const gap = R.int(2, 3); // gap: always clearable at walking speed
        arc(x - 1, gap + 2, h);
        x += gap;
        for (let i = 0; i < 3; i++) fill(x++, h); // and a landing wide enough to stop on
      } else if (kind <= 3) {
        h = clamp(h + R.pick([-2, -1, 1, 2]), 8, 12);
        const n = R.int(4, 7);
        if (R.chance(0.5)) for (let i = 1; i < n - 1; i++) coins.push({ x: (x + i) * T + 5, y: (h - 2) * T + 2, taken: false });
        for (let i = 0; i < n; i++) fill(x++, h);
      } else if (kind <= 5) {
        // floating row of bricks with crates
        const len = R.int(4, 6);
        const row = h - 4;
        for (let i = 0; i < len; i++) {
          fill(x + i, h);
          tiles[row]![x + i] = R.chance(0.35) ? 3 : 2;
          if (tiles[row]![x + i] === 3 && R.chance(0.22)) starCrates.add(`${x + i},${row}`);
        }
        if (R.chance(0.5)) for (let i = 1; i < len - 1; i++) gems.push({ x: (x + i) * T + 4, y: (row - 2) * T + 4, taken: false });
        x += len;
      } else if (kind <= 7) {
        const len = R.int(6, 9);
        for (let i = 0; i < len; i++) fill(x + i, h);
        for (let i = 0; i < Math.min(3, 1 + Math.floor(level / 2)); i++)
          if (R.chance(0.7)) beetles.push({ x: (x + 2 + i * 2) * T, y: (h - 1) * T, w: 13, h: 10, vx: -28 - level * 4, vy: 0, dead: 0 });
        x += len;
      } else {
        // a staircase
        const steps = Math.min(R.int(2, 4), h - 6); // never climb out of the top of the screen
        if (steps < 2) {
          for (let i = 0; i < 3; i++) fill(x++, h);
          continue;
        }
        for (let i = 0; i < steps; i++) fill(x++, h - i);
        h = h - steps + 1;
        for (let i = 0; i < 3; i++) fill(x++, h);
        gems.push({ x: (x - 2) * T + 4, y: (h - 3) * T, taken: false });
      }
    }
    for (; x < cols; x++) fill(x, h);
    beacon = (cols - 6) * T;
    checkpoint = 32;
    time = 300;
    respawn();
  };
  const topAt = (px: number) => {
    const tx = Math.floor(px / T);
    for (let y = 0; y < ROWS; y++) if (tiles[y]?.[tx] === 1) return y * T;
    return ROWS * T;
  };
  const respawn = () => {
    hero.x = checkpoint;
    hero.y = topAt(checkpoint + 5) - hero.h - 1;
    hero.vx = 0;
    hero.vy = 0;
    hurt = 1.5;
  };
  const solid = (tx: number, ty: number) => tx < 0 || (ty >= 0 && ty < ROWS && tiles[ty]![tx]! > 0);
  const die = () => {
    sfx('boom', 0.7);
    fx.burst(hero.x + 5, hero.y + 7, [P.accent, P.danger, '#fff'], 24, 140, { life: 0.8 });
    shake.kick(7);
    navigator.vibrate?.(80);
    power = 0;
    lives--;
    if (lives <= 0) game.over = true;
    else respawn();
  };
  build();

  const game: Game & { progress: number; level: number } = {
    width: VW,
    height: VH,
    score: 0,
    over: false,
    progress: 0,
    level: 1,
    bg: theme.dark ? '#172433' : '#bfe3f7',
    update(dt: number, input: Input) {
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      power = Math.max(0, power - dt);
      if (won > 0) {
        if ((won -= dt) <= 0) {
          level++;
          sfx('level');
          build();
        }
        return;
      }
      time -= dt;
      if (time <= 0) {
        time = 300;
        die();
      }
      hurt = Math.max(0, hurt - dt);
      const dir = (input.held.has('right') ? 1 : 0) - (input.held.has('left') ? 1 : 0);
      const run = input.held.has('b');
      const max = (run ? 130 : 85) * (power ? 1.25 : 1);
      if (power && Math.abs(hero.vx) > 20) fx.burst(hero.x + 5, hero.y + 8, [P.gold, P.pink, P.blue], 1, 20, { g: 0, life: 0.35 });
      if (dir) {
        face = dir;
        hero.vx += dir * (ground ? 600 : 380) * dt;
      } else if (ground) hero.vx *= Math.max(0, 1 - 10 * dt);
      hero.vx = clamp(hero.vx, -max, max);
      const jump = input.held.has('up') || input.held.has('a');
      if (input.pressed.has('up') || input.pressed.has('a')) jumpBuffer = 0.12;
      else jumpBuffer = Math.max(0, jumpBuffer - dt);
      if (jumpBuffer > 0 && ground) {
        jumpBuffer = 0;
        sfx('jump');
        hero.vy = -250;
        jumpHold = 0.22;
        fx.burst(hero.x + 5, hero.y + hero.h, theme.dark ? '#9b8366' : '#d2b48c', 4, 40, { g: 100, life: 0.35 });
      }
      if (jumpHold > 0 && jump) {
        hero.vy -= 520 * dt;
        jumpHold -= dt;
      } else jumpHold = 0;
      hero.vy = Math.min(420, hero.vy + 900 * dt);
      const r = moveBody(hero, dt, solid, T);
      if (r.ground && !wasGround && hero.vy > 250) sfx('land', 0.5);
      if (r.ground && !wasGround && hero.vy > 250) fx.burst(hero.x + 5, hero.y + hero.h, theme.dark ? '#9b8366' : '#d2b48c', 6, 50, { g: 100, life: 0.35 });
      ground = r.ground;
      wasGround = ground;
      if (r.ground) hero.vy = 0;
      if (r.head) {
        const v = tiles[r.head.ty]![r.head.tx];
        if (v === 3) {
          tiles[r.head.ty]![r.head.tx] = 4;
          shake.kick(2);
          sfx('pop');
          fx.burst(r.head.tx * T + 8, r.head.ty * T, [P.gold, '#fff'], 8, 80, { up: 60 });
          if (starCrates.has(`${r.head.tx},${r.head.ty}`)) star = { x: r.head.tx * T + 2, y: (r.head.ty - 1) * T, vx: 55, vy: -220, w: 12, h: 12 };
          else {
            game.score += 100;
            gems.push({ x: r.head.tx * T + 4, y: (r.head.ty - 1) * T, taken: true, pop: 0.6 });
            pops.add(r.head.tx * T + 8, r.head.ty * T - 16, '+100', P.blue, 9);
          }
        }
      }
      if (hero.y > ROWS * T + 30) return die();
      if (star) {
        star.vy = Math.min(400, star.vy + 700 * dt);
        const pv = star.vx;
        const sr = moveBody(star, dt, solid, T);
        if (sr.wall) star.vx = -pv;
        if (sr.ground) star.vy = -230;
        if (star.y > ROWS * T + 30) star = null;
        else if (overlap(hero, star)) {
          power = 6;
          game.score += 500;
          pops.add(star.x, star.y - 10, 'STAR POWER!', P.gold, 11);
          sfx('power');
          fx.burst(star.x + 6, star.y + 6, [P.gold, '#fff', P.pink], 30, 160, { shape: 'star' });
          star = null;
        }
      }
      for (const c of coins)
        if (!c.taken && Math.abs(c.x + 3 - (hero.x + 5.5)) < 9 && Math.abs(c.y + 4 - (hero.y + 7)) < 11) {
          c.taken = true;
          coinCount++;
          game.score += 20;
          sfx('coin', 0.6);
          fx.burst(c.x + 3, c.y + 4, [P.gold, '#fff3bf'], 5, 60, { life: 0.4 });
          if (coinCount % 50 === 0) {
            lives++;
            pops.add(hero.x, hero.y - 20, '1 UP', P.accent, 11);
          }
        }
      for (const gm of gems) {
        if (gm.pop !== undefined) gm.pop -= dt;
        if (!gm.taken && overlap(hero, { x: gm.x, y: gm.y, w: 8, h: 8 })) {
          gm.taken = true;
          game.score += 50;
          sfx('coin');
          fx.burst(gm.x + 4, gm.y + 4, [P.blue, '#fff'], 8, 70);
        }
      }
      for (const b of beetles) {
        // dead: 0 = walking, > 0 = squashed (counting down), < 0 = gone.
        if (b.dead > 0) {
          b.dead -= dt;
          if (b.dead <= 0) b.dead = -1;
          continue;
        }
        if (b.dead < 0) continue;
        if (Math.abs(b.x - hero.x) > VW * 1.2) continue;
        b.vy = Math.min(400, b.vy + 900 * dt);
        const prevVx = b.vx;
        const br = moveBody(b, dt, solid, T);
        if (br.wall) b.vx = -prevVx;
        if (br.ground) {
          b.vy = 0;
          // turn around at edges
          const ahead = Math.floor((b.vx > 0 ? b.x + b.w + 1 : b.x - 1) / T);
          if (!solid(ahead, Math.floor((b.y + b.h + 2) / T))) b.vx = -b.vx;
        }
        if (b.y > ROWS * T + 30) b.dead = -1;
        if (overlap(hero, b) && power) {
          b.dead = -1;
          game.score += 200;
          sfx('hit', 0.6);
          fx.burst(b.x + 6, b.y + 5, ['#8a3d2a', P.gold], 12, 120);
          pops.add(b.x, b.y - 10, '+200', P.gold, 9);
          shake.kick(2);
          continue;
        }
        if (overlap(hero, b)) {
          // Landing on top squashes it; only a solid touch from the side hurts (the hurt box is a little smaller than the art).
          if (hero.vy > 0 && hero.y + hero.h - b.y < 10) {
            b.dead = 0.4;
            sfx('bounce');
            hero.vy = -200;
            game.score += 150;
            fx.burst(b.x + 6, b.y + 8, ['#fff', '#8a3d2a'], 8, 70);
            pops.add(b.x + 6, b.y - 8, '+150', P.ink, 9);
            shake.kick(1.5);
          } else if (!hurt && overlap({ x: hero.x + 2, y: hero.y + 2, w: hero.w - 4, h: hero.h - 3 }, { x: b.x + 2, y: b.y + 3, w: b.w - 4, h: b.h - 3 })) return die();
        }
      }
      beetles = beetles.filter((b) => b.dead >= 0);
      if (hero.x > beacon - 200 && checkpoint < beacon - 200) checkpoint = beacon - 200;
      else if (hero.x > cols * T * 0.5 && checkpoint < cols * T * 0.5) checkpoint = Math.floor((cols * T * 0.5) / T) * T;
      if (hero.x >= beacon) {
        game.score += Math.floor(time) * 5 + 500;
        won = 2;
        sfx('win');
        fx.burst(beacon + 3, topAt(beacon + 4) - 70, [P.gold, '#fff', P.accent, P.pink], 50, 180, { shape: 'star', life: 1.3 });
      }
      cam = clamp(hero.x - VW * 0.4, 0, cols * T - VW);
      game.progress = hero.x / beacon;
      game.level = level;
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      const wk = skin('hopquest', 'world');
      const W8 = WORLDS[wk === 'meadow' && theme.dark ? 'dusk' : wk] ?? WORLDS.meadow!;
      const sky = g.createLinearGradient(0, 0, 0, VH);
      sky.addColorStop(0, W8.sky[0]);
      sky.addColorStop(1, W8.sky[1]);
      g.fillStyle = sky;
      g.fillRect(0, 0, VW, VH);
      if (wk === 'night')
        for (let i = 0; i < 30; i++) {
          g.fillStyle = `rgba(255,255,255,${0.35 + 0.3 * Math.sin(t * 2 + i)})`;
          g.fillRect((((i * 61) % VW) - cam * 0.05 + VW * 10) % VW, (i * 37) % 90, 1, 1);
        }
      if (wk === 'snow')
        for (let i = 0; i < 40; i++) {
          g.fillStyle = 'rgba(255,255,255,0.85)';
          g.fillRect((((i * 53) % VW) + Math.sin(t + i) * 6 - cam * 0.2 + VW * 10) % VW, (i * 29 + t * 18 * ((i % 3) + 1)) % VH, 1.5, 1.5);
        }
      g.fillStyle = W8.cloud;
      for (const c of clouds) {
        const cx = c.x - cam * 0.4;
        if (cx < -60 || cx > VW + 60) continue;
        roundRect(g, cx, c.y, c.w, 10, 5);
        g.fill();
        roundRect(g, cx + 8, c.y - 6, c.w - 16, 10, 5);
        g.fill();
      }
      g.fillStyle = W8.hills;
      for (let i = -1; i < 5; i++) {
        const hx = i * 110 - ((cam * 0.6) % 110);
        g.beginPath();
        g.ellipse(hx + 50, 200, 60, 55, 0, Math.PI, 0);
        g.fill();
      }
      const so = shake.offset();
      g.save();
      g.translate(-Math.round(cam) + so.x, so.y);
      const x0 = Math.floor(cam / T);
      for (let ty = 0; ty < ROWS; ty++)
        for (let tx = x0; tx <= x0 + VW / T + 1; tx++) {
          const v = tiles[ty]?.[tx];
          if (!v) continue;
          const px = tx * T;
          const py = ty * T;
          if (v === 1) {
            const top = !tiles[ty - 1]?.[tx];
            g.fillStyle = W8.dirt[0];
            g.fillRect(px, py, T, T);
            g.fillStyle = W8.dirt[1];
            g.fillRect(px + 3, py + 6, 3, 3);
            g.fillRect(px + 10, py + 11, 3, 3);
            if (top) {
              g.fillStyle = W8.top[0] || P.accent;
              g.fillRect(px, py, T, 5);
              g.fillStyle = W8.top[1] || P.accentDark;
              g.fillRect(px, py + 5, T, 1);
            }
          } else if (v === 2) {
            g.fillStyle = theme.dark ? '#7a5a8a' : '#c08a6a';
            g.fillRect(px, py, T, T);
            g.fillStyle = 'rgba(0,0,0,0.2)';
            g.fillRect(px, py + 7, T, 1);
            g.fillRect(px + 7, py, 1, 7);
            g.fillRect(px + 3, py + 8, 1, 8);
          } else {
            const used = v === 4;
            g.fillStyle = used ? (theme.dark ? '#444' : '#9a9a8f') : P.gold;
            roundRect(g, px + 0.5, py + 0.5, T - 1, T - 1, 2);
            g.fill();
            if (!used) {
              g.fillStyle = 'rgba(0,0,0,0.3)';
              g.fillRect(px + 7, py + 4, 2, 8);
              g.fillRect(px + 4, py + 7, 8, 2);
            }
          }
        }
      for (const gm of gems) {
        if (gm.taken && !(gm.pop && gm.pop > 0)) continue;
        const y = gm.pop && gm.pop > 0 ? gm.y - (0.6 - gm.pop) * 40 : gm.y + Math.sin(t * 4 + gm.x) * 1.5;
        g.fillStyle = P.blue;
        g.beginPath();
        g.moveTo(gm.x + 4, y);
        g.lineTo(gm.x + 8, y + 4);
        g.lineTo(gm.x + 4, y + 8);
        g.lineTo(gm.x, y + 4);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.7)';
        g.fillRect(gm.x + 3, y + 2, 2, 2);
      }
      for (const c of coins) {
        if (c.taken || c.x < cam - 10 || c.x > cam + VW + 10) continue;
        const w = Math.abs(Math.cos(t * 4 + c.x * 0.05)) * 3.5 + 0.8;
        g.fillStyle = P.gold;
        g.beginPath();
        g.ellipse(c.x + 3, c.y + 4, w, 4.5, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.6)';
        g.fillRect(c.x + 2.5, c.y + 1.5, 1, 3);
      }
      if (star) {
        g.save();
        g.translate(star.x + 6, star.y + 6);
        g.rotate(t * 5);
        g.fillStyle = P.gold;
        g.shadowColor = P.gold;
        g.shadowBlur = 8;
        g.beginPath();
        for (let k = 0; k < 10; k++) {
          const a = (k * Math.PI) / 5 - Math.PI / 2;
          const rr = k % 2 ? 3 : 7;
          g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        g.fill();
        g.restore();
      }
      for (const b of beetles) {
        if (b.dead < 0) continue;
        g.fillStyle = theme.dark ? '#c86a4a' : '#8a3d2a';
        if (b.dead > 0) {
          g.fillRect(b.x, b.y + 7, b.w, 3);
          continue;
        }
        g.beginPath();
        g.ellipse(b.x + b.w / 2, b.y + 6, b.w / 2, 6, 0, Math.PI, 0);
        g.fill();
        g.fillRect(b.x + 1, b.y + 6, b.w - 2, 2);
        g.fillStyle = '#fff';
        g.fillRect(b.x + (b.vx < 0 ? 2 : b.w - 5), b.y + 3, 3, 2);
        g.fillStyle = '#222';
        const leg = Math.floor(t * 10) % 2;
        g.fillRect(b.x + 2 + leg, b.y + 8, 2, 2);
        g.fillRect(b.x + b.w - 4 - leg, b.y + 8, 2, 2);
      }
      // beacon
      const by = topAt(beacon + 4);
      g.fillStyle = P.dim;
      g.fillRect(beacon, by - 64, 6, 64);
      g.fillStyle = P.gold;
      g.beginPath();
      g.arc(beacon + 3, by - 70, 6 + Math.sin(t * 6) * 1.5, 0, Math.PI * 2);
      g.fill();
      // the hero, in the chosen costume
      if (!(hurt && Math.floor(t * 12) % 2)) {
        const step = ground && Math.abs(hero.vx) > 5 ? Math.floor(t * 12) % 2 : 0;
        const glow = power ? ['#ffd43b', '#ff6b9d', '#5ab0ff'][Math.floor(t * 12) % 3]! : '';
        drawHero(g, skin('hopquest', 'hero'), hero.x, hero.y, face, step, t, glow, P.accent, P.danger);
      }
      fx.draw(g);
      pops.draw(g);
      g.restore();
      text(g, `WORLD ${level}`, 8, 10, 9, P.ink);
      text(g, `● ${coinCount}`, 80, 10, 9, P.gold);
      if (power) text(g, `★ ${power.toFixed(1)}`, VW / 2 + 60, 10, 9, P.gold);
      text(g, `⏱ ${Math.ceil(time)}`, VW / 2, 10, 9, P.ink, 'center');
      text(g, '♥'.repeat(Math.max(0, lives)), VW - 8, 10, 10, P.danger, 'right');
      if (won > 0) text(g, 'Beacon lit!', VW / 2, VH / 2 - 40, 14, P.gold, 'center');
    },
  };
  return game;
};

/** World looks: sky, clouds, far hills, dirt and the grass (or sand, snow…) on top. Empty top = the accent colour. */
const WORLDS: Record<string, { sky: [string, string]; cloud: string; hills: string; dirt: [string, string]; top: [string, string] }> = {
  meadow: { sky: ['#9fd8f7', '#e3f4fb'], cloud: 'rgba(255,255,255,0.9)', hills: 'rgba(90,170,100,0.28)', dirt: ['#b98a5a', '#a77b4f'], top: ['', ''] },
  dusk: { sky: ['#101b2a', '#24384d'], cloud: 'rgba(255,255,255,0.07)', hills: 'rgba(80,140,90,0.18)', dirt: ['#5a4632', '#4c3b2a'], top: ['', ''] },
  desert: { sky: ['#ffd9a0', '#fff1d6'], cloud: 'rgba(255,255,255,0.55)', hills: 'rgba(214,150,80,0.35)', dirt: ['#d99a4e', '#c48740'], top: ['#f2d08a', '#d9b06a'] },
  snow: { sky: ['#b9d8f2', '#eef6fd'], cloud: 'rgba(255,255,255,0.95)', hills: 'rgba(255,255,255,0.7)', dirt: ['#7d93ab', '#6b8099'], top: ['#ffffff', '#cfe3f5'] },
  night: { sky: ['#0d1326', '#24305a'], cloud: 'rgba(160,180,255,0.08)', hills: 'rgba(60,80,140,0.35)', dirt: ['#3b2f4a', '#30263d'], top: ['#5a7dd6', '#3f5bb0'] },
};

/** The hero (about 11 × 14 px) in one of five costumes. */
function drawHero(g: CanvasRenderingContext2D, kind: string, hx: number, hy: number, face: number, step: number, t: number, glow: string, accent: string, danger: string) {
  const px = (x: number, y: number, w: number, h: number, c: string) => {
    g.fillStyle = c;
    g.fillRect(hx + (face > 0 ? x : 11 - x - w), hy + y, w, h);
  };
  if (glow) {
    g.shadowColor = glow;
    g.shadowBlur = 10;
  }
  const feet = (c: string) => {
    px(2 + step, 13, 3, 1, c);
    px(6 - step, 13, 3, 1, c);
  };
  switch (kind) {
    case 'frog':
      px(1, 3, 9, 10, '#55c157');
      px(1, 1, 4, 4, '#55c157');
      px(6, 1, 4, 4, '#55c157');
      px(2, 2, 2, 2, '#fff');
      px(7, 2, 2, 2, '#fff');
      px(3, 2, 1, 1, '#111');
      px(8, 2, 1, 1, '#111');
      px(3, 8, 6, 4, '#c9f2b0');
      px(3, 6, 6, 1, '#2b6e2c');
      feet('#2b6e2c');
      break;
    case 'robot':
      px(5, 0, 1, 2, '#9aa7b8');
      px(4, -1, 3, 1, Math.floor(t * 4) % 2 ? '#ff4d4d' : '#ffb3b3');
      px(1, 2, 9, 6, '#9aa7b8');
      px(2, 3, 7, 3, '#1d2a3a');
      px(3, 4, 2, 1, '#19e3ff');
      px(6, 4, 2, 1, '#19e3ff');
      px(2, 8, 7, 5, glow || '#6f7d90');
      px(4, 9, 3, 2, '#f5c518');
      feet('#3a4452');
      break;
    case 'ninja':
      px(1, 1, 9, 12, '#2b2b33');
      px(2, 3, 7, 3, '#f1d3b5');
      px(6, 4, 2, 1, '#111');
      px(1, 2, 9, 1, danger);
      px(-3, 2 + (Math.floor(t * 8) % 2), 4, 1, danger);
      px(2, 9, 7, 1, glow || '#5a5a66');
      feet('#111');
      break;
    case 'bunny':
      px(2, -4, 2, 6, '#f3e9e2');
      px(6, -4, 2, 6, '#f3e9e2');
      px(2, -3, 1, 4, '#f7b6c2');
      px(7, -3, 1, 4, '#f7b6c2');
      px(1, 1, 9, 12, '#f3e9e2');
      px(6, 4, 1, 2, '#222');
      px(8, 6, 2, 1, '#f7b6c2');
      px(2, 8, 7, 4, glow || '#e3d6cc');
      feet('#d9c8bb');
      break;
    default: {
      // fox
      px(1, 0, 3, 3, '#f0812f');
      px(7, 0, 3, 3, '#f0812f');
      px(1, 2, 9, 7, '#f0812f');
      px(5, 5, 5, 4, '#fff3e0');
      px(6, 4, 1, 2, '#222');
      px(10, 6, 1, 1, '#222');
      px(1, 9, 9, 4, glow || accent);
      px(2, 9, 7, 2, danger);
      px(-3, 8 + (Math.floor(t * 8) % 2), 4, 3, '#f0812f');
      px(-3, 8 + (Math.floor(t * 8) % 2), 2, 2, '#fff3e0');
      feet('#3b2a1a');
    }
  }
  g.shadowBlur = 0;
}
