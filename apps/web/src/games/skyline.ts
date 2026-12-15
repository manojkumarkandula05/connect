import { particles, popups, rng, roundRect, shaker, text, type CreateGame, type Game, type Input } from './core';
import { palette } from './palette';
import { sfx } from './audio';
import { skin } from './skins';

/**
 * Skyline: a cargo drone swings each module on an energy tether; tap to release it onto the tower.
 * Line them up for a perfect stack. Same course for everyone in a race.
 * Looks: a parallax mega-city with flying traffic, glass modules with glowing edges, light pulses running
 * up the tower on perfects, and four city themes.
 */
const THEMES: Record<string, { sky: [string, string, string]; city: [string, string]; glow: string[]; edge: string; window: string; ground: string; sun?: [string, string]; aurora?: boolean; traffic: string; mono?: boolean }> = {
  neon: { sky: ['#05020f', '#1b0a3a', '#3a0f4f'], city: ['#120a2a', '#1d1140'], glow: ['#ff2bd6', '#19e3ff', '#8a5cff', '#3dff9a'], edge: '#19e3ff', window: '#9ef3ff', ground: '#0a0618', traffic: '#ff2bd6' },
  sunset: { sky: ['#1a0630', '#6b1d5c', '#ff7a45'], city: ['#2a0b3a', '#3d1248'], glow: ['#ff7a45', '#ffb347', '#ff2bd6', '#ffd166'], edge: '#ffd166', window: '#ffe2b0', ground: '#1a0526', sun: ['#ffd166', '#ff2b6a'], traffic: '#ffd166' },
  aurora: { sky: ['#020a10', '#04202a', '#0a3a3a'], city: ['#06161c', '#0a2228'], glow: ['#38f2a5', '#4fc3f7', '#a78bfa', '#2dd4bf'], edge: '#38f2a5', window: '#c8fff0', ground: '#031015', aurora: true, traffic: '#38f2a5' },
  mono: { sky: ['#f4f4f2', '#e6e6e3', '#d4d4d0'], city: ['#cfcfca', '#bdbdb8'], glow: ['#1a1a1a', '#3a3a3a', '#555555', '#222222'], edge: '#111111', window: '#ffffff', ground: '#c4c4bf', traffic: '#111111', mono: true },
};
export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const R = rng(seed);
  const W = 240;
  const H = 400;
  let BW = 74;
  const BH = 26;
  const GROUND = 370;
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  let landed = 0;
  type Floor = { x: number; color: number; windows: boolean[]; w: number; sign: boolean };
  void P;
  const TH = () => THEMES[skin('skyline', 'theme')] ?? THEMES.neon!;
  const newFloor = (x: number): Floor => ({ x, color: R.int(0, 3), windows: Array.from({ length: 16 }, () => R.chance(0.62)), w: BW, sign: R.chance(0.18) });
  let pulse = -1; // light pulse running up the tower after a perfect (floor index)
  let ring = 0;
  const traffic = Array.from({ length: 9 }, (_, i) => ({ x: R.next() * W, y: 40 + R.next() * 300, v: (R.chance(0.5) ? 1 : -1) * (30 + R.next() * 50), layer: i % 3 }));
  const far = Array.from({ length: 22 }, (_, i) => ({ x: i * 12 - 8, h: R.int(40, 150), w: R.int(8, 14), spire: R.chance(0.3) }));
  const near = Array.from({ length: 12 }, (_, i) => ({ x: i * 22 - 10, h: R.int(30, 100), w: R.int(16, 22) }));
  const tower: Floor[] = [newFloor(W / 2)];
  let swingT = 0;
  let falling: { x: number; y: number; vx: number; vy: number; rot: number; floor: Floor; miss: boolean } | null = null;
  let hanging = newFloor(0);
  let cam = 0;
  let lives = 3;
  let combo = 0;
  let flash = 0;
  let popup: { text: string; t: number } | null = null;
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

  const game: Game = {
    width: W,
    height: H,
    score: 0,
    over: false,
    bg: THEMES.neon!.sky[0],
    update(dt: number, input: Input) {
      swingT += dt;
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      landed = Math.max(0, landed - dt * 3);
      game.bg = TH().sky[0];
      if (pulse >= 0) {
        pulse += dt * 28;
        if (pulse > tower.length + 2) pulse = -1;
      }
      if (ring > 0) ring = Math.max(0, ring - dt * 1.6);
      for (const c of traffic) {
        c.x += c.v * dt * (0.5 + c.layer * 0.35);
        if (c.x < -20) c.x = W + 20;
        if (c.x > W + 20) c.x = -20;
      }
      flash = Math.max(0, flash - dt * 2);
      if (popup && (popup.t -= dt) <= 0) popup = null;
      const target = Math.max(0, GROUND - topY() - 200);
      cam += (target - cam) * Math.min(1, dt * 3);
      if (!falling && (input.pointer.tapped || input.pressed.has('a') || input.pressed.has('up'))) {
        const s = swing();
        falling = { x: s.x, y: pivotY() + 70, vx: s.vx * 0.12, vy: 0, rot: 0, floor: hanging, miss: false };
        hanging = newFloor(0);
        hanging.w = BW;
        sfx('whoosh', 0.6);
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
        if (Math.abs(dx) > (top.w + falling.floor.w) / 2 * 0.72) {
          falling.miss = true;
          falling.vx = Math.sign(dx) * 90;
          lives--;
          combo = 0;
          shake.kick(6);
          sfx(lives > 0 ? 'error' : 'boom');
          navigator.vibrate?.(60);
          popup = { text: lives > 0 ? 'Missed!' : 'Collapsed!', t: 1 };
          return;
        }
        const perfect = Math.abs(dx) < 4;
        const x = perfect ? top.x : falling.x;
        tower.push({ ...falling.floor, x });
        combo = perfect ? combo + 1 : 0;
        landed = 1;
        shake.kick(perfect ? 3 : 1.5);
        sfx(perfect ? 'match' : 'place', perfect ? 0.8 : 0.7);
        if (perfect) {
          pulse = 0;
          ring = 1;
          if (combo >= 3) sfx('power', 0.5);
        }
        const ly = topY() + cam;
        fx.burst(x, ly + BH, [TH().edge, '#fff'], perfect ? 22 : 8, 70, { g: 60, life: 0.6 });
        if (perfect) fx.burst(x, ly, [TH().glow[0]!, TH().glow[1]!, '#fff'], 18, 130, { shape: 'star', g: 30 });
        // Three perfects in a row widen the floors again; sloppy landings narrow them.
        if (perfect && combo % 3 === 0 && BW < 92) {
          BW = Math.min(92, BW + 8);
          pops.add(W / 2, 90, 'WIDER MODULES', TH().edge, 12);
        } else if (!perfect && Math.abs(dx) > BW * 0.35) BW = Math.max(46, BW - 4);
        hanging.w = BW;
        if (tower.length % 10 === 1 && tower.length > 1) {
          lives = Math.min(3, lives + 1);
          pops.add(W / 2, 110, `${tower.length - 1} FLOORS · +♥`, '#ff5a7a', 12);
          sfx('level');
        }
        game.score += 10 + (perfect ? 15 * combo : Math.max(0, 8 - Math.round(Math.abs(dx) / 4)));
        if (perfect) {
          flash = 1;
          popup = { text: combo > 1 ? `Perfect ×${combo}` : 'Perfect!', t: 0.9 };
        }
        falling = null;
      }
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      const T = TH();
      const alt = Math.min(1, cam / 1600);
      // sky: three-stop gradient that deepens as the tower climbs
      const sky = g.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, T.sky[0]);
      sky.addColorStop(0.55 - alt * 0.25, T.sky[1]);
      sky.addColorStop(1, T.sky[2]);
      g.fillStyle = sky;
      g.fillRect(0, 0, W, H);
      // stars
      if (!T.mono) {
        for (const st of stars) {
          g.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(t * 1.5 + st.x));
          g.fillStyle = '#fff';
          g.fillRect(st.x, ((st.y + cam * 0.15) % 600) - 100, 1.2, 1.2);
        }
        g.globalAlpha = 1;
      }
      // a synthwave sun, or aurora ribbons
      if (T.sun) {
        const sy = 250 + cam * 0.08;
        const sg = g.createLinearGradient(0, sy - 60, 0, sy + 60);
        sg.addColorStop(0, T.sun[0]);
        sg.addColorStop(1, T.sun[1]);
        g.fillStyle = sg;
        g.beginPath();
        g.arc(W / 2, sy, 58, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = T.sky[2];
        for (let k = 0; k < 7; k++) g.fillRect(W / 2 - 60, sy + 8 + k * 8, 120, 1.5 + k * 0.6);
      }
      if (T.aurora) {
        for (let k = 0; k < 3; k++) {
          g.globalAlpha = 0.18;
          g.fillStyle = T.glow[k]!;
          g.beginPath();
          for (let x = 0; x <= W; x += 8) g.lineTo(x, 60 + k * 26 + Math.sin(x / 40 + t * 0.6 + k) * 14 + cam * 0.05);
          for (let x = W; x >= 0; x -= 8) g.lineTo(x, 110 + k * 26 + Math.sin(x / 30 + t * 0.5 + k * 2) * 18 + cam * 0.05);
          g.fill();
        }
        g.globalAlpha = 1;
      }
      // parallax mega-city: far towers (slow), flying traffic, near towers
      const city = (list: { x: number; h: number; w: number; spire?: boolean }[], par: number, col: string, base: number, lit: boolean) => {
        for (const b of list) {
          const y = base + cam * par;
          g.fillStyle = col;
          g.fillRect(b.x, y - b.h, b.w, b.h + 400);
          if (b.spire) g.fillRect(b.x + b.w / 2 - 0.5, y - b.h - 14, 1, 14);
          if (lit && !T.mono)
            for (let wy = y - b.h + 4; wy < y; wy += 7)
              for (let wx = b.x + 2; wx < b.x + b.w - 2; wx += 4) if (((wx * 7 + wy * 13) | 0) % 5 === 0) {
                g.fillStyle = T.glow[(((wx + wy) | 0) % 4 + 4) % 4]!;
                g.globalAlpha = 0.55;
                g.fillRect(wx, wy, 1.5, 2);
                g.globalAlpha = 1;
              }
        }
      };
      city(far, 0.35, T.city[0], GROUND - 20, true);
      for (const c of traffic) {
        const y = c.y + cam * (0.3 + c.layer * 0.15);
        g.fillStyle = T.traffic;
        g.globalAlpha = 0.5 + c.layer * 0.2;
        g.fillRect(c.x, y, 3 + c.layer, 1.2);
        g.globalAlpha = 0.15;
        g.fillRect(c.x - Math.sign(c.v) * 10, y, 10, 1.2);
        g.globalAlpha = 1;
      }
      city(near, 0.6, T.city[1], GROUND + 10, false);

      g.save();
      const o = shake.offset();
      g.translate(o.x * 0.5, cam + o.y * 0.5);
      // ground deck with a perspective grid
      g.fillStyle = T.ground;
      g.fillRect(0, GROUND, W, 200);
      g.strokeStyle = T.edge;
      g.globalAlpha = 0.25;
      g.lineWidth = 1;
      for (let k = 0; k < 6; k++) {
        g.beginPath();
        g.moveTo(0, GROUND + 4 + k * k * 3);
        g.lineTo(W, GROUND + 4 + k * k * 3);
        g.stroke();
      }
      for (let k = -6; k <= 6; k++) {
        g.beginPath();
        g.moveTo(W / 2 + k * 8, GROUND);
        g.lineTo(W / 2 + k * 40, GROUND + 110);
        g.stroke();
      }
      g.globalAlpha = 1;

      const sway = Math.sin(t * 1.4) * Math.min(6, tower.length * 0.25);
      const drawFloor = (f: Floor, x: number, y: number, rot = 0, idx = -1, ghost = 0) => {
        const col = T.glow[f.color % T.glow.length]!;
        g.save();
        g.translate(x, y + BH / 2);
        g.rotate(rot);
        const fw = f.w;
        // glass body
        const body = g.createLinearGradient(-fw / 2, -BH / 2, fw / 2, BH / 2);
        body.addColorStop(0, T.mono ? '#fafafa' : 'rgba(20,20,40,0.92)');
        body.addColorStop(1, T.mono ? '#d9d9d6' : 'rgba(8,8,20,0.96)');
        g.fillStyle = body;
        roundRect(g, -fw / 2, -BH / 2, fw, BH, 3);
        g.fill();
        // lit windows: a grid of panes, colour from the module's tint
        const cols = Math.max(3, Math.floor((fw - 8) / 7));
        for (let r = 0; r < 2; r++)
          for (let i = 0; i < cols; i++) {
            const on = f.windows[(i + r * 5) % f.windows.length];
            g.fillStyle = on ? (T.mono ? '#2a2a2a' : T.window) : T.mono ? '#e2e2de' : 'rgba(255,255,255,0.05)';
            g.globalAlpha = on ? (T.mono ? 0.85 : 0.7 + 0.3 * Math.sin(t * 2 + i + r)) : 1;
            g.fillRect(-fw / 2 + 5 + i * 7, -BH / 2 + 5 + r * 8, 4.5, 5.5);
          }
        g.globalAlpha = 1;
        // glowing edges (top and bottom bars) in the module colour
        g.save();
        if (!T.mono) {
          g.shadowColor = col;
          g.shadowBlur = 8;
        }
        g.fillStyle = col;
        g.fillRect(-fw / 2, -BH / 2, fw, 2);
        g.fillRect(-fw / 2, BH / 2 - 2, fw, 2);
        g.restore();
        if (f.sign) {
          g.fillStyle = col;
          g.globalAlpha = 0.85;
          roundRect(g, fw / 2 - 16, -4, 12, 8, 2);
          g.fill();
          g.globalAlpha = 1;
        }
        // the light pulse running up after a perfect
        if (idx >= 0 && pulse >= 0 && Math.abs(pulse - idx) < 1.5) {
          g.fillStyle = `rgba(255,255,255,${0.55 * (1 - Math.abs(pulse - idx) / 1.5)})`;
          roundRect(g, -fw / 2, -BH / 2, fw, BH, 3);
          g.fill();
        }
        if (ghost) {
          g.fillStyle = `rgba(255,255,255,${ghost})`;
          roundRect(g, -fw / 2, -BH / 2, fw, BH, 3);
          g.fill();
        }
        g.restore();
      };
      tower.forEach((f, i) => {
        const k = i / Math.max(1, tower.length);
        drawFloor(f, f.x + sway * k, GROUND - (i + 1) * BH + (i === tower.length - 1 ? -landed * 3 : 0), 0, i, i === tower.length - 1 ? flash * 0.5 : 0);
      });
      // shockwave ring at the top on a perfect
      if (ring > 0) {
        const top = tower[tower.length - 1]!;
        g.strokeStyle = T.edge;
        g.globalAlpha = ring;
        g.lineWidth = 2;
        g.beginPath();
        g.ellipse(top.x + sway, topY() + BH, top.w * (0.6 + (1 - ring) * 1.2), 6 + (1 - ring) * 8, 0, 0, Math.PI * 2);
        g.stroke();
        g.globalAlpha = 1;
      }
      // the drone and its energy tether
      const s = swing();
      const py = pivotY();
      if (!falling) {
        // where it would land: a faint guide down to the tower
        const top = tower[tower.length - 1]!;
        const dx = s.x - top.x;
        const good = Math.abs(dx) < 4;
        g.strokeStyle = good ? T.edge : 'rgba(255,255,255,0.15)';
        g.setLineDash([2, 4]);
        g.beginPath();
        g.moveTo(s.x, py + 70 + BH);
        g.lineTo(s.x, topY());
        g.stroke();
        g.setLineDash([]);
        // tether
        const tg = g.createLinearGradient(0, py - 10, 0, py + 70);
        tg.addColorStop(0, T.edge);
        tg.addColorStop(1, 'rgba(255,255,255,0.1)');
        g.strokeStyle = tg;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(s.x, py - 8);
        g.lineTo(s.x, py + 70);
        g.stroke();
        drawFloor(hanging, s.x, py + 70);
      } else {
        // motion trail
        for (let k = 1; k <= 3; k++) {
          g.globalAlpha = 0.12 / k;
          drawFloor(falling.floor, falling.x - falling.vx * 0.02 * k, falling.y - falling.vy * 0.02 * k, falling.rot);
        }
        g.globalAlpha = 1;
        drawFloor(falling.floor, falling.x, falling.y, falling.rot);
      }
      // drone body
      const dxp = falling ? W / 2 + Math.sin(t) * 20 : s.x;
      g.save();
      g.translate(dxp, py - 14);
      g.fillStyle = T.mono ? '#111' : '#1d1f2e';
      roundRect(g, -14, -4, 28, 8, 4);
      g.fill();
      g.fillStyle = T.edge;
      g.fillRect(-10, 3, 20, 1.5);
      for (const side of [-1, 1]) {
        g.fillStyle = 'rgba(255,255,255,0.35)';
        g.beginPath();
        g.ellipse(side * 16, -5, 8, 1.4 + Math.abs(Math.sin(t * 40)) * 0.8, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = Math.sin(t * 6) > 0 ? '#ff3b5c' : '#3bff9a';
      g.fillRect(-1, -6, 2, 2);
      g.restore();
      fx.draw(g);
      g.restore();
      pops.draw(g);
      // HUD
      const ink = T.mono ? '#111' : '#fff';
      text(g, `${tower.length - 1}`, 10, 16, 16, ink);
      text(g, 'FLOORS', 10, 30, 6, T.mono ? '#555' : 'rgba(255,255,255,0.6)');
      text(g, `ALT ${Math.round((tower.length - 1) * 4.2)}m`, 10, 40, 6, T.edge);
      text(g, '♥'.repeat(Math.max(0, lives)), W - 10, 16, 12, '#ff5a7a', 'right');
      if (combo > 1) text(g, `PERFECT ×${combo}`, W - 10, 30, 7, T.edge, 'right');
      if (popup) text(g, popup.text, W / 2, 64 - (0.9 - popup.t) * 20, 16, T.mono ? '#111' : T.edge, 'center');
    },
  };
  return game;
};
