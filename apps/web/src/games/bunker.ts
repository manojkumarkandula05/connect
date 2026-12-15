import { sfx } from './audio';
import { skin } from './skins';
import { clamp, rng, text, type CreateGame, type Game, type Input, type Rng } from './core';
import { palette } from './palette';

/** Bunker 3D: a first-person maze. Beat the sentries, grab supplies, find the green exit door. */
const MAP = 24;
const TS = 64;

function canvas(w = TS, h = TS) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function wallTextures(R: Rng, accent: string) {
  const noise = (g: CanvasRenderingContext2D, amount: number) => {
    for (let i = 0; i < 500; i++) {
      g.fillStyle = `rgba(${R.chance(0.5) ? '255,255,255' : '0,0,0'},${R.next() * amount})`;
      g.fillRect(R.int(0, 63), R.int(0, 63), 1, 1);
    }
  };
  // 1 stone blocks
  const [stone, s] = canvas();
  s.fillStyle = '#6d6f73';
  s.fillRect(0, 0, TS, TS);
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 3; col++) {
      const x = col * 24 - (row % 2 ? 12 : 0);
      s.fillStyle = ['#7a7c80', '#717378', '#83858a'][R.int(0, 2)]!;
      s.fillRect(x + 1, row * 16 + 1, 22, 14);
    }
  noise(s, 0.15);
  // 2 metal panels
  const [metal, m] = canvas();
  m.fillStyle = '#4f6274';
  m.fillRect(0, 0, TS, TS);
  m.fillStyle = '#5c7186';
  m.fillRect(2, 2, 28, 60);
  m.fillRect(34, 2, 28, 60);
  m.fillStyle = '#3a4856';
  for (const [x, y] of [[5, 5], [26, 5], [5, 58], [26, 58], [37, 5], [58, 5], [37, 58], [58, 58]]) m.fillRect(x!, y!, 2, 2);
  noise(m, 0.1);
  // 3 wood planks
  const [wood, w] = canvas();
  for (let i = 0; i < 8; i++) {
    w.fillStyle = ['#6b4a2e', '#75522f', '#5f4127'][i % 3]!;
    w.fillRect(i * 8, 0, 8, TS);
    w.fillStyle = 'rgba(0,0,0,0.25)';
    w.fillRect(i * 8, 0, 1, TS);
  }
  noise(w, 0.12);
  // 9 exit door
  const [exit, e] = canvas();
  e.fillStyle = '#2e3a2e';
  e.fillRect(0, 0, TS, TS);
  e.fillStyle = accent;
  e.fillRect(10, 6, 44, 58);
  e.fillStyle = 'rgba(0,0,0,0.35)';
  e.fillRect(14, 10, 36, 50);
  e.fillStyle = accent;
  e.beginPath();
  e.moveTo(22, 32);
  e.lineTo(38, 22);
  e.lineTo(38, 42);
  e.fill();
  e.fillRect(36, 28, 10, 8);
  return { 1: stone, 2: metal, 3: wood, 9: exit } as Record<number, HTMLCanvasElement>;
}

