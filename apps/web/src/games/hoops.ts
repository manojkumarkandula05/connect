import { particles, popups, rng, shaker, text, type CreateGame, type Game, type Input } from './core';

/**
 * Hoop Shot: swipe up to shoot. A small 3D world (x across, y up, z into the screen) drawn in perspective.
 * 60 seconds; baskets score 2, swishes 3, and three in a row set the ball on fire (double points).
 */
export const create: CreateGame = (seed, theme, size) => {
  const W = size?.width ?? 320;
  const H = size?.height ?? 540;
  const R = rng(seed);
  const F = 420;
  const HORIZON = H * 0.3;
  const FLOOR_Y = H - 92;
  const CAM_H = FLOOR_Y - HORIZON;
  const ZH = 520;
  const YH = CAM_H + 96;
  const RIM = 34;
  const BALL = 17;
  const G = 1150;
  const BOARD_Z = ZH + RIM + 8;
  const fx = particles();
  const pops = popups();
  const shake = shaker();

  const s = (z: number) => F / (F + z);
  const proj = (x: number, y: number, z: number) => {
    const k = s(z);
    return { x: W / 2 + x * k, y: HORIZON + (CAM_H - y) * k, k };
  };

  let time = 60;
  let t = 0;
  let hoopX = 0;
  let streak = 0;
  let netShake = 0;
  let flash = 0;
  type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; state: 'ready' | 'flying' | 'done'; rim: boolean; scored: boolean; age: number; prevY: number };
  const newBall = (): Ball => ({ x: R.int(-50, 50), y: BALL + 6, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, state: 'ready', rim: false, scored: false, age: 0, prevY: 0 });
  let ball = newBall();
  const crowd = Array.from({ length: 90 }, () => ({ x: R.next(), y: R.next(), c: R.pick(['#ef5a4c', '#4c9be8', '#f2b33d', '#9a7cf0', '#4cbb4f', '#eee']) }));
  const onFire = () => streak >= 3;

  /** Swipe to shot, with a forgiving assist: near-misses in power or direction are pulled toward the basket. */
  const assist = (err: number, near: number, keep: number) => (Math.abs(err) < near ? err * keep : Math.sign(err) * (near * keep + (Math.abs(err) - near)));
  const shoot = (dx: number, dy: number) => {
    const len = Math.hypot(dx, dy);
    const raw = Math.max(0.55, Math.min(1.7, len / (H * 0.34)));
    const p = 1 + assist(raw - 1, 0.28, 0.12);
    const T = 1.32;
    const bs = proj(ball.x, ball.y, 0);
    const hs = proj(hoopX, YH, ZH);
    const a0 = Math.atan2(hs.x - bs.x, bs.y - hs.y);
    const a = Math.atan2(dx, -dy);
    const xT = hoopX + assist((a - a0) * 320, 46, 0.3);
    ball.vz = (ZH * p) / T;
    ball.vy = (YH - ball.y) / T + (G * T) / 2 + (p - 1) * 160;
    ball.vx = (xT - ball.x) / T;
    ball.spin = -8 - p * 4;
    ball.state = 'flying';
  };
  /** Where a swipe should start for the ball, in screen pixels (tests use it too). */
  const ballScreen = () => proj(ball.x, ball.y, 0);
  const hoopScreen = () => proj(hoopX, YH, ZH);

  const game: Game & { aimHelp: unknown } = {
    width: W,
    height: H,
    score: 0,
    over: false,
    bg: theme.dark ? '#16110c' : '#f1e3cf',
    aimHelp: { ball: ballScreen, target: hoopScreen },
    update(dt: number, input: Input) {
      t += dt;
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      netShake = Math.max(0, netShake - dt * 2.5);
      flash = Math.max(0, flash - dt * 2);
      time = Math.max(0, time - dt);
      if (game.score >= 20) hoopX = Math.sin(t * 0.9) * Math.min(90, (game.score - 20) * 3);
      if (ball.state === 'ready') {
        if (time <= 0) return void (game.over = true);
        const p = input.pointer;
        if (p.released && p.startY !== undefined) {
          const dx = p.x - p.startX!;
          const dy = p.y - p.startY!;
          if (dy < -24) shoot(dx, dy);
        }
        return;
      }
      ball.age += dt;
      const steps = 4;
      for (let i = 0; i < steps; i++) physics(dt / steps);
      if (onFire() && ball.state === 'flying') {
        const b = proj(ball.x, ball.y, ball.z);
        fx.burst(b.x, b.y, ['#ff6b00', '#ffd43b', '#ff2d00'], 2, 40, { g: -60, life: 0.35, size: 3 * b.k + 1 });
      }
      if (ball.state === 'done' || ball.age > 3.2) {
        if (!ball.scored) {
          if (streak >= 3) pops.add(W / 2, H * 0.5, 'FIRE OUT', '#ff8a3c', 12);
          streak = 0;
        }
        ball = newBall();
      }
    },
    draw(g: CanvasRenderingContext2D, now: number) {
      const o = shake.offset();
      g.save();
      g.translate(o.x, o.y);
      // back wall + crowd
      g.fillStyle = theme.dark ? '#1f1a24' : '#2f3e5c';
      g.fillRect(-10, -10, W + 20, HORIZON + 12);
      for (const c of crowd) {
        g.fillStyle = c.c;
        g.globalAlpha = 0.55;
        const bob = Math.sin(now * 3 + c.x * 20) * (flash ? 3 : 1);
        g.beginPath();
        g.arc(c.x * W, 16 + c.y * (HORIZON - 40) + bob, 3.4, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      g.fillStyle = theme.dark ? '#0d0b10' : '#1d2738';
      g.fillRect(-10, HORIZON - 8, W + 20, 10);
      // court floor (wood, perspective lines)
      const floor = g.createLinearGradient(0, HORIZON, 0, H);
      floor.addColorStop(0, theme.dark ? '#5a3c22' : '#c8925a');
      floor.addColorStop(1, theme.dark ? '#7a5230' : '#e7b67d');
      g.fillStyle = floor;
      g.fillRect(-10, HORIZON, W + 20, H - HORIZON + 10);
      g.strokeStyle = 'rgba(0,0,0,0.07)';
      g.lineWidth = 1;
      for (let x = -600; x <= 600; x += 40) {
        const a = proj(x, 0, 0);
        const b = proj(x, 0, 2000);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
      }
      // key / paint area
      g.fillStyle = `${theme.accent.replace('rgb', 'rgba').replace(')', ', 0.25)')}`;
      const k1 = proj(-90, 0, ZH - 220);
      const k2 = proj(90, 0, ZH - 220);
      const k3 = proj(90, 0, ZH + 60);
      const k4 = proj(-90, 0, ZH + 60);
      g.beginPath();
      g.moveTo(k1.x, k1.y);
      g.lineTo(k2.x, k2.y);
      g.lineTo(k3.x, k3.y);
      g.lineTo(k4.x, k4.y);
      g.fill();
      // backboard + pole
      const bb1 = proj(hoopX - 78, YH + 100, BOARD_Z);
      const bb2 = proj(hoopX + 78, YH - 22, BOARD_Z);
      const pole = proj(hoopX, 0, BOARD_Z + 40);
      g.fillStyle = '#6b7280';
      g.fillRect(pole.x - 4, bb2.y, 8, pole.y - bb2.y);
      g.fillStyle = 'rgba(255,255,255,0.92)';
      g.fillRect(bb1.x, bb1.y, bb2.x - bb1.x, bb2.y - bb1.y);
      g.strokeStyle = '#ef5a4c';
      g.lineWidth = 2;
      g.strokeRect(bb1.x + 1, bb1.y + 1, bb2.x - bb1.x - 2, bb2.y - bb1.y - 2);
      const sq1 = proj(hoopX - 26, YH + 44, BOARD_Z);
      const sq2 = proj(hoopX + 26, YH + 6, BOARD_Z);
      g.strokeRect(sq1.x, sq1.y, sq2.x - sq1.x, sq2.y - sq1.y);
      if (flash) {
        g.fillStyle = `rgba(255,214,102,${flash * 0.5})`;
        g.fillRect(bb1.x, bb1.y, bb2.x - bb1.x, bb2.y - bb1.y);
      }
      // rim (back half), net, ball, rim (front half)
      const rc = proj(hoopX, YH, ZH);
      const rx = RIM * rc.k;
      const ry = rx * 0.3;
      const behind = ball.z > ZH;
      const drawBall = () => drawTheBall(g, now);
      if (behind) drawBall();
      g.strokeStyle = '#e24a1b';
      g.lineWidth = 3 * rc.k + 1;
      g.beginPath();
      g.ellipse(rc.x, rc.y, rx, ry, 0, Math.PI, Math.PI * 2);
      g.stroke();
      // net
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 1;
      const sway = Math.sin(now * 20) * netShake * 6;
      for (let i = 0; i <= 10; i++) {
        const a = (i / 10) * Math.PI;
        const x1 = rc.x + Math.cos(a) * rx;
        const y1 = rc.y + Math.sin(a) * ry;
        const x2 = rc.x + Math.cos(a) * rx * 0.55 + sway;
        const y2 = rc.y + 44 * rc.k + netShake * 10;
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
        g.stroke();
        g.beginPath();
        g.moveTo(rc.x - Math.cos(a) * rx, y1);
        g.lineTo(rc.x - Math.cos(a) * rx * 0.55 + sway, y2);
        g.stroke();
      }
      if (!behind) drawBall();
      g.strokeStyle = '#ff5a1f';
      g.lineWidth = 3.2 * rc.k + 1;
      g.beginPath();
      g.ellipse(rc.x, rc.y, rx, ry, 0, 0, Math.PI);
      g.stroke();
      fx.draw(g);
      pops.draw(g);
      g.restore();
      // HUD
      text(g, `${Math.ceil(time)}`, W - 18, 22, 16, time < 10 ? '#ff6b6b' : '#fff', 'right');
      text(g, `${game.score}`, 18, 22, 16, '#fff', 'left');
      if (onFire()) text(g, `ON FIRE ×2`, W / 2, 22, 11, '#ffb703', 'center');
      if (ball.state === 'ready') {
        const b = proj(ball.x, ball.y, 0);
        g.globalAlpha = 0.45 + Math.sin(now * 5) * 0.25;
        text(g, '↑ SWIPE UP', b.x, b.y + 40, 10, theme.dark ? '#fff' : '#3b2a1a', 'center');
        g.globalAlpha = 1;
      }
    },
  };

  function drawTheBall(g: CanvasRenderingContext2D, now: number) {
    const sh = proj(ball.x, 0, ball.z);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.beginPath();
    g.ellipse(sh.x, sh.y, BALL * sh.k * 1.1, BALL * sh.k * 0.35, 0, 0, Math.PI * 2);
    g.fill();
    const b = proj(ball.x, ball.y, ball.z);
    const r = BALL * b.k;
    const grd = g.createRadialGradient(b.x - r * 0.35, b.y - r * 0.4, r * 0.1, b.x, b.y, r);
    grd.addColorStop(0, onFire() ? '#ffd166' : '#ffa45c');
    grd.addColorStop(1, onFire() ? '#e63900' : '#d4570f');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(b.x, b.y, r, 0, Math.PI * 2);
    g.fill();
    g.save();
    g.translate(b.x, b.y);
    g.rotate(ball.spin * ball.age + (ball.state === 'ready' ? Math.sin(now * 2) * 0.2 : 0));
    g.strokeStyle = 'rgba(60,20,0,0.75)';
    g.lineWidth = Math.max(0.8, r * 0.09);
    g.beginPath();
    g.moveTo(-r, 0);
    g.lineTo(r, 0);
    g.moveTo(0, -r);
    g.lineTo(0, r);
    g.stroke();
    g.beginPath();
    g.arc(-r * 1.2, 0, r * 0.95, -0.9, 0.9);
    g.arc(r * 1.2, 0, r * 0.95, Math.PI - 0.9, Math.PI + 0.9);
    g.stroke();
    g.restore();
  }

  function physics(dt: number) {
    if (ball.state !== 'flying') return;
    ball.prevY = ball.y;
    ball.vy -= G * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;
    // rim: closest point on the ring
    const dx = ball.x - hoopX;
    const dz = ball.z - ZH;
    const dh = Math.hypot(dx, dz) || 0.0001;
    const px = hoopX + (dx / dh) * RIM;
    const pz = ZH + (dz / dh) * RIM;
    const nx = ball.x - px;
    const ny = ball.y - YH;
    const nz = ball.z - pz;
    const d = Math.hypot(nx, ny, nz);
    if (d < BALL + 2) {
      const ux = nx / d, uy = ny / d, uz = nz / d;
      const vn = ball.vx * ux + ball.vy * uy + ball.vz * uz;
      if (vn < 0) {
        ball.vx -= 1.55 * vn * ux;
        ball.vy -= 1.55 * vn * uy;
        ball.vz -= 1.55 * vn * uz;
        if (!ball.rim) shake.kick(2);
        ball.rim = true;
      }
      ball.x = px + ux * (BALL + 2);
      ball.y = YH + uy * (BALL + 2);
      ball.z = pz + uz * (BALL + 2);
    }
    // backboard
    if (ball.vz > 0 && ball.z + BALL > BOARD_Z && ball.z < BOARD_Z + 12 && Math.abs(ball.x - hoopX) < 80 && ball.y > YH - 26 && ball.y < YH + 104) {
      ball.z = BOARD_Z - BALL;
      ball.vz = -ball.vz * 0.55;
      ball.rim = true;
      shake.kick(3);
    }
    // through the hoop?
    if (!ball.scored && ball.prevY >= YH && ball.y < YH && Math.hypot(ball.x - hoopX, ball.z - ZH) < RIM - 3) {
      ball.scored = true;
      streak++;
      const swish = !ball.rim;
      const pts = (swish ? 3 : 2) * (streak > 3 ? 2 : 1);
      game.score += pts;
      netShake = 1;
      flash = 1;
      shake.kick(swish ? 5 : 3);
      navigator.vibrate?.(swish ? 40 : 20);
      const rc = proj(hoopX, YH, ZH);
      fx.burst(rc.x, rc.y, swish ? ['#ffd43b', '#fff', theme.accent] : ['#fff', theme.accent], swish ? 26 : 14, 140, { shape: swish ? 'star' : 'dot', life: 0.8 });
      pops.add(rc.x, rc.y - 20, `${swish ? 'SWISH ' : ''}+${pts}`, swish ? '#ffd43b' : '#fff', swish ? 12 : 10);
      if (streak === 3) pops.add(W / 2, H * 0.45, 'ON FIRE!', '#ff8a3c', 16);
      ball.vx *= 0.3;
      ball.vz *= 0.3;
    }
    // floor
    if (ball.y < BALL) {
      ball.y = BALL;
      ball.vy = Math.abs(ball.vy) * 0.55;
      ball.vx *= 0.8;
      ball.vz *= 0.8;
      if (ball.vy < 120) ball.state = 'done';
    }
    if (ball.z > BOARD_Z + 200 || ball.z < -200 || Math.abs(ball.x) > 900) ball.state = 'done';
  }
  return game;
};
