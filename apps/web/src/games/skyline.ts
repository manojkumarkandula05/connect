import { rng, roundRect, text, type CreateGame, type Input } from './core';
import { palette } from './palette';

/** Skyline: a crane swings each floor; tap to drop it on the tower. Line them up for a perfect stack. */
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const R = rng(seed);
  const W = 240;
  const H = 360;
  const BW = 74;
  const BH = 26;
  const GROUND = 330;
  type Floor = { x: number; color: string; windows: boolean[] };
  const tints = [P.blue, P.violet, P.orange, P.pink, P.accent, P.gold];
  const newFloor = (x: number): Floor => ({ x, color: R.pick(tints), windows: Array.from({ length: 6 }, () => R.chance(0.6)) });
  const tower: Floor[] = [newFloor(W / 2)];
  let swingT = 0;
  let falling: { x: number; y: number; vx: number; vy: number; rot: number; floor: Floor; miss: boolean } | null = null;
  let hanging = newFloor(0);
  let cam = 0;
  let lives = 3;
  let combo = 0;
  let flash = 0;
  let popup: { text: string; t: number } | null = null;
  const skyline = Array.from({ length: 14 }, (_, i) => ({ x: i * 20 - 10, h: R.int(20, 70) }));
  const stars = Array.from({ length: 40 }, () => ({ x: R.next() * W, y: R.next() * 2000 }));

  const topY = () => GROUND - tower.length * BH;
  const swing = () => {
    const amp = Math.min(80, 50 + tower.length * 1.8);
    const speed = 1.6 + Math.min(1.6, tower.length * 0.05);
    // Swing over the tower's top floor (kept on screen), so every floor can be landed however the tower leans.
    const centre = Math.max(W / 2 - 30, Math.min(W / 2 + 30, tower[tower.length - 1]!.x));
    return { x: centre + Math.sin(swingT * speed) * amp, vx: Math.cos(swingT * speed) * amp * speed };
  };
  const pivotY = () => topY() - 150;

  const game = {
    width: W,
    height: H,
    score: 0,
    over: false,
    update(dt: number, input: Input) {
      swingT += dt;
      flash = Math.max(0, flash - dt * 2);
      if (popup && (popup.t -= dt) <= 0) popup = null;
      const target = Math.max(0, GROUND - topY() - 200);
      cam += (target - cam) * Math.min(1, dt * 3);
      if (!falling && (input.pointer.tapped || input.pressed.has('a') || input.pressed.has('up'))) {
        const s = swing();
        falling = { x: s.x, y: pivotY() + 70, vx: s.vx * 0.12, vy: 0, rot: 0, floor: hanging, miss: false };
        hanging = newFloor(0);
      }
      if (!falling) return;
      falling.vy += 900 * dt;
      falling.x += falling.vx * dt;
      falling.y += falling.vy * dt;
      if (falling.miss) {
        falling.rot += dt * 4 * Math.sign(falling.vx || 1);
        if (falling.y > GROUND + 60) {
          falling = null;
          if (lives <= 0) game.over = true;
        }
        return;
      }
      const top = tower[tower.length - 1]!;
      if (falling.y + BH >= topY()) {
        const dx = falling.x - top.x;
        if (Math.abs(dx) > BW * 0.72) {
          falling.miss = true;
          falling.vx = Math.sign(dx) * 90;
          lives--;
          combo = 0;
          popup = { text: 'Missed!', t: 1 };
          return;
        }
        const perfect = Math.abs(dx) < 4;
        const x = perfect ? top.x : falling.x;
        tower.push({ ...falling.floor, x });
        combo = perfect ? combo + 1 : 0;
        game.score += 10 + (perfect ? 15 * combo : Math.max(0, 8 - Math.round(Math.abs(dx) / 4)));
        if (perfect) {
          flash = 1;
          popup = { text: combo > 1 ? `Perfect ×${combo}` : 'Perfect!', t: 0.9 };
        }
        falling = null;
      }
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      // Sky: day at the bottom, dusk and then night as the tower climbs.
      const h = Math.min(1, cam / 1400);
      const sky = g.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, h < 0.5 ? (theme.dark ? '#1c2a3a' : '#bfe0f5') : '#141a33');
      sky.addColorStop(1, h < 0.5 ? (theme.dark ? '#2a3b2e' : '#eef4e6') : '#3b2a4a');
      g.fillStyle = sky;
      g.fillRect(0, 0, W, H);
      if (h > 0.3) {
        g.fillStyle = `rgba(255,255,255,${Math.min(0.8, (h - 0.3) * 1.5)})`;
        for (const s of stars) g.fillRect(s.x, ((s.y + cam * 0.2) % 600) - 100, 1.5, 1.5);
      }
      g.save();
      g.translate(0, cam);
      // distant city
      g.fillStyle = theme.dark ? 'rgba(255,255,255,0.06)' : 'rgba(30,40,30,0.12)';
      for (const b of skyline) g.fillRect(b.x, GROUND - b.h, 18, b.h);
      g.fillStyle = theme.dark ? '#1e231e' : '#cfd6c8';
      g.fillRect(0, GROUND, W, 200);
      const sway = Math.sin(t * 1.4) * Math.min(6, tower.length * 0.25);
      const drawFloor = (f: Floor, x: number, y: number, rot = 0) => {
        g.save();
        g.translate(x, y + BH / 2);
        g.rotate(rot);
        g.fillStyle = f.color;
        roundRect(g, -BW / 2, -BH / 2, BW, BH, 3);
        g.fill();
        g.fillStyle = 'rgba(0,0,0,0.18)';
        g.fillRect(-BW / 2, BH / 2 - 4, BW, 4);
        f.windows.forEach((on, i) => {
          g.fillStyle = on ? (h > 0.4 ? '#ffe9a6' : 'rgba(255,255,255,0.75)') : 'rgba(0,0,0,0.25)';
          g.fillRect(-BW / 2 + 6 + i * 11, -BH / 2 + 6, 7, 10);
        });
        g.restore();
      };
      tower.forEach((f, i) => {
        const k = i / Math.max(1, tower.length);
        drawFloor(f, f.x + sway * k, GROUND - (i + 1) * BH);
      });
      if (flash) {
        g.fillStyle = `rgba(255,255,255,${flash * 0.5})`;
        const top = tower[tower.length - 1]!;
        g.fillRect(top.x - BW / 2 - 4 + sway, topY() - 3, BW + 8, BH + 6);
      }
      // crane and hanging floor
      const s = swing();
      const py = pivotY();
      g.strokeStyle = P.dim;
      g.lineWidth = 1;
      if (!falling) {
        g.beginPath();
        g.moveTo(W / 2, py - 40);
        g.lineTo(s.x, py + 70);
        g.stroke();
        drawFloor(hanging, s.x, py + 70);
      } else {
        drawFloor(falling.floor, falling.x, falling.y, falling.rot);
      }
      g.fillStyle = P.ink;
      g.fillRect(0, py - 44, W, 4);
      g.restore();
      text(g, `${tower.length - 1} floors`, 8, 14, 11, P.ink);
      text(g, '♥'.repeat(Math.max(0, lives)), W - 8, 14, 12, P.danger, 'right');
      if (popup) text(g, popup.text, W / 2, 60, 16, P.gold, 'center');
    },
  };
  return game;
};