function spriteTextures(accent: string) {
  const sentry = (firing: boolean) => {
    const [c, g] = canvas();
    g.fillStyle = '#3c4148';
    g.fillRect(24, 44, 6, 18);
    g.fillRect(34, 44, 6, 18);
    g.fillStyle = '#8a929c';
    g.fillRect(18, 22, 28, 24);
    g.fillStyle = '#5a616b';
    g.fillRect(18, 40, 28, 6);
    g.fillStyle = '#b6bdc6';
    g.fillRect(22, 6, 20, 16);
    g.fillStyle = firing ? '#fff3a0' : '#ff4d3d';
    g.fillRect(25, 11, 14, 5);
    g.fillStyle = '#2a2e33';
    g.fillRect(44, 28, 12, 5);
    if (firing) {
      g.fillStyle = '#ffd34d';
      g.beginPath();
      g.arc(58, 30, 6, 0, Math.PI * 2);
      g.fill();
    }
    return c;
  };
  const [scrap, s] = canvas();
  s.fillStyle = '#5a616b';
  s.fillRect(14, 54, 36, 8);
  s.fillStyle = '#8a929c';
  s.fillRect(20, 50, 14, 6);
  s.fillStyle = '#ff4d3d';
  s.fillRect(36, 52, 6, 3);
  const [med, md] = canvas();
  md.fillStyle = '#eef2ea';
  md.fillRect(16, 36, 32, 26);
  md.fillStyle = accent;
  md.fillRect(29, 40, 6, 18);
  md.fillRect(23, 46, 18, 6);
  const [ammo, a] = canvas();
  a.fillStyle = '#c9a03a';
  a.fillRect(18, 42, 28, 20);
  a.fillStyle = '#7a5f1e';
  a.fillRect(18, 48, 28, 3);
  a.fillStyle = '#f2d27a';
  for (let i = 0; i < 4; i++) a.fillRect(21 + i * 6, 36, 3, 7);
  return { sentry: sentry(false), firing: sentry(true), scrap, med, ammo };
}

