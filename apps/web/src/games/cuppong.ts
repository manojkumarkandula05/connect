import { bounceFlat, fly, ringContact } from './physics';
import { particles, popups, rng, roundRect, shaker, text, type CreateGame, type Game, type Input } from './core';
import { sfx } from './audio';
import { skin } from './skins';

const CUPS: Record<string, { dark: string; mid: string; deep: string; rim: string; liquid: string; glow?: string }> = {
  red: { dark: '#a3161a', mid: '#e5383b', deep: '#8d0f13', rim: '#f1f1f1', liquid: '#3a86c8' },
  blue: { dark: '#163f80', mid: '#3d8bfd', deep: '#0f2c5c', rim: '#f1f1f1', liquid: '#f5b40b' },
  neon: { dark: '#3a6b00', mid: '#b6ff3b', deep: '#1f3a00', rim: '#eaffc8', liquid: '#ff2bd6', glow: '#b6ff3b' },
  gold: { dark: '#8a6a00', mid: '#f5c518', deep: '#5c4600', rim: '#fff6d0', liquid: '#7a1f2b' },
};
const TABLES: Record<string, { top: string; edge: string; line: string; room: [string, string]; floor: string; club?: boolean; glass?: boolean; wood?: boolean }> = {
  wood: { top: '#a8743f', edge: '#6b4524', line: 'rgba(255,255,255,0.7)', room: ['#2c2016', '#3e2d1f'], floor: '#1c140d', wood: true },
  pro: { top: '#1f6b4d', edge: '#154a35', line: 'rgba(255,255,255,0.85)', room: ['#1b2433', '#2c3e50'], floor: '#141a22' },
  glass: { top: 'rgba(120,160,180,0.35)', edge: 'rgba(160,200,220,0.6)', line: 'rgba(200,240,255,0.8)', room: ['#10161c', '#1d2a33'], floor: '#0b0f13', glass: true },
  club: { top: '#140d2a', edge: '#ff2bd6', line: 'rgba(25,227,255,0.85)', room: ['#08051a', '#1a0b33'], floor: '#05030f', club: true },
};

/**
 * Cup Pong: swipe up to throw. Ten cups racked in a triangle at the far end; bounce shots count.
 * 15 balls; each cup is 100 (more in a streak) and balls left over are a bonus.
 */
