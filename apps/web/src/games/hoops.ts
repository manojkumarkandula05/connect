import { bounceFlat, fly, ringContact, wallZ } from './physics';
import { particles, popups, rng, roundRect, shaker, text, type CreateGame, type Game, type Input } from './core';
import { sfx } from './audio';
import { skin } from './skins';

/** Courts: wall, floor, lines, rim and light. */
const COURTS: Record<string, { wall: [string, string]; floor: [string, string]; line: string; paint: string; rim: string; board: string; lights: string; kind: 'arena' | 'street' | 'night' | 'beach' }> = {
  arena: { wall: ['#1d2a44', '#0f1626'], floor: ['#b67a43', '#e2ad72'], line: 'rgba(255,255,255,0.55)', paint: 'rgba(29,78,216,0.35)', rim: '#ff5a1f', board: 'rgba(255,255,255,0.92)', lights: '#fff6d8', kind: 'arena' },
  street: { wall: ['#3b3f46', '#24272c'], floor: ['#4b5058', '#6a7079'], line: 'rgba(255,214,102,0.8)', paint: 'rgba(245,165,36,0.18)', rim: '#ff8a1f', board: 'rgba(235,240,245,0.85)', lights: '#ffd27a', kind: 'street' },
  night: { wall: ['#0b0820', '#05030f'], floor: ['#140f2e', '#1f1645'], line: 'rgba(255,43,214,0.85)', paint: 'rgba(25,227,255,0.16)', rim: '#ff2bd6', board: 'rgba(25,227,255,0.18)', lights: '#19e3ff', kind: 'night' },
  beach: { wall: ['#5cc3ef', '#bfeaff'], floor: ['#e8c88e', '#f6deb0'], line: 'rgba(255,255,255,0.7)', paint: 'rgba(61,184,232,0.2)', rim: '#ff5a1f', board: 'rgba(255,255,255,0.9)', lights: '#ffffff', kind: 'beach' },
};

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
  let slow = 1;
  let zoom = 1;
  let lastTick = 61;
  let aim: { x: number; y: number; p: number } | null = null;
  const trail: { x: number; y: number; z: number }[] = [];
  const bulbs: { x: number; y: number; t: number }[] = [];
  const C = () => COURTS[skin('hoops', 'court')] ?? COURTS.arena!;
  type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; rot: number; state: 'ready' | 'flying' | 'done'; rim: boolean; scored: boolean; age: number; prevY: number };
  const newBall = (): Ball => ({ x: R.int(-50, 50), y: BALL + 6, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, rot: 0, state: 'ready', rim: false, scored: false, age: 0, prevY: 0 });
  let ball = newBall();
  const crowd = Array.from({ length: 90 }, () => ({ x: R.next(), y: R.next(), c: R.pick(['#ef5a4c', '#4c9be8', '#f2b33d', '#9a7cf0', '#4cbb4f', '#eee']) }));
  const onFire = () => streak >= 3;

  /** Swipe to shot, with a forgiving assist: near-misses in power or direction are pulled toward the basket. */
  const assist = (err: number, near: number, keep: number) => (Math.abs(err) < near ? err * keep : Math.sign(err) * (near * keep + (Math.abs(err) - near)));
  /** The ball's launch for a swipe, without throwing it (the aim preview uses it too). */
  const launch = (dx: number, dy: number) => {
    const len = Math.hypot(dx, dy);
    const raw = Math.max(0.55, Math.min(1.7, len / (H * 0.34)));
    const p = 1 + assist(raw - 1, 0.28, 0.12);
    const T = 1.32;
    const bs = proj(ball.x, ball.y, 0);
    const hs = proj(hoopX, YH, ZH);
    const a0 = Math.atan2(hs.x - bs.x, bs.y - hs.y);
    const a = Math.atan2(dx, -dy);
    const xT = hoopX + assist((a - a0) * 320, 46, 0.3);
    const vz = (ZH * p) / T;
    const spin = -8 - p * 4;
    // backspin lifts the ball a little in flight (see physics.fly); aim for the gravity that is left
    const lift = -spin * 0.6 * Math.abs(vz) * 0.01;
    return { vx: (xT - ball.x) / T, vy: (YH - ball.y) / T + ((G - lift) * T) / 2 + (p - 1) * 160, vz, spin };
  };
  /** Where a swipe would send the ball: the same flight, rim and backboard as the real throw. */
  const preview = (dx: number, dy: number) => {
    const v = launch(dx, dy);
    const b = { ...ball, ...v };
    const pts: { x: number; y: number; z: number; hit: boolean }[] = [];
    let hit = false;
    for (let i = 0; i < 200; i++) {
      for (let k = 0; k < 4; k++) {
        fly(b, 1 / 240, G, 0.6);
        if (ringContact(b, hoopX, YH, ZH, RIM, BALL + 2, 0.55) < 0) hit = true;
        if (b.z < BOARD_Z + 12 && Math.abs(b.x - hoopX) < 80 && b.y > YH - 26 && b.y < YH + 104 && wallZ(b, BOARD_Z, BALL, 0.55)) hit = true;
      }
      if (i % 3 === 0) pts.push({ x: b.x, y: b.y, z: b.z, hit });
      if (b.y < BALL || (hit && pts.length > 2 && pts.filter((q) => q.hit).length > 5)) break;
    }
    return pts;
  };
  const shoot = (dx: number, dy: number) => {
    Object.assign(ball, launch(dx, dy));
    ball.state = 'flying';
    trail.length = 0;
    sfx('whoosh', 0.7);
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
    update(rawDt: number, input: Input) {
      // Cinematic slow motion: as the ball drops toward the rim, time stretches for a moment.
      const near = ball.state === 'flying' && ball.vy < 0 && Math.hypot(ball.x - hoopX, ball.z - ZH) < RIM * 2.4 && ball.y > YH - 10 && ball.y < YH + 90;
      slow += ((near ? 0.38 : 1) - slow) * Math.min(1, rawDt * 10);
      const dt = rawDt * slow;
      zoom += ((ball.state === 'flying' ? 1.1 : 1) - zoom) * Math.min(1, rawDt * 2.2);
      if (Math.ceil(time) !== lastTick) {
        lastTick = Math.ceil(time);
        if (lastTick <= 5 && lastTick > 0) sfx('tick', 0.7);
        if (lastTick === 0) sfx('boom', 0.8);
      }
      const pp = input.pointer;
      aim = ball.state === 'ready' && pp.down && pp.startY !== undefined ? { x: pp.x - pp.startX!, y: pp.y - pp.startY!, p: Math.min(1.7, Math.hypot(pp.x - pp.startX!, pp.y - pp.startY!) / (H * 0.34)) } : null;
      for (let i = bulbs.length - 1; i >= 0; i--) if ((bulbs[i]!.t -= rawDt) <= 0) bulbs.splice(i, 1);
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
      if (ball.state === 'flying') {
        trail.push({ x: ball.x, y: ball.y, z: ball.z });
        if (trail.length > 14) trail.shift();
      }
      if (onFire() && ball.state === 'flying') {
        const b = proj(ball.x, ball.y, ball.z);
        fx.burst(b.x, b.y, ['#ff6b00', '#ffd43b', '#ff2d00'], 2, 40, { g: -60, life: 0.35, size: 3 * b.k + 1 });
      }
      if (ball.state === 'done' || ball.age > 3.2) {
        if (!ball.scored) {
          if (streak >= 3) pops.add(W / 2, H * 0.5, 'FIRE OUT', '#ff8a3c', 12);
          sfx('lose', 0.25);
          streak = 0;
        }
        ball = newBall();
        trail.length = 0;
      }
    },
    draw(g: CanvasRenderingContext2D, now: number) {
      const c = C();
      const o = shake.offset();
      g.save();
      // camera: a gentle push-in toward the hoop while the ball is in the air
      const hc = proj(hoopX, YH, ZH);
      g.translate(hc.x + o.x, hc.y + o.y);
      g.scale(zoom, zoom);
      g.translate(-hc.x, -hc.y);
      // back wall
      const wall = g.createLinearGradient(0, 0, 0, HORIZON);
      wall.addColorStop(0, c.wall[1]);
      wall.addColorStop(1, c.wall[0]);
      g.fillStyle = wall;
      g.fillRect(-40, -40, W + 80, HORIZON + 42);
      if (c.kind === 'arena' || c.kind === 'night') {
        // tiered crowd that jumps on a basket, with camera flashes
        for (const cr of crowd) {
          g.fillStyle = c.kind === 'night' ? ['#ff2bd6', '#19e3ff', '#8a5cff'][Math.floor(cr.x * 3)]! : cr.c;
          g.globalAlpha = c.kind === 'night' ? 0.35 : 0.6;
          const bob = Math.abs(Math.sin(now * (flash ? 12 : 3) + cr.x * 20)) * (flash ? 4 : 1);
          g.beginPath();
          g.arc(cr.x * W, 16 + cr.y * (HORIZON - 40) - bob, 3.4, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
        for (const b of bulbs) {
          g.fillStyle = `rgba(255,255,255,${Math.min(1, b.t * 6)})`;
          g.beginPath();
          g.arc(b.x, b.y, 2.5, 0, Math.PI * 2);
          g.fill();
        }
        // jumbotron
        g.fillStyle = '#05070c';
        roundRect(g, W / 2 - 46, 6, 92, 28, 4);
        g.fill();
        g.strokeStyle = c.kind === 'night' ? '#ff2bd6' : '#334155';
        g.lineWidth = 1;
        g.stroke();
        text(g, `${game.score}`, W / 2 - 18, 20, 11, c.kind === 'night' ? '#19e3ff' : '#ffd166', 'center');
        text(g, `${Math.ceil(time)}`, W / 2 + 20, 20, 11, time < 10 ? '#ff6b6b' : '#7dffb0', 'center');
        // sweeping spotlights
        for (const side of [-1, 1]) {
          const a = Math.sin(now * 0.7 + side) * 0.35;
          g.save();
          g.translate(W / 2 + side * W * 0.45, -10);
          g.rotate(a - side * 0.35);
          const beam = g.createLinearGradient(0, 0, 0, H);
          beam.addColorStop(0, c.kind === 'night' ? 'rgba(25,227,255,0.22)' : 'rgba(255,246,216,0.2)');
          beam.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = beam;
          g.beginPath();
          g.moveTo(-4, 0);
          g.lineTo(4, 0);
          g.lineTo(60, H);
          g.lineTo(-60, H);
          g.fill();
          g.restore();
        }
      } else if (c.kind === 'street') {
        // brick wall with a mural and a chain-link fence
        g.fillStyle = 'rgba(0,0,0,0.18)';
        for (let y = 4; y < HORIZON; y += 9) for (let x = (y / 9) % 2 ? -8 : 0; x < W; x += 18) g.fillRect(x, y, 16, 1);
        g.globalAlpha = 0.55;
        const mural = ['#f5a524', '#ff5a6e', '#19e3ff'];
        for (let k = 0; k < 3; k++) {
          g.fillStyle = mural[k]!;
          g.beginPath();
          g.arc(40 + k * 110, HORIZON - 34, 26 - k * 3, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
        g.strokeStyle = 'rgba(200,210,220,0.35)';
        for (let x = -HORIZON; x < W; x += 10) {
          g.beginPath();
          g.moveTo(x, HORIZON);
          g.lineTo(x + HORIZON * 0.6, HORIZON * 0.4);
          g.moveTo(x + HORIZON * 0.6, HORIZON);
          g.lineTo(x, HORIZON * 0.4);
          g.stroke();
        }
        // street lamp glow
        const lamp = g.createRadialGradient(W - 30, 20, 2, W - 30, 20, 90);
        lamp.addColorStop(0, 'rgba(255,210,122,0.55)');
        lamp.addColorStop(1, 'rgba(255,210,122,0)');
        g.fillStyle = lamp;
        g.fillRect(W - 130, -60, 200, 200);
      } else {
        // beach: sea, sun, palms
        g.fillStyle = '#ffe08a';
        g.beginPath();
        g.arc(W * 0.78, HORIZON * 0.35, 18, 0, Math.PI * 2);
        g.fill();
        const sea = g.createLinearGradient(0, HORIZON * 0.6, 0, HORIZON);
        sea.addColorStop(0, '#1e8fc9');
        sea.addColorStop(1, '#3db8e8');
        g.fillStyle = sea;
        g.fillRect(-40, HORIZON * 0.62, W + 80, HORIZON * 0.4);
        g.strokeStyle = 'rgba(255,255,255,0.5)';
        for (let k = 0; k < 6; k++) {
          const y = HORIZON * 0.68 + k * 6;
          g.beginPath();
          g.moveTo(((now * 18 + k * 40) % (W + 60)) - 60, y);
          g.lineTo(((now * 18 + k * 40) % (W + 60)) - 30, y);
          g.stroke();
        }
        for (const px of [18, W - 24]) {
          g.strokeStyle = '#5a3d22';
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(px, HORIZON + 4);
          g.quadraticCurveTo(px + 8, HORIZON * 0.5, px + 2, HORIZON * 0.2);
          g.stroke();
          g.fillStyle = '#2f8f4e';
          for (let k = 0; k < 5; k++) {
            g.beginPath();
            g.ellipse(px + 2 + Math.cos(k * 1.3) * 12, HORIZON * 0.2 + Math.sin(k * 1.3) * 5, 14, 4, k * 1.3 + Math.sin(now + k) * 0.1, 0, Math.PI * 2);
            g.fill();
          }
        }
      }
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(-40, HORIZON - 4, W + 80, 6);
      // floor with reflections
      const floor = g.createLinearGradient(0, HORIZON, 0, H);
      floor.addColorStop(0, c.floor[0]);
      floor.addColorStop(1, c.floor[1]);
      g.fillStyle = floor;
      g.fillRect(-40, HORIZON, W + 80, H - HORIZON + 40);
      if (c.kind === 'arena') {
        g.strokeStyle = 'rgba(0,0,0,0.08)';
        g.lineWidth = 1;
        for (let x = -600; x <= 600; x += 30) {
          const a = proj(x, 0, 0);
          const b = proj(x, 0, 2000);
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.stroke();
        }
      }
      // court lines + paint
      g.fillStyle = c.paint;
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
      g.save();
      if (c.kind === 'night') {
        g.shadowColor = c.line;
        g.shadowBlur = 8;
      }
      g.strokeStyle = c.line;
      g.lineWidth = 1.5;
      g.stroke();
      // three-point arc
      g.beginPath();
      for (let a = 0; a <= Math.PI; a += Math.PI / 30) {
        const pnt = proj(hoopX * 0 + Math.cos(a) * 230, 0, ZH - Math.sin(a) * 230 + 20);
        if (a === 0) g.moveTo(pnt.x, pnt.y);
        else g.lineTo(pnt.x, pnt.y);
      }
      g.stroke();
      g.restore();
      // glossy floor reflection of the lights
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.beginPath();
      g.ellipse(W / 2, HORIZON + 40, W * 0.5, 16, 0, 0, Math.PI * 2);
      g.fill();
      // backboard + pole
      const bb1 = proj(hoopX - 78, YH + 100, BOARD_Z);
      const bb2 = proj(hoopX + 78, YH - 22, BOARD_Z);
      const pole = proj(hoopX, 0, BOARD_Z + 40);
      g.fillStyle = '#6b7280';
      g.fillRect(pole.x - 4, bb2.y, 8, pole.y - bb2.y);
      g.fillStyle = c.board;
      g.fillRect(bb1.x, bb1.y, bb2.x - bb1.x, bb2.y - bb1.y);
      g.strokeStyle = c.kind === 'night' ? '#19e3ff' : '#ef5a4c';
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
      g.strokeStyle = c.rim;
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
      g.save();
      if (c.kind === 'night') {
        g.shadowColor = c.rim;
        g.shadowBlur = 10;
      }
      g.strokeStyle = c.rim;
      g.lineWidth = 3.2 * rc.k + 1;
      g.beginPath();
      g.ellipse(rc.x, rc.y, rx, ry, 0, 0, Math.PI);
      g.stroke();
      g.restore();
      fx.draw(g);
      pops.draw(g);
      g.restore();
      // HUD
      text(g, `${Math.ceil(time)}`, W - 18, 22, 16, time < 10 ? '#ff6b6b' : '#fff', 'right');
      text(g, `${game.score}`, 18, 22, 16, '#fff', 'left');
      if (onFire()) text(g, `ON FIRE ×2`, W / 2, 22, 11, '#ffb703', 'center');
      if (ball.state === 'ready' && !aim) {
        const b = proj(ball.x, ball.y, 0);
        g.globalAlpha = 0.45 + Math.sin(now * 5) * 0.25;
        text(g, '↑ SWIPE UP', b.x, b.y + 40, 10, '#fff', 'center');
        g.globalAlpha = 1;
      }
      if (aim && aim.y < -24) {
        // the predicted arc: dotted, fading out, brighter where it would touch the rim or board
        const pts = preview(aim.x, aim.y);
        pts.forEach((q, i) => {
          const sp = proj(q.x, q.y, q.z);
          g.globalAlpha = Math.max(0.12, 0.9 - i / pts.length);
          g.fillStyle = q.hit ? '#ffd166' : '#ffffff';
          g.beginPath();
          g.arc(sp.x, sp.y, Math.max(1.2, 3.2 * sp.k), 0, Math.PI * 2);
          g.fill();
        });
        g.globalAlpha = 1;
      }
      if (aim && aim.y < -10) {
        // power meter beside the ball while you swipe: the sweet spot is the green band
        const b = proj(ball.x, ball.y, 0);
        const mx = b.x + 34;
        const my = b.y - 40;
        g.fillStyle = 'rgba(0,0,0,0.4)';
        roundRect(g, mx - 4, my - 30, 8, 60, 4);
        g.fill();
        g.fillStyle = 'rgba(125,255,176,0.35)';
        g.fillRect(mx - 4, my + 30 - 60 * (1.12 / 1.7), 8, 60 * (0.24 / 1.7));
        const f = Math.min(1, aim.p / 1.7);
        g.fillStyle = Math.abs(aim.p - 1) < 0.14 ? '#7dffb0' : aim.p < 1 ? '#ffd166' : '#ff6b6b';
        roundRect(g, mx - 3, my + 30 - 60 * f, 6, 60 * f, 3);
        g.fill();
      }
    },
  };

  function drawTheBall(g: CanvasRenderingContext2D, now: number) {
    const look = skin('hoops', 'ball');
    const sh = proj(ball.x, 0, ball.z);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.beginPath();
    g.ellipse(sh.x, sh.y, BALL * sh.k * 1.1, BALL * sh.k * 0.35, 0, 0, Math.PI * 2);
    g.fill();
    // motion trail
    for (let i = 0; i < trail.length; i++) {
      const p = proj(trail[i]!.x, trail[i]!.y, trail[i]!.z);
      g.globalAlpha = (i / trail.length) * (onFire() ? 0.45 : 0.18);
      g.fillStyle = onFire() ? '#ff8a00' : look === 'night' ? '#19e3ff' : '#ffffff';
      g.beginPath();
      g.arc(p.x, p.y, BALL * p.k * (0.4 + (i / trail.length) * 0.5), 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    const b = proj(ball.x, ball.y, ball.z);
    const r = BALL * b.k;
    const base: [string, string] = onFire() ? ['#ffd166', '#e63900'] : look === 'gold' ? ['#fff1b0', '#b8860b'] : look === 'night' ? ['#c8fbff', '#0a8fb0'] : look === 'retro' ? ['#ffffff', '#d9d9d9'] : ['#ffa45c', '#d4570f'];
    g.save();
    if (look === 'night' || onFire()) {
      g.shadowColor = onFire() ? '#ff6b00' : '#19e3ff';
      g.shadowBlur = 14;
    }
    const grd = g.createRadialGradient(b.x - r * 0.35, b.y - r * 0.4, r * 0.1, b.x, b.y, r);
    grd.addColorStop(0, base[0]);
    grd.addColorStop(1, base[1]);
    g.fillStyle = grd;
    g.beginPath();
    g.arc(b.x, b.y, r, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.save();
    g.translate(b.x, b.y);
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.clip();
    g.rotate(ball.rot + (ball.state === 'ready' ? Math.sin(now * 2) * 0.2 : 0));
    if (look === 'retro') {
      // red, white and blue panels
      g.fillStyle = '#e5484d';
      g.fillRect(-r, -r, r * 2, r * 0.66);
      g.fillStyle = '#3d8bfd';
      g.fillRect(-r, r * 0.34, r * 2, r * 0.66);
    }
    g.strokeStyle = look === 'night' ? 'rgba(255,255,255,0.85)' : look === 'gold' ? 'rgba(90,60,0,0.7)' : 'rgba(60,20,0,0.75)';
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
    // specular
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.beginPath();
    g.ellipse(b.x - r * 0.35, b.y - r * 0.45, r * 0.32, r * 0.18, -0.5, 0, Math.PI * 2);
    g.fill();
  }

  function physics(dt: number) {
    if (ball.state !== 'flying') return;
    ball.prevY = ball.y;
    fly(ball, dt, G, 0.6);
    ball.rot += ball.spin * dt;
    // rim (shared ring contact: restitution, and backspin softens the bounce)
    const vn = ringContact(ball, hoopX, YH, ZH, RIM, BALL + 2, 0.55);
    if (vn < 0) {
      if (!ball.rim) shake.kick(2);
      if (vn < -80) sfx('rim', Math.min(1, -vn / 500));
      ball.rim = true;
    }
    // backboard
    if (ball.z < BOARD_Z + 12 && Math.abs(ball.x - hoopX) < 80 && ball.y > YH - 26 && ball.y < YH + 104 && wallZ(ball, BOARD_Z, BALL, 0.55)) {
      ball.rim = true;
      shake.kick(3);
      sfx('thud', 0.8);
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
      if (streak === 3) {
        pops.add(W / 2, H * 0.45, 'ON FIRE!', '#ff8a3c', 16);
        sfx('power');
      }
      sfx(swish ? 'swish' : 'match', 0.9);
      sfx('crowd', swish ? 0.7 : 0.4);
      // camera flashes in the crowd
      for (let k = 0; k < (swish ? 9 : 4); k++) bulbs.push({ x: Math.random() * W, y: 14 + Math.random() * (HORIZON - 30), t: 0.12 + Math.random() * 0.25 });
      ball.vx *= 0.3;
      ball.vz *= 0.3;
    }
    // floor
    const imp = bounceFlat(ball, 0, BALL, 0.55, 0.5);
    if (imp) {
      if (imp > 150) sfx('bounce', Math.min(1, imp / 900));
      if (ball.vy < 120) ball.state = 'done';
    }
    if (ball.z > BOARD_Z + 200 || ball.z < -200 || Math.abs(ball.x) > 900) ball.state = 'done';
  }
  return game;
};