export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  const W = 356;
  const VIEW = 176;
  let shakeT = 0;
  let kills = 0;
  let flashKill = 0;
  const sparks: { x: number; y: number; vx: number; vy: number; t: number }[] = [];
  let level = 1;
  let R = rng(seed);
  const tex = wallTextures(rng(seed ^ 0x5bd1e995), theme.accent);
  const spr = spriteTextures(theme.accent);
  let map: number[][] = [];
  type Enemy = { x: number; y: number; hp: number; alert: boolean; cd: number; fire: number; dead: boolean; hit: number };
  type Item = { x: number; y: number; kind: 'med' | 'ammo'; taken: boolean };
  let enemies: Enemy[] = [];
  let items: Item[] = [];
  let px = 0;
  let py = 0;
  let dir = 0;
  let hp = 100;
  let ammo = 24;
  let cooldown = 0;
  let muzzle = 0;
  let hurt = 0;
  let won = 0;
  let bob = 0;
  let message: { text: string; t: number } | null = null;
  const zbuf = new Float32Array(W);

  const build = () => {
    R = rng(seed + level * 104729);
    map = Array.from({ length: MAP }, (_, y) => Array.from({ length: MAP }, (_, x) => 1 + (((x >> 3) + (y >> 3)) % 3)));
    const rooms: { x: number; y: number; w: number; h: number }[] = [];
    for (let tries = 0; tries < 200 && rooms.length < 6 + Math.min(3, level); tries++) {
      const w = R.int(3, 6);
      const h = R.int(3, 6);
      const x = R.int(1, MAP - w - 1);
      const y = R.int(1, MAP - h - 1);
      if (rooms.some((r) => x < r.x + r.w + 1 && x + w + 1 > r.x && y < r.y + r.h + 1 && y + h + 1 > r.y)) continue;
      rooms.push({ x, y, w, h });
    }
    const carve = (x: number, y: number) => (map[y]![x] = 0);
    for (const r of rooms) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) carve(x, y);
    const centre = (r: (typeof rooms)[number]) => ({ x: Math.floor(r.x + r.w / 2), y: Math.floor(r.y + r.h / 2) });
    for (let i = 1; i < rooms.length; i++) {
      const a = centre(rooms[i - 1]!);
      const b = centre(rooms[i]!);
      for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) carve(x, a.y);
      for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) carve(b.x, y);
    }
    const start = centre(rooms[0]!);
    px = start.x + 0.5;
    py = start.y + 0.5;
    // Exit door on a wall of the last room that touches its floor.
    const last = rooms[rooms.length - 1]!;
    const candidates: [number, number][] = [];
    for (let x = last.x; x < last.x + last.w; x++) candidates.push([x, last.y - 1], [x, last.y + last.h]);
    for (let y = last.y; y < last.y + last.h; y++) candidates.push([last.x - 1, y], [last.x + last.w, y]);
    const ok = candidates.filter(([x, y]) => x > 0 && y > 0 && x < MAP - 1 && y < MAP - 1 && map[y]![x] !== 0);
    const [ex, ey] = ok.length ? R.pick(ok) : [last.x - 1, last.y];
    map[ey]![ex] = 9;
    // Face the first corridor.
    const second = rooms[1] ? centre(rooms[1]) : { x: px + 1, y: py };
    dir = Math.atan2(second.y - py, second.x - px);
    enemies = [];
    items = [];
    rooms.slice(1).forEach((r, i) => {
      const n = R.int(1, 1 + Math.min(3, Math.floor((level + i) / 2)));
      for (let k = 0; k < n; k++) enemies.push({ x: r.x + 0.5 + R.int(0, r.w - 1), y: r.y + 0.5 + R.int(0, r.h - 1), hp: 2 + Math.floor(level / 3), alert: false, cd: 1 + R.next() * 2, fire: 0, dead: false, hit: 0 });
      if (R.chance(0.55)) items.push({ x: r.x + 0.5 + R.int(0, r.w - 1), y: r.y + 0.5 + R.int(0, r.h - 1), kind: R.chance(0.5) ? 'med' : 'ammo', taken: false });
    });
    message = { text: `LEVEL ${level}`, t: 1.5 };
  };
  build();

  const cell = (x: number, y: number) => (x < 0 || y < 0 || x >= MAP || y >= MAP ? 1 : map[Math.floor(y)]![Math.floor(x)]!);
  const sight = (ax: number, ay: number, bx: number, by: number) => {
    const d = Math.hypot(bx - ax, by - ay);
    for (let s = 0; s < d; s += 0.15) if (cell(ax + ((bx - ax) * s) / d, ay + ((by - ay) * s) / d)) return false;
    return true;
  };
  const tryMove = (o: { x: number; y: number }, nx: number, ny: number, player = false) => {
    const m = 0.22;
    const hit = (x: number, y: number) => cell(x - m, y - m) || cell(x + m, y - m) || cell(x - m, y + m) || cell(x + m, y + m);
    if (player) {
      const door = [cell(nx + m * Math.sign(nx - o.x), o.y), cell(o.x, ny + m * Math.sign(ny - o.y))].includes(9);
      if (door && won <= 0) {
        game.score += 500 + hp * 2;
        won = 1.6;
        sfx('level');
        message = { text: 'EXIT FOUND', t: 1.6 };
      }
    }
    if (!hit(nx, o.y)) o.x = nx;
    if (!hit(o.x, ny)) o.y = ny;
  };

  const game: Game = {
    width: W,
    height: 200,
    score: 0,
    over: false,
    bg: '#0c0d0e',
    update(dt: number, input: Input) {
      shakeT = Math.max(0, shakeT - dt);
      flashKill = Math.max(0, flashKill - dt);
      for (const sp of sparks) {
        sp.t -= dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vy += 300 * dt;
      }
      while (sparks.length && sparks[0]!.t <= 0) sparks.shift();
      // Mouse-look (desktop, pointer locked): the game consumes the movement.
      if (input.look) {
        dir += input.look * 0.0045;
        input.look = 0;
      }
      if (message && (message.t -= dt) <= 0) message = null;
      if (won > 0) {
        if ((won -= dt) <= 0) {
          level++;
          build();
        }
        return;
      }
      cooldown = Math.max(0, cooldown - dt);
      muzzle = Math.max(0, muzzle - dt);
      hurt = Math.max(0, hurt - dt);
      const strafe = input.held.has('b');
      const st = input.stick;
      const analog = Math.abs(st.x) > 0.05 || Math.abs(st.y) > 0.05;
      const turn = analog ? st.x : (input.held.has('right') ? 1 : 0) - (input.held.has('left') ? 1 : 0);
      const fwd = analog ? -st.y : (input.held.has('up') ? 1 : 0) - (input.held.has('down') ? 1 : 0);
      if (!strafe) dir += turn * 2.6 * dt;
      const sp = 3 * dt;
      const me = { x: px, y: py };
      const mx = Math.cos(dir) * fwd * sp + (strafe ? Math.cos(dir + Math.PI / 2) * turn * sp : 0);
      const my = Math.sin(dir) * fwd * sp + (strafe ? Math.sin(dir + Math.PI / 2) * turn * sp : 0);
      if (mx || my) {
        tryMove(me, px + mx, py + my, true);
        bob += dt * 10;
      }
      px = me.x;
      py = me.y;
      if (input.pressed.has('a') && cooldown <= 0) {
        if (ammo <= 0) (message = { text: 'OUT OF AMMO', t: 0.8 }), sfx('error');
        else {
          ammo--;
          sfx('boom', 0.35);
          cooldown = 0.32;
          muzzle = 0.08;
          shakeT = 0.12;
          for (let k = 0; k < 6; k++) sparks.push({ x: W / 2 + (Math.random() - 0.5) * 10, y: VIEW / 2, vx: (Math.random() - 0.5) * 160, vy: -Math.random() * 120, t: 0.3 });
          let best: Enemy | null = null;
          let bestD = 99;
          for (const e of enemies) {
            if (e.dead) continue;
            const d = Math.hypot(e.x - px, e.y - py);
            let diff = Math.atan2(e.y - py, e.x - px) - dir;
            diff = Math.atan2(Math.sin(diff), Math.cos(diff));
            if (Math.abs(diff) < Math.atan(0.3 / d) + 0.03 && d < bestD && sight(px, py, e.x, e.y)) {
              best = e;
              bestD = d;
            }
          }
          if (best) {
            best.hp -= R.chance(0.25) ? 2 : 1;
            best.hit = 0.15;
            best.alert = true;
            sfx('hit', 0.5);
            if (best.hp <= 0) {
              best.dead = true;
              sfx('capture');
              game.score += 100;
              kills++;
              flashKill = 0.6;
              message = { text: kills % 5 === 0 ? `${kills} DOWN` : '+100', t: 0.6 };
            }
          }
        }
      }
      for (const e of enemies) {
        if (e.dead) continue;
        e.hit = Math.max(0, e.hit - dt);
        e.fire = Math.max(0, e.fire - dt);
        const d = Math.hypot(e.x - px, e.y - py);
        const see = d < 12 && sight(e.x, e.y, px, py);
        if (see) e.alert = true;
        if (!e.alert) continue;
        if (d > 2.2) {
          const s = (1.2 + level * 0.08) * dt;
          tryMove(e, e.x + ((px - e.x) / d) * s, e.y + ((py - e.y) / d) * s);
        }
        e.cd -= dt;
        if (e.cd <= 0 && see && d < 10) {
          e.cd = 1.1 + R.next() * 1.6;
          e.fire = 0.15;
          sfx('zap', clamp(1 - d / 10, 0.2, 0.7));
          if (R.chance(clamp(0.8 - d * 0.06, 0.15, 0.8))) {
            hp -= Math.round(R.int(5, 12) * (1 + level * 0.08));
            hurt = 0.3;
            sfx('thud');
            shakeT = 0.25;
            navigator.vibrate?.(40);
          }
        }
      }
      for (const it of items)
        if (!it.taken && Math.hypot(it.x - px, it.y - py) < 0.6) {
          if (it.kind === 'med' && hp >= 100) continue;
          it.taken = true;
          sfx('coin');
          if (it.kind === 'med') {
            hp = Math.min(100, hp + 30);
            message = { text: '+30 HP', t: 0.7 };
          } else {
            ammo += 12;
            message = { text: '+12 AMMO', t: 0.7 };
          }
          game.score += 10;
        }
      if (hp <= 0) {
        hp = 0;
        game.over = true;
      }
    },
    draw(g: CanvasRenderingContext2D) {
      g.save();
      if (shakeT) g.translate((Math.random() - 0.5) * shakeT * 24, (Math.random() - 0.5) * shakeT * 24);
      const ceil = g.createLinearGradient(0, 0, 0, VIEW / 2);
      ceil.addColorStop(0, '#202326');
      ceil.addColorStop(1, '#0c0d0e');
      g.fillStyle = ceil;
      g.fillRect(0, 0, W, VIEW / 2);
      const floor = g.createLinearGradient(0, VIEW / 2, 0, VIEW);
      floor.addColorStop(0, '#121311');
      floor.addColorStop(1, '#3a3d36');
      g.fillStyle = floor;
      g.fillRect(0, VIEW / 2, W, VIEW / 2);
      const dx = Math.cos(dir);
      const dy = Math.sin(dir);
      const plx = -dy * 0.66;
      const ply = dx * 0.66;
      for (let x = 0; x < W; x++) {
        const cam = (2 * x) / W - 1;
        const rx = dx + plx * cam;
        const ry = dy + ply * cam;
        let mx = Math.floor(px);
        let my = Math.floor(py);
        const ddx = Math.abs(1 / rx);
        const ddy = Math.abs(1 / ry);
        const sx = rx < 0 ? -1 : 1;
        const sy = ry < 0 ? -1 : 1;
        let sdx = (rx < 0 ? px - mx : mx + 1 - px) * ddx;
        let sdy = (ry < 0 ? py - my : my + 1 - py) * ddy;
        let side = 0;
        let hit = 0;
        for (let i = 0; i < 64 && !hit; i++) {
          if (sdx < sdy) {
            sdx += ddx;
            mx += sx;
            side = 0;
          } else {
            sdy += ddy;
            my += sy;
            side = 1;
          }
          hit = cell(mx, my);
        }
        const perp = Math.max(0.05, side ? sdy - ddy : sdx - ddx);
        zbuf[x] = perp;
        const lh = VIEW / perp;
        const top = VIEW / 2 - lh / 2;
        let wx = side ? px + perp * rx : py + perp * ry;
        wx -= Math.floor(wx);
        let tx = Math.floor(wx * TS);
        if ((side === 0 && rx > 0) || (side === 1 && ry < 0)) tx = TS - tx - 1;
        g.drawImage(tex[hit] ?? tex[1]!, tx, 0, 1, TS, x, top, 1, lh);
        g.fillStyle = `rgba(0,0,0,${Math.min(0.85, perp / 11 + (side ? 0.18 : 0))})`;
        g.fillRect(x, top, 1, lh);
      }
      // Sprites, far to near.
      const sprites = [
        ...enemies.map((e) => ({ x: e.x, y: e.y, img: e.dead ? spr.scrap : e.fire > 0 ? spr.firing : spr.sentry, tint: e.hit > 0 })),
        ...items.filter((i) => !i.taken).map((i) => ({ x: i.x, y: i.y, img: i.kind === 'med' ? spr.med : spr.ammo, tint: false })),
      ].sort((a, b) => Math.hypot(b.x - px, b.y - py) - Math.hypot(a.x - px, a.y - py));
      const inv = 1 / (plx * dy - dx * ply);
      for (const s of sprites) {
        const rx = s.x - px;
        const ry = s.y - py;
        const tx = inv * (dy * rx - dx * ry);
        const ty = inv * (-ply * rx + plx * ry);
        if (ty <= 0.15) continue;
        const sx = (W / 2) * (1 + tx / ty);
        const size = Math.abs(VIEW / ty);
        const left = Math.floor(sx - size / 2);
        for (let st = Math.max(0, left); st < Math.min(W, left + size); st++) {
          if (ty >= zbuf[st]!) continue;
          const col = Math.floor(((st - left) * TS) / size);
          g.drawImage(s.img, col, 0, 1, TS, st, VIEW / 2 - size / 2, 1, size);
        }
        if (s.tint) {
          g.fillStyle = 'rgba(255,255,255,0.35)';
          g.fillRect(Math.max(0, left), VIEW / 2 - size / 2, size, size);
        }
      }
      // Blaster
      const by = VIEW - 34 + Math.abs(Math.sin(bob)) * 3;
      if (muzzle > 0) {
        g.fillStyle = '#ffe27a';
        g.beginPath();
        g.arc(W / 2, by - 6, 10, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#2a2e33';
      g.fillRect(W / 2 - 14, by, 28, 40);
      g.fillStyle = P.accent;
      g.fillRect(W / 2 - 8, by - 4, 16, 10);
      g.fillStyle = '#5a616b';
      g.fillRect(W / 2 - 3, by - 8, 6, 8);
      {
        // crosshair in the chosen style
        const sightCol = ({ green: '#4ade80', red: '#ef4444', cyan: '#22d3ee', gold: '#f5c518' } as Record<string, string>)[skin('bunker', 'sight')] ?? '#4ade80';
        g.fillStyle = sightCol;
        g.strokeStyle = sightCol;
        if (skin('bunker', 'sight') === 'cyan') {
          g.lineWidth = 1;
          g.beginPath();
          g.arc(W / 2 + 0.5, VIEW / 2 + 0.5, 4, 0, Math.PI * 2);
          g.stroke();
        } else {
          g.fillRect(W / 2 - 5, VIEW / 2, 3, 1);
          g.fillRect(W / 2 + 3, VIEW / 2, 3, 1);
          g.fillRect(W / 2, VIEW / 2 - 5, 1, 3);
          g.fillRect(W / 2, VIEW / 2 + 3, 1, 3);
        }
        g.fillRect(W / 2, VIEW / 2, 1, 1);
      }
      for (const sp of sparks) {
        g.fillStyle = `rgba(255,210,120,${sp.t / 0.3})`;
        g.fillRect(sp.x, sp.y, 2, 2);
      }
      if (flashKill) {
        g.strokeStyle = `rgba(255,255,255,${flashKill})`;
        g.lineWidth = 1.5;
        for (const [ax, ay] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
          g.beginPath();
          g.moveTo(W / 2 + ax * 4, VIEW / 2 + ay * 4);
          g.lineTo(W / 2 + ax * 9, VIEW / 2 + ay * 9);
          g.stroke();
        }
      }
      g.restore();
      if (hurt > 0) {
        const v = g.createRadialGradient(W / 2, VIEW / 2, VIEW * 0.3, W / 2, VIEW / 2, W * 0.7);
        v.addColorStop(0, 'rgba(239,90,76,0)');
        v.addColorStop(1, `rgba(239,90,76,${hurt * 2.2})`);
        g.fillStyle = v;
        g.fillRect(0, 0, W, VIEW);
      }
      if (hp <= 30 && hp > 0) {
        g.fillStyle = `rgba(239,90,76,${0.08 + Math.sin(performance.now() / 150) * 0.06})`;
        g.fillRect(0, 0, W, VIEW);
      }
      // HUD
      g.fillStyle = '#16191a';
      g.fillRect(0, VIEW, W, 24);
      g.fillStyle = 'rgba(255,255,255,0.1)';
      g.fillRect(40, VIEW + 9, 50, 6);
      g.fillStyle = hp > 30 ? P.accent : P.danger;
      g.fillRect(40, VIEW + 9, hp / 2, 6);
      text(g, 'HP', 10, VIEW + 12, 11, hp > 30 ? P.accent : P.danger);
      text(g, `AMMO ${ammo}`, 104, VIEW + 12, 11, ammo > 5 ? '#f2d27a' : P.danger);
      text(g, `LV ${level}`, 200, VIEW + 12, 11, '#cfd4cc');
      text(g, `${enemies.filter((e) => !e.dead).length} LEFT`, W - 10, VIEW + 12, 11, '#cfd4cc', 'right');
      if (message) text(g, message.text, W / 2, 40, 14, '#fff', 'center');
    },
  };
  return game;
};
