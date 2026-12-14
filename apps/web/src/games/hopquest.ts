import { clamp, rng, roundRect, text, type CreateGame, type Input } from './core';
import { moveBody, overlap } from './platform';
import { palette } from './palette';

/** Hop Quest: run and jump across the hills, pop crates for gems, stomp beetles, reach the beacon. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const T = 16;
  const ROWS = 14;
  const VW = 256;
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
        x += R.int(2, 3); // gap: always clearable at walking speed
        for (let i = 0; i < 3; i++) fill(x++, h); // and a landing wide enough to stop on
      } else if (kind <= 3) {
        h = clamp(h + R.pick([-2, -1, 1, 2]), 8, 12);
        for (let i = 0; i < R.int(4, 7); i++) fill(x++, h);
      } else if (kind <= 5) {
        // floating row of bricks with crates
        const len = R.int(4, 6);
        const row = h - 4;
        for (let i = 0; i < len; i++) {
          fill(x + i, h);
          tiles[row]![x + i] = R.chance(0.35) ? 3 : 2;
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
    lives--;
    if (lives <= 0) game.over = true;
    else respawn();
  };
  build();

  const game = {
    width: VW,
    height: VH,
    score: 0,
    over: false,
    progress: 0,
    level: 1,
    update(dt: number, input: Input) {
      if (won > 0) {
        if ((won -= dt) <= 0) {
          level++;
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
      const max = run ? 130 : 85;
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
        hero.vy = -250;
        jumpHold = 0.22;
      }
      if (jumpHold > 0 && jump) {
        hero.vy -= 520 * dt;
        jumpHold -= dt;
      } else jumpHold = 0;
      hero.vy = Math.min(420, hero.vy + 900 * dt);
      const r = moveBody(hero, dt, solid, T);
      ground = r.ground;
      if (r.ground) hero.vy = 0;
      if (r.head) {
        const v = tiles[r.head.ty]![r.head.tx];
        if (v === 3) {
          tiles[r.head.ty]![r.head.tx] = 4;
          game.score += 100;
          gems.push({ x: r.head.tx * T + 4, y: (r.head.ty - 1) * T, taken: true, pop: 0.6 });
        }
      }
      if (hero.y > ROWS * T + 30) return die();
      for (const gm of gems) {
        if (gm.pop !== undefined) gm.pop -= dt;
        if (!gm.taken && overlap(hero, { x: gm.x, y: gm.y, w: 8, h: 8 })) {
          gm.taken = true;
          game.score += 50;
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
        if (overlap(hero, b)) {
          // Landing on top squashes it; only a solid touch from the side hurts (the hurt box is a little smaller than the art).
          if (hero.vy > 0 && hero.y + hero.h - b.y < 10) {
            b.dead = 0.4;
            hero.vy = -200;
            game.score += 150;
          } else if (!hurt && overlap({ x: hero.x + 2, y: hero.y + 2, w: hero.w - 4, h: hero.h - 3 }, { x: b.x + 2, y: b.y + 3, w: b.w - 4, h: b.h - 3 })) return die();
        }
      }
      beetles = beetles.filter((b) => b.dead >= 0);
      if (hero.x > beacon - 200 && checkpoint < beacon - 200) checkpoint = beacon - 200;
      else if (hero.x > cols * T * 0.5 && checkpoint < cols * T * 0.5) checkpoint = Math.floor((cols * T * 0.5) / T) * T;
      if (hero.x >= beacon) {
        game.score += Math.floor(time) * 5 + 500;
        won = 2;
      }
      cam = clamp(hero.x - VW * 0.4, 0, cols * T - VW);
      game.progress = hero.x / beacon;
      game.level = level;
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      g.fillStyle = theme.dark ? '#172433' : '#bfe3f7';
      g.fillRect(0, 0, VW, VH);
      g.fillStyle = theme.dark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.9)';
      for (const c of clouds) {
        const cx = c.x - cam * 0.4;
        if (cx < -60 || cx > VW + 60) continue;
        roundRect(g, cx, c.y, c.w, 10, 5);
        g.fill();
        roundRect(g, cx + 8, c.y - 6, c.w - 16, 10, 5);
        g.fill();
      }
      g.fillStyle = theme.dark ? 'rgba(80,140,90,0.18)' : 'rgba(90,170,100,0.28)';
      for (let i = -1; i < 5; i++) {
        const hx = i * 110 - ((cam * 0.6) % 110);
        g.beginPath();
        g.ellipse(hx + 50, 200, 60, 55, 0, Math.PI, 0);
        g.fill();
      }
      g.save();
      g.translate(-Math.round(cam), 0);
      const x0 = Math.floor(cam / T);
      for (let ty = 0; ty < ROWS; ty++)
        for (let tx = x0; tx <= x0 + VW / T + 1; tx++) {
          const v = tiles[ty]?.[tx];
          if (!v) continue;
          const px = tx * T;
          const py = ty * T;
          if (v === 1) {
            const top = !tiles[ty - 1]?.[tx];
            g.fillStyle = theme.dark ? '#5a4632' : '#b98a5a';
            g.fillRect(px, py, T, T);
            g.fillStyle = theme.dark ? '#4c3b2a' : '#a77b4f';
            g.fillRect(px + 3, py + 6, 3, 3);
            g.fillRect(px + 10, py + 11, 3, 3);
            if (top) {
              g.fillStyle = P.accent;
              g.fillRect(px, py, T, 5);
              g.fillStyle = P.accentDark;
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
      // hero: a round little traveller with a scarf
      if (!(hurt && Math.floor(t * 12) % 2)) {
        const hx = hero.x;
        const hy = hero.y;
        g.fillStyle = theme.dark ? '#f4e6d0' : '#fff3e0';
        g.beginPath();
        g.arc(hx + 5.5, hy + 5, 5, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = P.accent;
        g.fillRect(hx, hy + 8, 11, 6);
        g.fillStyle = P.danger;
        g.fillRect(hx + 1, hy + 8, 9, 2);
        g.fillRect(hx + (face > 0 ? -3 : 10), hy + 8 + (Math.floor(t * 8) % 2), 4, 2);
        g.fillStyle = '#222';
        g.fillRect(hx + 5.5 + face * 2, hy + 4, 1.5, 2);
        const step = ground && Math.abs(hero.vx) > 5 ? Math.floor(t * 12) % 2 : 0;
        g.fillRect(hx + 2 + step, hy + 13, 3, 1);
        g.fillRect(hx + 6 - step, hy + 13, 3, 1);
      }
      g.restore();
      text(g, `WORLD ${level}`, 8, 10, 9, P.ink);
      text(g, `⏱ ${Math.ceil(time)}`, VW / 2, 10, 9, P.ink, 'center');
      text(g, '♥'.repeat(Math.max(0, lives)), VW - 8, 10, 10, P.danger, 'right');
      if (won > 0) text(g, 'Beacon lit!', VW / 2, VH / 2 - 40, 14, P.gold, 'center');
    },
  };
  return game;
};