export const create: CreateGame = (seed, theme, size) => {
  const W = size?.width ?? 320;
  const H = size?.height ?? 540;
  const R = rng(seed);
  const F = 380;
  const HORIZON = H * 0.26;
  const NEAR_Y = H - 70;
  const CAM_H = NEAR_Y - HORIZON;
  const TABLE_Z = 470;
  const TABLE_W = 150;
  const CUP_R = 23;
  const CUP_H = 54;
  const BALL = 8;
  const G = 1050;
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  const s = (z: number) => F / (F + z);
  const proj = (x: number, y: number, z: number) => {
    const k = s(z);
    return { x: W / 2 + x * k, y: HORIZON + (CAM_H - y) * k, k };
  };

  const jitter = () => (R.next() - 0.5) * 2;
  const cups: { x: number; z: number; sunk: number; wobble: number }[] = [];
  const rows = [1, 2, 3, 4];
  rows.forEach((n, r) => {
    for (let i = 0; i < n; i++) cups.push({ x: (i - (n - 1) / 2) * (CUP_R * 2 + 2) + jitter(), z: 340 + r * (CUP_R * 1.75), sunk: 0, wobble: 0 });
  });
  let balls = 15;
  let streak = 0;
  let slow = 1;
  let zoom = 1;
  let focus = { x: 0, y: 0 };
  let flash = 0;
  let beat = 0;
  let aim: { p: number; dx: number; dy: number } | null = null;
  const confetti: { x: number; y: number; vx: number; vy: number; c: string; r: number; vr: number }[] = [];
  const CUP = () => CUPS[skin('cuppong', 'cups')] ?? CUPS.red!;
  const TAB = () => TABLES[skin('cuppong', 'table')] ?? TABLES.wood!;
  type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; side: number; state: 'ready' | 'flying' | 'done'; age: number; prevY: number; bounces: number; hit: boolean };
  const newBall = (): Ball => ({ x: R.int(-30, 30), y: 44, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, side: 0, state: 'ready', age: 0, prevY: 44, bounces: 0, hit: false });
  let ball = newBall();
  const trail: { x: number; y: number; z: number }[] = [];
  const live = () => cups.filter((c) => !c.sunk);

  const assist = (err: number, near: number, keep: number) => (Math.abs(err) < near ? err * keep : Math.sign(err) * (near * keep + (Math.abs(err) - near)));
  const RACK_Z = 340 + 1.5 * CUP_R * 1.75;
  const launch = (dx: number, dy: number) => {
    const len = Math.hypot(dx, dy);
    const raw = Math.max(0.5, Math.min(1.7, len / (H * 0.32)));
    const T = 0.78;
    let zT = RACK_Z + assist(raw - 1, 0.2, 0.85) * 260;
    const bs = proj(ball.x, ball.y, 0);
    const target = proj(0, CUP_H, RACK_Z);
    const a0 = Math.atan2(target.x - bs.x, bs.y - target.y);
    const a = Math.atan2(dx, -dy);
    let xT = assist((a - a0) * 420, 40, 0.9);
    // A little magnetism toward the nearest cup still standing.
    let best: (typeof cups)[number] | null = null;
    let bd = 1e9;
    for (const c of cups) {
      if (c.sunk) continue;
      const d = Math.hypot(c.x - xT, c.z - zT);
      if (d < bd) [bd, best] = [d, c];
    }
    if (best && bd < CUP_R * 0.9) {
      xT += (best.x - xT) * 0.5;
      zT += (best.z - zT) * 0.5;
    }
    const vz = zT / T;
    // a flick of the wrist: backspin, and a little sidespin from a slanted swipe. Both bend the flight
    // (physics.fly), so the throw allows for it and still arrives where it was aimed, on a curve.
    const spin = -6 - raw * 4;
    const side = Math.max(-3, Math.min(3, (a - a0) * 6));
    const lift = -spin * 0.5 * Math.abs(vz) * 0.01;
    const swerve = side * 0.5 * Math.abs(vz) * 0.01;
    return { vz, spin, side, vy: (CUP_H + 4 - ball.y) / T + ((G - lift) * T) / 2, vx: (xT - ball.x) / T - (swerve * T) / 2 };
  };
  /** The flight a swipe would give, up to the cups (ring and table bounce included). */
  const preview = (dx: number, dy: number) => {
    const b = { ...ball, ...launch(dx, dy) };
    const pts: { x: number; y: number; z: number }[] = [];
    let into = false;
    for (let i = 0; i < 160; i++) {
      for (let k = 0; k < 4; k++) {
        const py = b.y;
        fly(b, 1 / 240, G, 0.5);
        if (Math.abs(b.x) < TABLE_W && b.z > 0 && b.z < TABLE_Z) bounceFlat(b, 0, BALL, 0.62, 0.35);
        for (const c of cups) {
          if (c.sunk) continue;
          if (py >= CUP_H && b.y < CUP_H && Math.hypot(b.x - c.x, b.z - c.z) < CUP_R - BALL * 0.6) into = true;
          else ringContact(b, c.x, CUP_H, c.z, CUP_R, BALL + 1.5, 0.5);
        }
      }
      if (i % 2 === 0) pts.push({ x: b.x, y: b.y, z: b.z });
      if (into || b.y < 0 || b.z > TABLE_Z + 60) break;
    }
    return { pts, into };
  };
  const throwBall = (dx: number, dy: number) => {
    Object.assign(ball, launch(dx, dy));
    ball.state = 'flying';
    balls--;
    sfx('whoosh', 0.6);
  };
  const rain = (n: number) => {
    for (let i = 0; i < n; i++) confetti.push({ x: Math.random() * W, y: -10 - Math.random() * 80, vx: (Math.random() - 0.5) * 60, vy: 40 + Math.random() * 80, c: ['#ffd43b', '#ff5a6e', '#7dd3fc', '#b6ff3b', '#fff'][i % 5]!, r: Math.random() * 6, vr: (Math.random() - 0.5) * 10 });
  };
  const ballScreen = () => proj(ball.x, ball.y, 0);
  const rackScreen = () => proj(0, CUP_H, RACK_Z);

  const game: Game & { aimHelp: unknown } = {
    width: W,
    height: H,
    score: 0,
    over: false,
    bg: theme.dark ? '#0f1412' : '#e9efe9',
    aimHelp: { ball: ballScreen, target: rackScreen },
    update(rawDt: number, input: Input) {
      // Slow motion as the ball comes down over a cup; the camera leans in on it.
      const over = ball.state === 'flying' && ball.vy < 0 && ball.y < CUP_H + 70 && cups.some((c) => !c.sunk && Math.hypot(ball.x - c.x, ball.z - c.z) < CUP_R * 1.4);
      slow += ((over ? 0.35 : 1) - slow) * Math.min(1, rawDt * 10);
      const dt = rawDt * slow;
      const bp = proj(ball.x, ball.y, ball.z);
      const want = ball.state === 'flying' ? { x: (bp.x - W / 2) * 0.35, y: (bp.y - H / 2) * 0.25 } : { x: 0, y: 0 };
      focus.x += (want.x - focus.x) * Math.min(1, rawDt * 3);
      focus.y += (want.y - focus.y) * Math.min(1, rawDt * 3);
      zoom += ((over ? 1.22 : ball.state === 'flying' ? 1.06 : 1) - zoom) * Math.min(1, rawDt * 3);
      flash = Math.max(0, flash - rawDt * 2);
      beat += rawDt;
      const pp = input.pointer;
      aim = ball.state === 'ready' && pp.down && pp.startY !== undefined ? { p: Math.min(1.7, Math.hypot(pp.x - pp.startX!, pp.y - pp.startY!) / (H * 0.32)), dx: pp.x - pp.startX!, dy: pp.y - pp.startY! } : null;
      for (let i = confetti.length - 1; i >= 0; i--) {
        const q = confetti[i]!;
        q.vy += 260 * rawDt;
        q.x += q.vx * rawDt;
        q.y += q.vy * rawDt;
        q.r += q.vr * rawDt;
        if (q.y > H + 20) confetti.splice(i, 1);
      }
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      for (const c of cups) {
        if (c.sunk) c.sunk += dt;
        c.wobble = Math.max(0, c.wobble - dt * 3);
      }
      if (ball.state === 'ready') {
        if (!live().length || balls <= 0) return void (game.over = true);
        const p = input.pointer;
        if (p.released && p.startY !== undefined) {
          const dx = p.x - p.startX!;
          const dy = p.y - p.startY!;
          if (dy < -24) throwBall(dx, dy);
        }
        return;
      }
      ball.age += dt;
      for (let i = 0; i < 5; i++) physics(dt / 5);
      trail.push({ x: ball.x, y: ball.y, z: ball.z });
      if (trail.length > 10) trail.shift();
      if (ball.state === 'done' || ball.age > 3) {
        if (!ball.hit) {
          if (streak >= 2) sfx('lose', 0.3);
          streak = 0;
        }
        trail.length = 0;
        ball = newBall();
        if (!live().length) {
          game.score += balls * 60;
          pops.add(W / 2, H * 0.45, `ALL CUPS! +${balls * 60}`, '#ffd43b', 14);
          fx.burst(W / 2, H * 0.4, ['#ffd43b', '#fff', theme.accent, '#ef5a4c'], 50, 200, { shape: 'star', life: 1.2 });
          sfx('cheer');
          rain(80);
        }
      }
    },
    draw(g: CanvasRenderingContext2D, now: number) {
      const T = TAB();
      const o = shake.offset();
      g.save();
      g.translate(W / 2 + o.x, H / 2 + o.y);
      g.scale(zoom, zoom);
      g.translate(-W / 2 - focus.x, -H / 2 - focus.y);
      // room
      const wall = g.createLinearGradient(0, 0, 0, HORIZON);
      wall.addColorStop(0, T.room[0]);
      wall.addColorStop(1, T.room[1]);
      g.fillStyle = wall;
      g.fillRect(-60, -60, W + 120, HORIZON + 60);
      if (T.club) {
        // club lights: beams sweeping to the beat
        for (let k = 0; k < 4; k++) {
          const a = Math.sin(now * 1.3 + k * 1.7) * 0.6;
          g.save();
          g.translate((k + 0.5) * (W / 4), -6);
          g.rotate(a);
          const beam = g.createLinearGradient(0, 0, 0, HORIZON * 2);
          const col = ['rgba(255,43,214,0.35)', 'rgba(25,227,255,0.3)', 'rgba(182,255,59,0.25)', 'rgba(255,209,102,0.3)'][k]!;
          beam.addColorStop(0, col);
          beam.addColorStop(1, 'rgba(0,0,0,0)');
          g.fillStyle = beam;
          g.beginPath();
          g.moveTo(-3, 0);
          g.lineTo(3, 0);
          g.lineTo(40, HORIZON * 2);
          g.lineTo(-40, HORIZON * 2);
          g.fill();
          g.restore();
        }
      } else {
        // string lights with a soft bloom
        for (let i = 0; i < 14; i++) {
          const x = (i + 0.5) * (W / 14);
          const y = 18 + Math.sin(i * 0.9) * 6;
          const col = ['#ffd43b', '#ef5a4c', '#4c9be8', '#4cbb4f'][i % 4]!;
          const on = 0.6 + Math.sin(now * 3 + i) * 0.35;
          g.globalAlpha = on * 0.25;
          g.fillStyle = col;
          g.beginPath();
          g.arc(x, y, 8, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = on;
          g.beginPath();
          g.arc(x, y, 3, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
        g.strokeStyle = 'rgba(0,0,0,0.4)';
        g.beginPath();
        for (let i = 0; i <= 14; i++) g.lineTo(i * (W / 14), 18 + Math.sin((i - 0.5) * 0.9) * 6 - 3);
        g.stroke();
      }
      if (flash) {
        g.fillStyle = `rgba(255,255,255,${flash * 0.12})`;
        g.fillRect(-60, -60, W + 120, H + 120);
      }
      g.fillStyle = T.floor;
      g.fillRect(-60, HORIZON, W + 120, H + 60);
      // table
      const c1 = proj(-TABLE_W, 0, 0);
      const c2 = proj(TABLE_W, 0, 0);
      const c3 = proj(TABLE_W, 0, TABLE_Z);
      const c4 = proj(-TABLE_W, 0, TABLE_Z);
      // shadow under the table
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath();
      g.moveTo(c1.x - 8, c1.y + 30);
      g.lineTo(c2.x + 8, c2.y + 30);
      g.lineTo(c3.x + 6, c3.y + 10);
      g.lineTo(c4.x - 6, c4.y + 10);
      g.fill();
      g.fillStyle = T.top;
      g.beginPath();
      g.moveTo(c1.x, c1.y);
      g.lineTo(c2.x, c2.y);
      g.lineTo(c3.x, c3.y);
      g.lineTo(c4.x, c4.y);
      g.closePath();
      g.fill();
      g.save();
      g.clip();
      if (T.wood) {
        g.strokeStyle = 'rgba(0,0,0,0.12)';
        for (let x = -TABLE_W; x <= TABLE_W; x += 18) {
          const a = proj(x, 0, 0);
          const b = proj(x, 0, TABLE_Z);
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.stroke();
        }
      }
      if (T.glass || T.club) {
        // reflections sliding across a glossy top
        const sx = ((now * 40) % (W * 2)) - W * 0.5;
        const refl = g.createLinearGradient(sx, 0, sx + 80, 0);
        refl.addColorStop(0, 'rgba(255,255,255,0)');
        refl.addColorStop(0.5, T.club ? 'rgba(255,43,214,0.12)' : 'rgba(255,255,255,0.12)');
        refl.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = refl;
        g.fillRect(0, HORIZON, W, H);
      }
      g.restore();
      g.save();
      if (T.club) {
        g.shadowColor = T.edge;
        g.shadowBlur = 12;
      }
      g.strokeStyle = T.line;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(c1.x, c1.y);
      g.lineTo(c2.x, c2.y);
      g.lineTo(c3.x, c3.y);
      g.lineTo(c4.x, c4.y);
      g.closePath();
      g.stroke();
      const m1 = proj(0, 0, 0);
      const m2 = proj(0, 0, TABLE_Z);
      g.globalAlpha = 0.5;
      g.beginPath();
      g.moveTo(m1.x, m1.y);
      g.lineTo(m2.x, m2.y);
      g.stroke();
      g.globalAlpha = 1;
      g.restore();
      // table front edge thickness
      g.fillStyle = T.edge;
      g.fillRect(c1.x, c1.y, c2.x - c1.x, 14);
      // cups (far first) and the ball at its depth
      const order = cups.map((c, i) => ({ c, i })).sort((a, b) => b.c.z - a.c.z);
      let ballDrawn = false;
      for (const { c } of order) {
        if (!ballDrawn && ball.z > c.z + CUP_R) {
          drawBall(g);
          ballDrawn = true;
        }
        drawCup(g, c, now);
      }
      if (!ballDrawn) drawBall(g);
      fx.draw(g);
      pops.draw(g);
      g.restore();
      for (const q of confetti) {
        g.save();
        g.translate(q.x, q.y);
        g.rotate(q.r);
        g.fillStyle = q.c;
        g.fillRect(-3, -1.5, 6, 3);
        g.restore();
      }
      if (aim && aim.dy < -20) {
        // the predicted arc: green when it drops into a cup
        const pv = preview(aim.dx, aim.dy);
        pv.pts.forEach((q, i) => {
          const sp = proj(q.x, q.y, q.z);
          g.globalAlpha = Math.max(0.15, 0.95 - i / pv.pts.length);
          g.fillStyle = pv.into ? '#7dffb0' : '#ffffff';
          g.beginPath();
          g.arc(sp.x, sp.y, Math.max(1.1, 3 * sp.k), 0, Math.PI * 2);
          g.fill();
        });
        g.globalAlpha = 1;
      }
      if (aim) {
        const b = proj(ball.x, ball.y, 0);
        const mx = b.x + 30;
        const my = b.y - 34;
        g.fillStyle = 'rgba(0,0,0,0.4)';
        roundRect(g, mx - 4, my - 28, 8, 56, 4);
        g.fill();
        g.fillStyle = 'rgba(125,255,176,0.35)';
        g.fillRect(mx - 4, my + 28 - 56 * (1.2 / 1.7), 8, 56 * (0.4 / 1.7));
        const f = Math.min(1, aim.p / 1.7);
        g.fillStyle = Math.abs(aim.p - 1) < 0.2 ? '#7dffb0' : aim.p < 1 ? '#ffd166' : '#ff6b6b';
        roundRect(g, mx - 3, my + 28 - 56 * f, 6, 56 * f, 3);
        g.fill();
      }
      void beat;
      // HUD: balls left
      for (let i = 0; i < 15; i++) {
        g.fillStyle = i < balls ? '#fff' : 'rgba(255,255,255,0.2)';
        g.beginPath();
        g.arc(14 + i * 9, H - 14, 3, 0, Math.PI * 2);
        g.fill();
      }
      text(g, `${live().length} cups`, W - 12, H - 14, 10, '#fff', 'right');
      if (streak >= 2) text(g, `STREAK ×${streak}`, W / 2, HORIZON + 14, 10, '#ffd43b', 'center');
      if (ball.state === 'ready' && !aim) {
        const b = proj(ball.x, ball.y, 0);
        g.globalAlpha = 0.45 + Math.sin(now * 5) * 0.25;
        text(g, '↑ SWIPE UP', b.x, b.y + 26, 10, '#fff', 'center');
        g.globalAlpha = 1;
      }
    },
  };

  function drawCup(g: CanvasRenderingContext2D, c: (typeof cups)[number], now: number) {
    if (c.sunk > 0.6) return;
    const fade = c.sunk ? 1 - c.sunk / 0.6 : 1;
    const drop = c.sunk ? c.sunk * 60 : 0;
    const wob = Math.sin(now * 40) * c.wobble * 2;
    const top = proj(c.x + wob, CUP_H - drop, c.z);
    const bot = proj(c.x, 0 - drop, c.z);
    const rt = CUP_R * top.k;
    const rb = CUP_R * 0.7 * bot.k;
    g.globalAlpha = fade;
    // body
    const cs = CUP();
    const grd = g.createLinearGradient(top.x - rt, 0, top.x + rt, 0);
    grd.addColorStop(0, cs.dark);
    grd.addColorStop(0.35, cs.mid);
    grd.addColorStop(0.55, cs.mid);
    grd.addColorStop(1, cs.deep);
    g.save();
    if (cs.glow) {
      g.shadowColor = cs.glow;
      g.shadowBlur = 10;
    }
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(top.x - rt, top.y);
    g.lineTo(bot.x - rb, bot.y);
    g.ellipse(bot.x, bot.y, rb, rb * 0.3, 0, Math.PI, 0, true);
    g.lineTo(top.x + rt, top.y);
    g.fill();
    g.restore();
    // glossy highlight strip and ribs
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.beginPath();
    g.moveTo(top.x - rt * 0.55, top.y + 2);
    g.lineTo(bot.x - rb * 0.5, bot.y - 2);
    g.lineTo(bot.x - rb * 0.32, bot.y - 2);
    g.lineTo(top.x - rt * 0.36, top.y + 2);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.15)';
    g.lineWidth = 1;
    for (const f of [0.18, 0.32]) {
      const y = top.y + (bot.y - top.y) * f;
      const rr = rt + (rb - rt) * f;
      g.beginPath();
      g.ellipse(top.x + (bot.x - top.x) * f, y, rr, rr * 0.3, 0, 0, Math.PI);
      g.stroke();
    }
    // rim + liquid
    g.fillStyle = cs.rim;
    g.beginPath();
    g.ellipse(top.x, top.y, rt, rt * 0.32, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = cs.liquid;
    g.beginPath();
    g.ellipse(top.x, top.y + rt * 0.06, rt * 0.82, rt * 0.24, 0, 0, Math.PI * 2);
    g.fill();
    // ripples when the cup wobbles
    if (c.wobble > 0.05) {
      g.strokeStyle = `rgba(255,255,255,${c.wobble * 0.6})`;
      g.beginPath();
      g.ellipse(top.x, top.y + rt * 0.06, rt * 0.82 * (1 - c.wobble * 0.5), rt * 0.24 * (1 - c.wobble * 0.5), 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  function drawBall(g: CanvasRenderingContext2D) {
    trail.forEach((p, i) => {
      const q = proj(p.x, p.y, p.z);
      g.fillStyle = `rgba(255,255,255,${(i / trail.length) * 0.25})`;
      g.beginPath();
      g.arc(q.x, q.y, BALL * q.k * 0.8, 0, Math.PI * 2);
      g.fill();
    });
    if (ball.y > -4) {
      const sh = proj(ball.x, 0, ball.z);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.beginPath();
      g.ellipse(sh.x, sh.y, BALL * sh.k, BALL * sh.k * 0.35, 0, 0, Math.PI * 2);
      g.fill();
    }
    const b = proj(ball.x, ball.y, ball.z);
    const r = BALL * b.k + 0.5;
    const grd = g.createRadialGradient(b.x - r * 0.3, b.y - r * 0.3, r * 0.1, b.x, b.y, r);
    grd.addColorStop(0, '#ffffff');
    grd.addColorStop(1, '#e3d8c4');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(b.x, b.y, r, 0, Math.PI * 2);
    g.fill();
  }

  function physics(dt: number) {
    if (ball.state !== 'flying') return;
    ball.prevY = ball.y;
    fly(ball, dt, G, 0.5);
    for (const c of cups) {
      if (c.sunk) continue;
      const dx = ball.x - c.x;
      const dz = ball.z - c.z;
      const dh = Math.hypot(dx, dz) || 0.0001;
      // in!
      if (ball.prevY >= CUP_H && ball.y < CUP_H && dh < CUP_R - BALL * 0.6) {
        c.sunk = 0.0001;
        ball.state = 'done';
        ball.hit = true;
        streak++;
        const pts = 100 + (streak - 1) * 50 + (ball.bounces ? 50 : 0);
        game.score += pts;
        const p = proj(c.x, CUP_H, c.z);
        fx.burst(p.x, p.y, [CUP().liquid, '#ffffff', CUP().mid], 26, 120, { life: 0.8, up: 70 });
        pops.add(p.x, p.y - 16, `${ball.bounces ? 'BOUNCE ' : ''}+${pts}`, ball.bounces ? '#ffd43b' : '#fff', 11);
        shake.kick(4);
        flash = 1;
        sfx('splash');
        sfx(ball.bounces ? 'power' : 'match', 0.7);
        sfx('crowd', 0.35 + Math.min(0.5, streak * 0.1));
        if (streak >= 3) rain(14 + streak * 4);
        navigator.vibrate?.(35);
        for (const o of cups) if (!o.sunk && Math.hypot(o.x - c.x, o.z - c.z) < CUP_R * 2.6) o.wobble = 1;
        return;
      }
      // rim ring
      const vn = ringContact(ball, c.x, CUP_H, c.z, CUP_R, BALL + 1.5, 0.5);
      if (vn < 0) {
        c.wobble = 1;
        if (vn < -60) sfx('rim', Math.min(0.8, -vn / 400));
      } else if (vn === 0 && ball.y < CUP_H && ball.y > 0 && dh < CUP_R + BALL && dh > CUP_R - BALL) {
        // the cup's side
        const vs = (ball.vx * dx + ball.vz * dz) / dh;
        if (vs < 0) {
          ball.vx -= (1.6 * vs * dx) / dh;
          ball.vz -= (1.6 * vs * dz) / dh;
          c.wobble = 1;
          if (vs < -60) sfx('tap', 0.6);
        }
        ball.x = c.x + (dx / dh) * (CUP_R + BALL);
        ball.z = c.z + (dz / dh) * (CUP_R + BALL);
      }
    }
    // table bounce
    const imp = Math.abs(ball.x) < TABLE_W && ball.z > 0 && ball.z < TABLE_Z ? bounceFlat(ball, 0, BALL, 0.62, 0.35) : 0;
    if (imp) {
      if (imp > 120) sfx('bounce', Math.min(0.9, imp / 700));
      ball.bounces++;
      if (ball.vy < 90) ball.state = 'done';
    }
    if (ball.y < -200 || ball.z > TABLE_Z + 300) ball.state = 'done';
  }
  return game;
};
