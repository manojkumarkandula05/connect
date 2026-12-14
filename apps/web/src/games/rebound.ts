import { clamp, particles, popups, rng, shaker, text, type CreateGame, type Game, type Input } from './core';
import { moveBody, overlap } from './platform';
import { palette } from './palette';

/** Rebound: roll and bounce a rubber ball through rings to the portal. Spikes pop it. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const T = 16;
  const ROWS = 12;
  const VW = 356;
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  let roll = 0;
  let ringsTaken = 0;
  const VH = 200;
  let level = 1;
  let cols = 0;
  let tiles: number[][] = []; // 0 air, 1 ground, 2 spike, 3 spring
  let rings: { x: number; y: number; taken: boolean }[] = [];
  let checkpoints: { x: number; y: number; on: boolean }[] = [];
  let exitX = 0;
  let spawn = { x: 40, y: 100 };
  const ball = { x: 40, y: 100, w: 14, h: 14, vx: 0, vy: 0 };
  let lives = 3;
  let coyote = 0;
  let jumpBuffer = 0; // a jump pressed just before landing still counts
  let squash = 0;
  let hurt = 0;
  let cam = 0;
  let won = 0;

  const build = () => {
    const R = rng(seed + level * 1013);
    cols = 150 + level * 20;
    tiles = Array.from({ length: ROWS }, () => Array(cols).fill(0));
    rings = [];
    checkpoints = [];
    let h = 9; // ground top row
    const fill = (x: number, top: number) => {
      for (let y = top; y < ROWS; y++) tiles[y]![x] = 1;
    };
    let x = 0;
    for (; x < 10; x++) fill(x, h);
    // Every hazard (gap, spikes, step, spring) is followed by at least 3 tiles of flat ground,
    // so the ball always has room to land and line up the next jump.
    const runout = () => {
      for (let i = 0; i < 3; i++) fill(x++, h);
    };
    while (x < cols - 12) {
      const kind = R.int(0, 9);
      if (kind <= 1) {
        const len = R.int(2, Math.min(4, 2 + Math.floor(level / 2)));
        rings.push({ x: (x + len / 2) * T, y: (h - 3) * T, taken: false }); // a ring to collect mid-jump
        x += len;
        runout();
      } else if (kind <= 3) {
        h = clamp(h + R.pick([-2, -1, 1, 2]), 5, 10);
        runout();
        const len = R.int(0, 3);
        for (let i = 0; i < len; i++) fill(x++, h);
      } else if (kind <= 5) {
        const spikes = 1 + R.int(0, Math.min(2, level)); // up to 3 tiles: one jump clears them
        for (let i = 0; i < spikes; i++) {
          fill(x, h);
          tiles[h - 1]![x++] = 2;
        }
        runout();
      } else if (kind === 6) {
        fill(x, h);
        tiles[h - 1]![x] = 3;
        x++;
        const wall = Math.max(3, h - 4);
        for (let i = 0; i < 6; i++) fill(x++, wall); // wide enough to land a spring jump on
        rings.push({ x: (x - 3) * T, y: (wall - 3) * T, taken: false });
        h = wall;
      } else {
        const len = R.int(4, 7);
        rings.push({ x: (x + len / 2) * T, y: (h - R.int(2, 3)) * T, taken: false });
        for (let i = 0; i < len; i++) fill(x++, h);
      }
      if (checkpoints.length < Math.floor(x / 55)) checkpoints.push({ x: x * T - T / 2, y: (h - 1) * T, on: false });
    }
    for (; x < cols; x++) fill(x, h);
    exitX = (cols - 5) * T;
    spawn = { x: 40, y: 0 };
    respawn();
  };
  const groundTop = (px: number) => {
    const tx = Math.floor(px / T);
    for (let y = 0; y < ROWS; y++) if (tiles[y]?.[tx]) return y * T;
    return ROWS * T;
  };
  const respawn = () => {
    ringsTaken = rings.filter((r) => r.taken).length;
    ball.x = spawn.x;
    ball.y = groundTop(spawn.x + 7) - ball.h - 2;
    ball.vx = 0;
    ball.vy = 0;
    hurt = 1.2;
  };
  const solid = (tx: number, ty: number) => tx < 0 || (ty >= 0 && ty < ROWS && (tiles[ty]![tx] === 1 || tiles[ty]![tx] === 3));
  const die = () => {
    fx.burst(ball.x + 7, ball.y + 7 - cam * 0, [P.danger, '#fff'], 22, 140, { life: 0.7 });
    shake.kick(7);
    navigator.vibrate?.(70);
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
    bg: theme.dark ? '#142030' : '#cde8f7',
    update(dt: number, input: Input) {
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      roll += (ball.vx * dt) / 7;
      if (won > 0) {
        if ((won -= dt) <= 0) {
          level++;
          build();
        }
        return;
      }
      hurt = Math.max(0, hurt - dt);
      squash = Math.max(0, squash - dt * 4);
      const dir = (input.held.has('right') ? 1 : 0) - (input.held.has('left') ? 1 : 0);
      const grounded = coyote > 0;
      ball.vx += dir * (grounded ? 520 : 320) * dt;
      ball.vx = clamp(ball.vx, -135, 135);
      if (!dir && grounded) ball.vx *= Math.max(0, 1 - 6 * dt);
      ball.vy = Math.min(520, ball.vy + 720 * dt);
      if (input.pressed.has('up') || input.pressed.has('a')) jumpBuffer = 0.15;
      else jumpBuffer = Math.max(0, jumpBuffer - dt);
      if (jumpBuffer > 0 && coyote > 0) {
        jumpBuffer = 0;
        ball.vy = -290;
        coyote = 0;
        fx.burst(ball.x + 7, ball.y + 14, theme.dark ? '#8a9480' : '#b9c2ad', 5, 50, { g: 120, life: 0.4 });
      }
      const fallSpeed = ball.vy;
      const r = moveBody(ball, dt, solid, T);
      coyote = r.ground ? 0.1 : Math.max(0, coyote - dt);
      if (r.ground) {
        if (r.landedOn && tiles[r.landedOn.ty]![r.landedOn.tx] === 3) {
          ball.vy = -440;
          squash = 1;
          shake.kick(2);
          fx.burst(ball.x + 7, ball.y + 14, [P.gold, P.orange], 10, 110, { up: 80 });
        } else if (fallSpeed > 330) {
          ball.vy = -fallSpeed * 0.32;
          squash = 1;
          fx.burst(ball.x + 7, ball.y + 14, theme.dark ? '#8a9480' : '#b9c2ad', 7, 60, { g: 120, life: 0.4 });
        } else ball.vy = 0;
      }
      const box = { x: ball.x + 2, y: ball.y + 2, w: ball.w - 4, h: ball.h - 4 };
      if (!hurt) {
        const x0 = Math.floor(ball.x / T);
        for (let tx = x0 - 1; tx <= x0 + 2; tx++)
          for (let ty = 0; ty < ROWS; ty++) if (tiles[ty]![tx] === 2 && overlap(box, { x: tx * T + 3, y: ty * T + 8, w: T - 6, h: 8 })) return die();
      }
      if (ball.y > ROWS * T + 40) return die();
      for (const ring of rings)
        if (!ring.taken && Math.hypot(ring.x - (ball.x + 7), ring.y - (ball.y + 7)) < 14) {
          ring.taken = true;
          ringsTaken++;
          game.score += 50;
          fx.burst(ring.x, ring.y + 4, [P.gold, '#fff3bf'], 14, 100, { shape: 'star' });
          pops.add(ring.x, ring.y - 10, '+50', P.gold, 9);
        }
      for (const c of checkpoints)
        if (!c.on && ball.x > c.x) {
          c.on = true;
          spawn = { x: c.x, y: c.y };
        }
      if (ball.x > exitX) {
        const all = rings.every((r) => r.taken);
        game.score += 300 + lives * 50 + (all ? 500 : 0);
        if (all) pops.add(exitX + 8, groundTop(exitX + 8) - 50, 'ALL RINGS +500', P.gold, 11);
        fx.burst(exitX + 8, groundTop(exitX + 8) - 18, [P.accent, P.violet, P.blue, '#fff'], 40, 160, { shape: 'star', life: 1.2 });
        won = 1.5;
      }
      cam = clamp(ball.x - VW * 0.38, 0, cols * T - VW);
      game.progress = ball.x / exitX;
      game.level = level;
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      const sky = g.createLinearGradient(0, 0, 0, VH);
      sky.addColorStop(0, theme.dark ? '#142030' : '#cde8f7');
      sky.addColorStop(1, theme.dark ? '#0e100e' : '#f3f4f0');
      g.fillStyle = sky;
      g.fillRect(0, 0, VW, VH);
      g.fillStyle = theme.dark ? 'rgba(255,255,255,0.05)' : 'rgba(40,90,60,0.12)';
      for (let i = -1; i < 6; i++) {
        const hx = i * 90 - ((cam * 0.3) % 90);
        g.beginPath();
        g.ellipse(hx, 150, 70, 40, 0, 0, Math.PI * 2);
        g.fill();
      }
      const so = shake.offset();
      g.save();
      g.translate(-Math.round(cam) + so.x, 4 + so.y);
      const x0 = Math.floor(cam / T);
      for (let ty = 0; ty < ROWS; ty++)
        for (let tx = x0; tx <= x0 + VW / T + 1; tx++) {
          const v = tiles[ty]?.[tx];
          if (!v) continue;
          const px = tx * T;
          const py = ty * T;
          if (v === 1) {
            g.fillStyle = theme.dark ? '#2b3129' : '#9aa38f';
            g.fillRect(px, py, T, T);
            g.fillStyle = theme.dark ? '#232822' : '#8a9480';
            g.fillRect(px + (ty % 2 ? 0 : 8), py + 7, 8, 1);
            g.fillRect(px + 7, py, 1, 7);
            if (!tiles[ty - 1]?.[tx] || tiles[ty - 1]![tx] === 2) {
              g.fillStyle = P.accent;
              g.fillRect(px, py, T, 3);
            }
          } else if (v === 2) {
            g.fillStyle = theme.dark ? '#c9cfc4' : '#5a6157';
            for (let i = 0; i < 3; i++) {
              g.beginPath();
              g.moveTo(px + 1 + i * 5, py + T);
              g.lineTo(px + 3.5 + i * 5, py + 7);
              g.lineTo(px + 6 + i * 5, py + T);
              g.fill();
            }
          } else if (v === 3) {
            g.fillStyle = P.gold;
            g.fillRect(px + 2, py + 8, T - 4, 8);
            g.fillStyle = P.orange;
            g.fillRect(px + 1, py + 6, T - 2, 3);
          }
        }
      for (const ring of rings) {
        if (ring.taken) continue;
        g.strokeStyle = P.gold;
        g.lineWidth = 2.5;
        g.beginPath();
        g.ellipse(ring.x, ring.y, 4 + Math.abs(Math.sin(t * 3)) * 3, 10, 0, 0, Math.PI * 2);
        g.stroke();
      }
      for (const c of checkpoints) {
        g.fillStyle = P.dim;
        g.fillRect(c.x, c.y - 18, 2, 34);
        g.fillStyle = c.on ? P.accent : P.dim;
        g.fillRect(c.x + 2, c.y - 18, 10, 7);
      }
      // exit portal
      g.save();
      g.translate(exitX + 8, groundTop(exitX + 8) - 18);
      g.rotate(t * 2);
      for (let i = 0; i < 3; i++) {
        g.strokeStyle = [P.accent, P.violet, P.blue][i]!;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(0, 0, 14 - i * 4, i, i + Math.PI * 1.4);
        g.stroke();
      }
      g.restore();
      if (!(hurt && Math.floor(t * 12) % 2)) {
        const cx = ball.x + 7;
        const cy = ball.y + 7;
        const sq = squash * 0.25;
        g.fillStyle = P.danger;
        g.beginPath();
        g.ellipse(cx, cy + sq * 7, 7 * (1 + sq), 7 * (1 - sq), 0, 0, Math.PI * 2);
        g.fill();
        // a rolling stripe so you can see it spin
        g.save();
        g.translate(cx, cy + sq * 7);
        g.rotate(roll);
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(0, 0, 4.5, -0.8, 0.8);
        g.stroke();
        g.restore();
        g.fillStyle = 'rgba(255,255,255,0.6)';
        g.beginPath();
        g.arc(cx - 2.5, cy - 2.5, 2, 0, Math.PI * 2);
        g.fill();
      }
      fx.draw(g);
      pops.draw(g);
      g.restore();
      // progress bar
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.fillRect(VW / 2 - 50, 6, 100, 4);
      g.fillStyle = P.accent;
      g.fillRect(VW / 2 - 50, 6, 100 * clamp(game.progress, 0, 1), 4);
      text(g, `◯ ${ringsTaken}/${ringsTaken + rings.filter((r) => !r.taken).length}`, VW / 2 + 58, 10, 9, P.gold);
      text(g, `LEVEL ${level}`, 8, 10, 9, P.dim);
      text(g, '●'.repeat(Math.max(0, lives)), VW - 8, 10, 9, P.danger, 'right');
      if (won > 0) text(g, 'Level complete!', VW / 2, VH / 2 - 30, 14, P.gold, 'center');
    },
  };
  return game;
};
