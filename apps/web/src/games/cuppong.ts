import { particles, popups, rng, shaker, text, type CreateGame, type Game, type Input } from './core';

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
  type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number; state: 'ready' | 'flying' | 'done'; age: number; prevY: number; bounces: number; hit: boolean };
  const newBall = (): Ball => ({ x: R.int(-30, 30), y: 44, z: 0, vx: 0, vy: 0, vz: 0, state: 'ready', age: 0, prevY: 44, bounces: 0, hit: false });
  let ball = newBall();
  const trail: { x: number; y: number; z: number }[] = [];
  const live = () => cups.filter((c) => !c.sunk);

  const assist = (err: number, near: number, keep: number) => (Math.abs(err) < near ? err * keep : Math.sign(err) * (near * keep + (Math.abs(err) - near)));
  const RACK_Z = 340 + 1.5 * CUP_R * 1.75;
  const throwBall = (dx: number, dy: number) => {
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
    ball.vz = zT / T;
    ball.vy = (CUP_H + 4 - ball.y) / T + (G * T) / 2;
    ball.vx = (xT - ball.x) / T;
    ball.state = 'flying';
    balls--;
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
    update(dt: number, input: Input) {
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
        if (!ball.hit) streak = 0;
        trail.length = 0;
        ball = newBall();
        if (!live().length) {
          game.score += balls * 60;
          pops.add(W / 2, H * 0.45, `ALL CUPS! +${balls * 60}`, '#ffd43b', 14);
          fx.burst(W / 2, H * 0.4, ['#ffd43b', '#fff', theme.accent, '#ef5a4c'], 50, 200, { shape: 'star', life: 1.2 });
        }
      }
    },
    draw(g: CanvasRenderingContext2D, now: number) {
      const o = shake.offset();
      g.save();
      g.translate(o.x, o.y);
      // room
      const wall = g.createLinearGradient(0, 0, 0, HORIZON);
      wall.addColorStop(0, theme.dark ? '#1b1f2b' : '#2c3e50');
      wall.addColorStop(1, theme.dark ? '#262b3a' : '#3d566e');
      g.fillStyle = wall;
      g.fillRect(-10, -10, W + 20, HORIZON + 10);
      // string lights
      for (let i = 0; i < 14; i++) {
        const x = (i + 0.5) * (W / 14);
        const y = 18 + Math.sin(i * 0.9) * 6;
        g.fillStyle = ['#ffd43b', '#ef5a4c', '#4c9be8', '#4cbb4f'][i % 4]!;
        g.globalAlpha = 0.6 + Math.sin(now * 3 + i) * 0.35;
        g.beginPath();
        g.arc(x, y, 3, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      g.fillStyle = theme.dark ? '#121418' : '#24313e';
      g.fillRect(-10, HORIZON, W + 20, H);
      // table
      const c1 = proj(-TABLE_W, 0, 0);
      const c2 = proj(TABLE_W, 0, 0);
      const c3 = proj(TABLE_W, 0, TABLE_Z);
      const c4 = proj(-TABLE_W, 0, TABLE_Z);
      g.fillStyle = theme.dark ? '#183a2c' : '#1f6b4d';
      g.beginPath();
      g.moveTo(c1.x, c1.y);
      g.lineTo(c2.x, c2.y);
      g.lineTo(c3.x, c3.y);
      g.lineTo(c4.x, c4.y);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 2;
      g.stroke();
      const m1 = proj(0, 0, 0);
      const m2 = proj(0, 0, TABLE_Z);
      g.globalAlpha = 0.5;
      g.beginPath();
      g.moveTo(m1.x, m1.y);
      g.lineTo(m2.x, m2.y);
      g.stroke();
      g.globalAlpha = 1;
      // table front edge thickness
      g.fillStyle = theme.dark ? '#0e241b' : '#154a35';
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
      // HUD: balls left
      for (let i = 0; i < 15; i++) {
        g.fillStyle = i < balls ? '#fff' : 'rgba(255,255,255,0.2)';
        g.beginPath();
        g.arc(14 + i * 9, H - 14, 3, 0, Math.PI * 2);
        g.fill();
      }
      text(g, `${live().length} cups`, W - 12, H - 14, 10, '#fff', 'right');
      if (streak >= 2) text(g, `STREAK ×${streak}`, W / 2, HORIZON + 14, 10, '#ffd43b', 'center');
      if (ball.state === 'ready') {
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
    const grd = g.createLinearGradient(top.x - rt, 0, top.x + rt, 0);
    grd.addColorStop(0, '#a3161a');
    grd.addColorStop(0.35, '#e5383b');
    grd.addColorStop(1, '#8d0f13');
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(top.x - rt, top.y);
    g.lineTo(bot.x - rb, bot.y);
    g.ellipse(bot.x, bot.y, rb, rb * 0.3, 0, Math.PI, 0, true);
    g.lineTo(top.x + rt, top.y);
    g.fill();
    // rim + liquid
    g.fillStyle = '#f1f1f1';
    g.beginPath();
    g.ellipse(top.x, top.y, rt, rt * 0.32, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#3a86c8';
    g.beginPath();
    g.ellipse(top.x, top.y + rt * 0.06, rt * 0.82, rt * 0.24, 0, 0, Math.PI * 2);
    g.fill();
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
    ball.vy -= G * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;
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
        fx.burst(p.x, p.y, ['#7cc4ff', '#3a86c8', '#fff'], 22, 110, { life: 0.7, up: 60 });
        pops.add(p.x, p.y - 16, `${ball.bounces ? 'BOUNCE ' : ''}+${pts}`, ball.bounces ? '#ffd43b' : '#fff', 11);
        shake.kick(4);
        navigator.vibrate?.(35);
        for (const o of cups) if (!o.sunk && Math.hypot(o.x - c.x, o.z - c.z) < CUP_R * 2.6) o.wobble = 1;
        return;
      }
      // rim ring
      const px = c.x + (dx / dh) * CUP_R;
      const pz = c.z + (dz / dh) * CUP_R;
      const nx = ball.x - px;
      const ny = ball.y - CUP_H;
      const nz = ball.z - pz;
      const d = Math.hypot(nx, ny, nz);
      if (d < BALL + 1.5) {
        const ux = nx / d, uy = ny / d, uz = nz / d;
        const vn = ball.vx * ux + ball.vy * uy + ball.vz * uz;
        if (vn < 0) {
          ball.vx -= 1.5 * vn * ux;
          ball.vy -= 1.5 * vn * uy;
          ball.vz -= 1.5 * vn * uz;
          c.wobble = 1;
        }
        ball.x = px + ux * (BALL + 1.5);
        ball.y = CUP_H + uy * (BALL + 1.5);
        ball.z = pz + uz * (BALL + 1.5);
      } else if (ball.y < CUP_H && ball.y > 0 && dh < CUP_R + BALL && dh > CUP_R - BALL) {
        // the cup's side
        const vn = (ball.vx * dx + ball.vz * dz) / dh;
        if (vn < 0) {
          ball.vx -= (1.6 * vn * dx) / dh;
          ball.vz -= (1.6 * vn * dz) / dh;
          c.wobble = 1;
        }
        ball.x = c.x + (dx / dh) * (CUP_R + BALL);
        ball.z = c.z + (dz / dh) * (CUP_R + BALL);
      }
    }
    // table bounce
    if (ball.y < BALL && Math.abs(ball.x) < TABLE_W && ball.z > 0 && ball.z < TABLE_Z) {
      ball.y = BALL;
      ball.vy = Math.abs(ball.vy) * 0.62;
      ball.vx *= 0.9;
      ball.vz *= 0.9;
      ball.bounces++;
      if (ball.vy < 90) ball.state = 'done';
    }
    if (ball.y < -200 || ball.z > TABLE_Z + 300) ball.state = 'done';
  }
  return game;
};
