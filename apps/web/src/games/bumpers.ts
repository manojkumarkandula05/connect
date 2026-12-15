import { clamp, particles, popups, rng, shaker, text, roundRect, type CreateGame, type Game, type Input } from './core';
import { sfx } from './audio';
import { skin } from './skins';

/**
 * Ball Bumpers: sumo with steel balls on a floating arena. Knock every rival off the edge to clear the level.
 * Move with the stick, DASH for a burst, hold HEAVY to become a rock (slow, but nothing shoves you).
 * Rivals have personalities: Chasers hunt you, Brutes are heavy, Dodgers are quick and slippery, Bombers
 * send out shockwaves. Later arenas grow spinning posts and a sweeper arm, and the edge crumbles if a level
 * drags on. Power-ups: ⚡ speed, 🛡 shield, 🧲 mass, 💥 shock dash.
 *
 * The physics is a small rigid-body sim: impulse-based collisions with mass and restitution, friction,
 * spin for the look, fall-off with a little z so balls tumble over the rim. Drawn in a tilted 3/4 view.
 */
type Kind = 'me' | 'chaser' | 'brute' | 'dodger' | 'bomber';
interface Ball {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  m: number;
  z: number;
  vz: number;
  falling: boolean;
  out: boolean;
  dash: number; // cooldown
  heavy: boolean;
  shield: number;
  speed: number;
  massUp: number;
  shock: boolean;
  spin: number;
  hitBy: Ball | null;
  hitT: number;
  think: number;
  tx: number;
  ty: number;
  bombT: number;
  trail: { x: number; y: number }[];
  flash: number;
}
interface Power { x: number; y: number; kind: 'speed' | 'shield' | 'mass' | 'shock'; t: number }

const KIND_LOOK: Record<Exclude<Kind, 'me'>, { c1: string; c2: string; label: string }> = {
  chaser: { c1: '#ff5a6e', c2: '#7a0f1e', label: 'Chaser' },
  brute: { c1: '#9aa3ad', c2: '#2c3138', label: 'Brute' },
  dodger: { c1: '#ffd166', c2: '#a86a00', label: 'Dodger' },
  bomber: { c1: '#b07cff', c2: '#3c1a7a', label: 'Bomber' },
};
const MY_LOOK: Record<string, { c1: string; c2: string; glow?: string }> = {
  chrome: { c1: '#ffffff', c2: '#59626e' },
  magma: { c1: '#ffb347', c2: '#5a1100', glow: '#ff6a00' },
  plasma: { c1: '#a8f6ff', c2: '#3a2db8', glow: '#19e3ff' },
  toxic: { c1: '#e2ff9a', c2: '#2b5a0b', glow: '#b6ff3b' },
};
const ARENAS: Record<string, { bg: [string, string]; floor: [string, string]; rim: string; line: string; below: string; deco: 'grid' | 'lava' | 'ice' | 'stars' }> = {
  neon: { bg: ['#120a2e', '#05030f'], floor: ['#1c1240', '#0d0824'], rim: '#ff2bd6', line: 'rgba(255,43,214,0.35)', below: '#05030f', deco: 'grid' },
  volcano: { bg: ['#2a0a05', '#0d0302'], floor: ['#4a3a34', '#2a201c'], rim: '#ff6a00', line: 'rgba(255,106,0,0.25)', below: '#ff4a00', deco: 'lava' },
  ice: { bg: ['#bfe3ff', '#eaf6ff'], floor: ['#f4fbff', '#cfe8f8'], rim: '#7cc4ff', line: 'rgba(124,196,255,0.45)', below: '#2f6fa8', deco: 'ice' },
  space: { bg: ['#0a0820', '#000000'], floor: ['#2a2560', '#14112e'], rim: '#9b7bff', line: 'rgba(155,123,255,0.35)', below: '#000000', deco: 'stars' },
};

export const create: CreateGame = (seed, theme, size) => {
  const W = size?.width ?? 400;
  const H = size?.height ?? 224;
  const R = rng(seed);
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  const TILT = 0.58; // y squash of the 3/4 view
  const CX = W / 2;
  const CY = H * 0.56;
  const ARENA0 = 100;
  let arenaR = ARENA0;
  let level = 0;
  let lives = 3;
  let t = 0;
  let levelT = 0;
  let slow = 1;
  let slowT = 0;
  let zoom = 1;
  let focus = { x: 0, y: 0 };
  let banner: { text: string; sub: string; t: number } | null = null;
  let combo = 0;
  let comboT = 0;
  let crumble = 0;
  let respawn = 0;
  const balls: Ball[] = [];
  const powers: Power[] = [];
  const rings: { x: number; y: number; r: number; max: number; color: string }[] = [];
  const posts: { a: number; d: number; r: number; speed: number }[] = [];
  let sweeper: { a: number; speed: number; len: number } | null = null;
  const stars = Array.from({ length: 70 }, () => ({ x: R.next() * W, y: R.next() * H, s: R.next() * 1.4 + 0.3, tw: R.next() * 6 }));

  const ball = (kind: Kind, x: number, y: number): Ball => {
    const base = { chaser: [8, 1.0], brute: [10.5, 2.4], dodger: [7, 0.7], bomber: [8.5, 1.2], me: [8.5, 1.3] }[kind] as [number, number];
    return { kind, x, y, vx: 0, vy: 0, r: base[0], m: base[1], z: kind === 'me' ? 0 : 60 + Math.random() * 30, vz: 0, falling: false, out: false, dash: 0, heavy: false, shield: kind === 'me' ? 1.5 : 0, speed: 0, massUp: 0, shock: false, spin: 0, hitBy: null, hitT: 0, think: 0, tx: 0, ty: 0, bombT: 3 + Math.random() * 3, trail: [], flash: 0 };
  };
  const me = ball('me', 0, 40);
  const game_dbg: { f?: () => unknown } = {};

  function nextLevel() {
    level++;
    levelT = 0;
    crumble = 0;
    arenaR = ARENA0;
    for (let i = balls.length - 1; i >= 0; i--) if (balls[i] !== me) balls.splice(i, 1);
    powers.length = 0;
    if (!balls.includes(me)) balls.push(me);
    Object.assign(me, { x: 0, y: 40, vx: 0, vy: 0, z: 0, vz: 0, falling: false, out: false, shield: 1.5 });
    const n = Math.min(6, level);
    const pool: Kind[] = ['chaser', ...(level >= 2 ? (['dodger'] as Kind[]) : []), ...(level >= 3 ? (['brute'] as Kind[]) : []), ...(level >= 4 ? (['bomber'] as Kind[]) : [])];
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.7;
      balls.push(ball(pool[i % pool.length]!, Math.cos(a) * 55, Math.sin(a) * 45 - 6));
    }
    posts.length = 0;
    if (level >= 3) for (let i = 0; i < Math.min(4, level - 1); i++) posts.push({ a: (i * Math.PI * 2) / Math.min(4, level - 1), d: 46, r: 6, speed: 0.5 + level * 0.05 });
    sweeper = level >= 5 ? { a: 0, speed: 0.6 + level * 0.06, len: 74 } : null;
    banner = { text: `LEVEL ${level}`, sub: `${n} rival${n > 1 ? 's' : ''}${posts.length ? ' · spinning posts' : ''}${sweeper ? ' · sweeper' : ''}`, t: 0 };
    sfx('level');
  }
  nextLevel();

  /** For automated checks. */
  (game_dbg as { f?: () => unknown }).f = () => ({ me: { x: me.x, y: me.y }, others: balls.filter((b) => b !== me && !b.out && !b.falling).map((b) => ({ x: b.x, y: b.y })), arena: arenaR });
  const toScreen = (x: number, y: number, z = 0) => ({ x: CX + x, y: CY + y * TILT - z });

  const game: Game = {
    width: W,
    height: H,
    score: 0,
    over: false,
    bg: '#05030f',
    level: 1,
    update(rawDt: number, input: Input) {
      // slow motion after a knockout
      if (slowT > 0) slowT -= rawDt;
      slow += ((slowT > 0 ? 0.3 : 1) - slow) * Math.min(1, rawDt * 8);
      const dt = Math.min(rawDt, 1 / 30) * slow;
      t += dt;
      levelT += dt;
      fx.update(dt);
      pops.update(dt);
      shake.update(rawDt);
      if (banner) banner.t += rawDt;
      comboT -= dt;
      if (comboT <= 0) combo = 0;
      game.level = level;
      game.bg = (ARENAS[skin('bumpers', 'arena')] ?? ARENAS.neon!).bg[1];

      // the edge crumbles if a level drags on
      if (levelT > 25) {
        crumble = Math.min(1, (levelT - 25) / 30);
        arenaR = ARENA0 * (1 - crumble * 0.42);
        if (Math.random() < dt * 8) {
          const a = Math.random() * Math.PI * 2;
          const p = toScreen(Math.cos(a) * arenaR, Math.sin(a) * arenaR);
          fx.burst(p.x, p.y, ['#666', '#999', (ARENAS[skin('bumpers', 'arena')] ?? ARENAS.neon!).rim], 3, 30, { g: 300, life: 0.8 });
        }
      }

      // hazards move
      for (const p of posts) p.a += p.speed * dt;
      if (sweeper) sweeper.a += sweeper.speed * dt;

      // ── my controls ──
      if (!me.out && respawn <= 0) {
        let ax = input.stick.x || (input.held.has('right') ? 1 : 0) - (input.held.has('left') ? 1 : 0);
        let ay = input.stick.y || (input.held.has('down') ? 1 : 0) - (input.held.has('up') ? 1 : 0);
        const mag = Math.hypot(ax, ay);
        if (mag > 1) ((ax /= mag), (ay /= mag));
        me.heavy = input.held.has('b');
        const accel = (me.heavy ? 90 : 230) * (me.speed > 0 ? 1.45 : 1);
        if (!me.falling) {
          me.vx += ax * accel * dt;
          me.vy += (ay * accel * dt) / TILT; // screen-space feel: up on the stick goes up the screen
        }
        if (input.pressed.has('a') && me.dash <= 0 && !me.falling) {
          const dx = mag > 0.2 ? ax / Math.max(mag, 1e-3) : me.vx / (Math.hypot(me.vx, me.vy) || 1);
          const dy = mag > 0.2 ? ay / Math.max(mag, 1e-3) : me.vy / (Math.hypot(me.vx, me.vy) || 1);
          me.vx += dx * 210;
          me.vy += (dy * 210) / Math.max(TILT, 0.8);
          me.dash = 1.1;
          sfx('whoosh');
          const p = toScreen(me.x, me.y);
          fx.burst(p.x, p.y, ['#fff', (MY_LOOK[skin('bumpers', 'ball')] ?? MY_LOOK.chrome!).c1], 10, 80, { g: 0, life: 0.35 });
          if (me.shock) shockwave(me, 1.4);
        }
      }
      if (respawn > 0) {
        respawn -= dt;
        if (respawn <= 0) {
          Object.assign(me, { x: 0, y: 0, vx: 0, vy: 0, z: 90, vz: 0, falling: false, out: false, shield: 2.5 });
          if (!balls.includes(me)) balls.push(me);
        }
      }

      // ── rivals think ──
      for (const b of balls) if (b !== me && !b.out && !b.falling) ai(b, dt);

      // ── integrate ──
      for (const b of balls) {
        if (b.out) continue;
        b.dash = Math.max(0, b.dash - dt);
        b.shield = Math.max(0, b.shield - dt);
        b.speed = Math.max(0, b.speed - dt);
        b.massUp = Math.max(0, b.massUp - dt);
        b.flash = Math.max(0, b.flash - dt * 4);
        b.hitT += dt;
        // drop in from above
        if (b.z > 0 && !b.falling) {
          b.vz -= 420 * dt;
          b.z = Math.max(0, b.z + b.vz * dt);
          if (b.z === 0) {
            if (b.vz < -80) {
              const p = toScreen(b.x, b.y);
              fx.burst(p.x, p.y + 2, ['#ffffff', '#aaaaaa'], 8, 50, { g: 60, life: 0.4 });
              sfx('thud', 0.4);
              shake.kick(1.5);
            }
            b.vz = 0;
          }
        }
        const fric = b.heavy ? 5.5 : 2.1;
        b.vx *= 1 - Math.min(1, fric * dt);
        b.vy *= 1 - Math.min(1, fric * dt);
        const max = (b.kind === 'dodger' ? 175 : b.kind === 'brute' ? 120 : 155) * (b.speed > 0 ? 1.4 : 1) * (b.heavy ? 0.55 : 1);
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > max * 2.4) ((b.vx *= (max * 2.4) / sp), (b.vy *= (max * 2.4) / sp));
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.spin += (sp / b.r) * dt;
        if (sp > 60) {
          b.trail.push({ x: b.x, y: b.y });
          if (b.trail.length > 10) b.trail.shift();
        } else if (b.trail.length) b.trail.shift();
        // off the edge?
        const dc = Math.hypot(b.x, b.y);
        if (!b.falling && b.z <= 0 && dc > arenaR - b.r * 0.2) {
          // the rim has a lip: a slow roll stops at the edge, only a real knock sends you over
          const nx = b.x / dc;
          const ny = b.y / dc;
          const out = b.vx * nx + b.vy * ny;
          const lip = crumble > 0 ? 40 * (1 - crumble) : 55;
          if (out < lip && dc < arenaR + b.r * 0.4) {
            if (out > 0) {
              b.vx -= out * nx * 1.3;
              b.vy -= out * ny * 1.3;
            }
            b.x = nx * Math.min(dc, arenaR - b.r * 0.2);
            b.y = ny * Math.min(dc, arenaR - b.r * 0.2);
          } else if (dc > arenaR + b.r * 0.4 || out >= lip) {
            b.falling = true;
            b.vz = 40;
            if (b === me) sfx('whoosh', 0.6);
          }
        }
        if (b.falling) {
          b.vz -= 520 * dt;
          b.z += b.vz * dt;
          if (b.z < -140) knockout(b);
        }
      }
      collide();
      hazards(dt);

      // power-ups: one every so often, never too many
      if (powers.length < 2 && Math.random() < dt * 0.12) {
        const a = Math.random() * Math.PI * 2;
        const d = Math.random() * arenaR * 0.65;
        const kinds: Power['kind'][] = ['speed', 'shield', 'mass', 'shock'];
        powers.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, kind: kinds[Math.floor(Math.random() * 4)]!, t: 0 });
      }
      for (let i = powers.length - 1; i >= 0; i--) {
        const p = powers[i]!;
        p.t += dt;
        if (p.t > 12 || Math.hypot(p.x, p.y) > arenaR) {
          powers.splice(i, 1);
          continue;
        }
        for (const b of balls) {
          if (b.out || b.falling || Math.hypot(b.x - p.x, b.y - p.y) > b.r + 6) continue;
          if (p.kind === 'speed') b.speed = 6;
          if (p.kind === 'shield') b.shield = 5;
          if (p.kind === 'mass') b.massUp = 7;
          if (p.kind === 'shock') b.shock = true;
          powers.splice(i, 1);
          const s = toScreen(p.x, p.y);
          fx.burst(s.x, s.y, ['#fff', '#ffe066', '#7dd3fc'], 14, 70, { g: 0, life: 0.5, shape: 'star' });
          if (b === me) {
            sfx('power');
            pops.add(s.x, s.y - 10, { speed: '⚡ SPEED', shield: '🛡 SHIELD', mass: '🧲 MASS', shock: '💥 SHOCK DASH' }[p.kind], '#fff', 8);
          }
          break;
        }
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i]!;
        r.r += dt * 160;
        if (r.r > r.max) rings.splice(i, 1);
      }

      // camera: punch in on the action during slow motion
      const live = balls.filter((b) => !b.out);
      const fallingOne = live.find((b) => b.falling);
      const fz = slowT > 0 && fallingOne ? toScreen(fallingOne.x, fallingOne.y) : { x: CX, y: CY };
      focus.x += (fz.x - CX - focus.x) * Math.min(1, rawDt * 4);
      focus.y += (fz.y - CY - focus.y) * Math.min(1, rawDt * 4);
      zoom += ((slowT > 0 ? 1.35 : 1) - zoom) * Math.min(1, rawDt * 4);

      // level clear?
      if (balls.every((b) => b === me || b.out) && !me.out) {
        const bonus = 300 * level + Math.max(0, Math.round((40 - levelT) * 10));
        game.score += bonus;
        pops.add(CX, CY - 40, `CLEAR! +${bonus}`, '#ffe066', 13);
        sfx('cheer');
        nextLevel();
      }
      game.hud = `Level ${level} · ${'●'.repeat(lives)}${'○'.repeat(Math.max(0, 3 - lives))}`;
    },
    draw(g: CanvasRenderingContext2D) {
      const A = ARENAS[skin('bumpers', 'arena')] ?? ARENAS.neon!;
      const s = shake.offset();
      // background
      const bg = g.createRadialGradient(CX, CY, 10, CX, CY, W * 0.7);
      bg.addColorStop(0, A.bg[0]);
      bg.addColorStop(1, A.bg[1]);
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
      if (A.deco === 'stars') for (const st of stars) {
        g.globalAlpha = 0.4 + Math.sin(t * 2 + st.tw) * 0.3;
        g.fillStyle = '#fff';
        g.fillRect(st.x, st.y, st.s, st.s);
      }
      g.globalAlpha = 1;
      g.save();
      g.translate(CX + s.x, CY + s.y);
      g.scale(zoom, zoom);
      g.translate(-CX - focus.x, -CY - focus.y);

      // what's below the arena (lava glow, water, void)
      if (A.deco === 'lava') {
        const lv = g.createRadialGradient(CX, CY + 30, 20, CX, CY + 30, 200);
        lv.addColorStop(0, 'rgba(255,120,0,0.55)');
        lv.addColorStop(1, 'rgba(255,40,0,0)');
        g.fillStyle = lv;
        g.fillRect(CX - 220, CY - 120, 440, 300);
      }
      // falling balls behind the arena
      for (const b of balls) if (b.falling && !b.out && b.y < 0) drawBall(g, b);
      // arena body (thickness)
      g.fillStyle = shade(A.floor[1], -30);
      g.beginPath();
      g.ellipse(CX, CY + 10, arenaR, arenaR * TILT, 0, 0, Math.PI);
      g.lineTo(CX - arenaR, CY);
      g.ellipse(CX, CY, arenaR, arenaR * TILT, 0, Math.PI, 0, true);
      g.fill();
      // floor
      const fl = g.createRadialGradient(CX - 20, CY - 20, 5, CX, CY, arenaR);
      fl.addColorStop(0, A.floor[0]);
      fl.addColorStop(1, A.floor[1]);
      g.fillStyle = fl;
      g.beginPath();
      g.ellipse(CX, CY, arenaR, arenaR * TILT, 0, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.clip();
      g.strokeStyle = A.line;
      g.lineWidth = 1;
      if (A.deco === 'grid' || A.deco === 'stars') {
        for (let i = -6; i <= 6; i++) {
          g.beginPath();
          g.moveTo(CX + i * 16, CY - arenaR);
          g.lineTo(CX + i * 16, CY + arenaR);
          g.moveTo(CX - arenaR, CY + i * 16 * TILT);
          g.lineTo(CX + arenaR, CY + i * 16 * TILT);
          g.stroke();
        }
      } else if (A.deco === 'lava') {
        g.strokeStyle = 'rgba(255,110,0,0.45)';
        for (let i = 0; i < 9; i++) {
          g.beginPath();
          const a = i * 0.7;
          g.moveTo(CX + Math.cos(a) * 10, CY + Math.sin(a) * 6);
          g.lineTo(CX + Math.cos(a + 0.3) * 50, CY + Math.sin(a + 0.3) * 28);
          g.lineTo(CX + Math.cos(a) * 90, CY + Math.sin(a) * 52);
          g.stroke();
        }
      } else {
        g.strokeStyle = 'rgba(255,255,255,0.6)';
        for (let i = 0; i < 7; i++) {
          g.beginPath();
          g.moveTo(CX - 70 + i * 22, CY - 40);
          g.lineTo(CX - 90 + i * 22, CY + 40);
          g.stroke();
        }
      }
      // centre ring
      g.strokeStyle = A.rim;
      g.globalAlpha = 0.5;
      g.beginPath();
      g.ellipse(CX, CY, 18, 18 * TILT, 0, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
      g.restore();
      // glowing rim (pulses as the edge crumbles)
      g.save();
      g.shadowColor = A.rim;
      g.shadowBlur = 12 + crumble * 10 + Math.sin(t * 6) * 3 * crumble;
      g.strokeStyle = A.rim;
      g.lineWidth = 2.5;
      g.beginPath();
      g.ellipse(CX, CY, arenaR, arenaR * TILT, 0, 0, Math.PI * 2);
      g.stroke();
      g.restore();

      // shockwave rings
      for (const r of rings) {
        g.globalAlpha = 1 - r.r / r.max;
        g.strokeStyle = r.color;
        g.lineWidth = 3;
        g.beginPath();
        g.ellipse(CX + r.x, CY + r.y * TILT, r.r, r.r * TILT, 0, 0, Math.PI * 2);
        g.stroke();
      }
      g.globalAlpha = 1;
      // power-ups
      for (const p of powers) {
        const sp = toScreen(p.x, p.y, 6 + Math.sin(t * 3 + p.x) * 2);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.beginPath();
        g.ellipse(CX + p.x, CY + p.y * TILT, 5, 2, 0, 0, Math.PI * 2);
        g.fill();
        g.save();
        g.shadowColor = '#fff';
        g.shadowBlur = 8;
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.beginPath();
        g.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
        g.fill();
        g.restore();
        text(g, { speed: '⚡', shield: '🛡', mass: '🧲', shock: '💥' }[p.kind], sp.x, sp.y, 9, '#fff', 'center');
      }
      // posts and sweeper
      for (const p of posts) {
        const x = Math.cos(p.a) * p.d;
        const y = Math.sin(p.a) * p.d;
        const sp = toScreen(x, y);
        g.fillStyle = shade(A.rim, -40);
        g.fillRect(sp.x - p.r, sp.y - 10, p.r * 2, 10);
        g.fillStyle = A.rim;
        g.beginPath();
        g.ellipse(sp.x, sp.y - 10, p.r, p.r * TILT, 0, 0, Math.PI * 2);
        g.fill();
      }
      if (sweeper) {
        const ex = Math.cos(sweeper.a) * sweeper.len;
        const ey = Math.sin(sweeper.a) * sweeper.len;
        g.strokeStyle = shade(A.rim, -20);
        g.lineWidth = 5;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(CX, CY - 4);
        g.lineTo(CX + ex, CY + ey * TILT - 4);
        g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.6)';
        g.lineWidth = 1.5;
        g.stroke();
        g.fillStyle = A.rim;
        g.beginPath();
        g.arc(CX, CY - 4, 5, 0, Math.PI * 2);
        g.fill();
      }
      // balls, back to front
      const order = balls.filter((b) => !b.out && !(b.falling && b.y < 0)).sort((a, b) => a.y - b.y);
      for (const b of order) drawBall(g, b);
      fx.draw(g);
      pops.draw(g);
      g.restore();

      // HUD
      text(g, `${game.score}`, W - 10, 12, 10, '#fff', 'right');
      text(g, `LEVEL ${level}`, 10, 12, 8, '#fff');
      for (let i = 0; i < 3; i++) {
        g.fillStyle = i < lives ? '#ff5a6e' : 'rgba(255,255,255,0.2)';
        g.beginPath();
        g.arc(14 + i * 10, 24, 3.5, 0, Math.PI * 2);
        g.fill();
      }
      // dash meter
      const dm = 1 - me.dash / 1.1;
      g.fillStyle = 'rgba(0,0,0,0.35)';
      roundRect(g, 10, 32, 40, 5, 2.5);
      g.fill();
      g.fillStyle = dm >= 1 ? '#7dffb0' : '#7dd3fc';
      roundRect(g, 10, 32, 40 * dm, 5, 2.5);
      g.fill();
      text(g, dm >= 1 ? 'DASH READY' : 'DASH', 10, 43, 6, 'rgba(255,255,255,0.75)');
      const left = balls.filter((b) => b !== me && !b.out).length;
      text(g, `${left} left`, W - 10, 24, 7, 'rgba(255,255,255,0.8)', 'right');
      if (combo > 1) text(g, `${combo}× COMBO`, W / 2, 16, 10, '#ffe066', 'center');
      if (crumble > 0) text(g, '⚠ THE EDGE IS CRUMBLING', W / 2, H - 10, 7, '#ff8a8a', 'center');
      if (banner && banner.t < 2) {
        const a = banner.t < 0.25 ? banner.t / 0.25 : banner.t > 1.6 ? (2 - banner.t) / 0.4 : 1;
        g.globalAlpha = a;
        g.fillStyle = 'rgba(0,0,0,0.45)';
        g.fillRect(0, H * 0.24, W, 34);
        text(g, banner.text, W / 2, H * 0.24 + 12, 14, '#fff', 'center');
        text(g, banner.sub, W / 2, H * 0.24 + 26, 7, 'rgba(255,255,255,0.8)', 'center');
        g.globalAlpha = 1;
      }
      if (respawn > 0 && lives > 0) text(g, 'Dropping back in…', W / 2, H * 0.45, 10, '#fff', 'center');
    },
  };

  (game as Game & { dbg: () => unknown }).dbg = () => game_dbg.f?.();

  function drawBall(g: CanvasRenderingContext2D, b: Ball) {
    const look = b.kind === 'me' ? MY_LOOK[skin('bumpers', 'ball')] ?? MY_LOOK.chrome! : KIND_LOOK[b.kind];
    const base = toScreen(b.x, b.y);
    const r = b.r * (b.massUp > 0 ? 1.25 : 1);
    const sz = b.falling ? Math.max(0.3, 1 + b.z / 300) : 1;
    // shadow (stays on the floor; fades as the ball falls away)
    if (!b.falling) {
      g.fillStyle = `rgba(0,0,0,${0.35 * Math.max(0.2, 1 - b.z / 120)})`;
      g.beginPath();
      g.ellipse(base.x + 1.5, base.y + 1, r * (1 - b.z / 300), r * TILT * 0.7 * (1 - b.z / 300), 0, 0, Math.PI * 2);
      g.fill();
    }
    // speed trail
    for (let i = 0; i < b.trail.length; i++) {
      const p = toScreen(b.trail[i]!.x, b.trail[i]!.y, r + Math.max(0, b.z));
      g.globalAlpha = (i / b.trail.length) * 0.3;
      g.fillStyle = 'glow' in look && look.glow ? look.glow : look.c1;
      g.beginPath();
      g.arc(p.x, p.y, r * (i / b.trail.length) * 0.9, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    const cx = base.x;
    const cy = base.y - r * sz - b.z;
    g.save();
    if ('glow' in look && look.glow) {
      g.shadowColor = look.glow;
      g.shadowBlur = 10;
    }
    const grd = g.createRadialGradient(cx - r * 0.4 * sz, cy - r * 0.45 * sz, r * 0.1 * sz, cx, cy, r * sz);
    grd.addColorStop(0, '#ffffff');
    grd.addColorStop(0.18, look.c1);
    grd.addColorStop(1, look.c2);
    g.fillStyle = grd;
    g.beginPath();
    g.arc(cx, cy, r * sz, 0, Math.PI * 2);
    g.fill();
    g.restore();
    // rolling band so you can see the spin
    g.save();
    g.beginPath();
    g.arc(cx, cy, r * sz, 0, Math.PI * 2);
    g.clip();
    g.strokeStyle = b.kind === 'me' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.25)';
    g.lineWidth = r * 0.22 * sz;
    const band = Math.sin(b.spin) * r * sz;
    g.beginPath();
    g.ellipse(cx, cy, Math.abs(band) + 0.5, r * sz, Math.atan2(b.vy, b.vx) + Math.PI / 2, 0, Math.PI * 2);
    g.stroke();
    g.restore();
    // specular highlight
    g.fillStyle = 'rgba(255,255,255,0.7)';
    g.beginPath();
    g.ellipse(cx - r * 0.35 * sz, cy - r * 0.45 * sz, r * 0.28 * sz, r * 0.16 * sz, -0.5, 0, Math.PI * 2);
    g.fill();
    if (b.flash > 0) {
      g.fillStyle = `rgba(255,255,255,${b.flash * 0.7})`;
      g.beginPath();
      g.arc(cx, cy, r * sz, 0, Math.PI * 2);
      g.fill();
    }
    if (b.shield > 0) {
      g.strokeStyle = `rgba(125,211,252,${0.5 + Math.sin(t * 12) * 0.25})`;
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(cx, cy, r * sz + 3, 0, Math.PI * 2);
      g.stroke();
    }
    if (b.heavy) {
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, r * sz + 1.5, 0, Math.PI * 2);
      g.stroke();
    }
    if (b.kind === 'bomber' && b.bombT < 0.8) {
      g.fillStyle = `rgba(176,124,255,${0.5 + Math.sin(t * 40) * 0.4})`;
      g.beginPath();
      g.arc(cx, cy, r * sz + 4, 0, Math.PI * 2);
      g.fill();
    }
    if (b.kind === 'me' && !b.falling) {
      // little marker over my ball
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.moveTo(cx, cy - r - 4);
      g.lineTo(cx - 3, cy - r - 9);
      g.lineTo(cx + 3, cy - r - 9);
      g.fill();
    }
  }

  function ai(b: Ball, dt: number) {
    b.think -= dt;
    const d0 = Math.hypot(b.x, b.y);
    if (b.think <= 0) {
      b.think = 0.25 + Math.random() * 0.3;
      // choose a target: chasers want me; others pick whoever is closest to the edge
      const targets = balls.filter((o) => o !== b && !o.out && !o.falling);
      let target: Ball | undefined;
      if (b.kind === 'chaser' || Math.random() < 0.45) target = me.out || me.falling ? targets[0] : me;
      else target = targets.sort((a, c) => Math.hypot(c.x, c.y) - Math.hypot(a.x, a.y) + (Math.hypot(a.x - b.x, a.y - b.y) - Math.hypot(c.x - b.x, c.y - b.y)) * 0.3)[0];
      if (target) {
        // aim behind the target so the hit pushes it outward
        const ox = target.x / (Math.hypot(target.x, target.y) || 1);
        const oy = target.y / (Math.hypot(target.x, target.y) || 1);
        b.tx = target.x - ox * 10 + target.vx * 0.25;
        b.ty = target.y - oy * 10 + target.vy * 0.25;
      }
      // dodgers sidestep when something is charging them
      if (b.kind === 'dodger') {
        for (const o of targets) {
          const dx = b.x - o.x;
          const dy = b.y - o.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 40 && o.vx * dx + o.vy * dy > 0) {
            b.tx = b.x - dy * 0.8;
            b.ty = b.y + dx * 0.8;
          }
        }
      }
    }
    let ax = b.tx - b.x;
    let ay = b.ty - b.y;
    // stay away from the edge
    const edge = arenaR - d0;
    if (edge < 34) {
      ax -= (b.x / (d0 || 1)) * (34 - edge) * 6;
      ay -= (b.y / (d0 || 1)) * (34 - edge) * 6;
    }
    const m = Math.hypot(ax, ay) || 1;
    const skill = Math.min(1, 0.38 + level * 0.08);
    const acc = { chaser: 170, brute: 120, dodger: 210, bomber: 150, me: 0 }[b.kind] * skill;
    if (b.z <= 0) {
      b.vx += (ax / m) * acc * dt;
      b.vy += (ay / m) * acc * dt;
    }
    // dash when lined up and close
    const tdx = b.tx - b.x;
    const tdy = b.ty - b.y;
    const td = Math.hypot(tdx, tdy);
    if (b.dash <= 0 && td < 46 && td > 10 && edge > 28 && Math.random() < dt * 1.4 * skill) {
      b.vx += (tdx / td) * (110 + level * 8);
      b.vy += (tdy / td) * (110 + level * 8);
      b.dash = 1.8 + Math.random();
      const p = toScreen(b.x, b.y);
      fx.burst(p.x, p.y, ['#fff', KIND_LOOK[b.kind as Exclude<Kind, 'me'>].c1], 6, 60, { g: 0, life: 0.3 });
    }
    if (b.kind === 'bomber') {
      b.bombT -= dt;
      if (b.bombT <= 0) {
        shockwave(b, 1);
        b.bombT = Math.max(2.5, 5 - level * 0.2) + Math.random() * 2;
      }
    }
  }

  function shockwave(src: Ball, power: number) {
    rings.push({ x: src.x, y: src.y, r: src.r, max: 70 * power, color: src.kind === 'me' ? '#7dd3fc' : '#b07cff' });
    sfx('boom', 0.6);
    shake.kick(4 * power);
    for (const o of balls) {
      if (o === src || o.out || o.falling) continue;
      const dx = o.x - src.x;
      const dy = o.y - src.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > 70 * power) continue;
      if (o.shield > 0) continue;
      const f = (1 - d / (70 * power)) * 240 * power / effMass(o);
      o.vx += (dx / d) * f;
      o.vy += (dy / d) * f;
      o.hitBy = src;
      o.hitT = 0;
      o.flash = 1;
    }
    if (src.kind === 'me') src.shock = false;
  }

  const effMass = (b: Ball) => b.m * (b.heavy ? 3.2 : 1) * (b.massUp > 0 ? 2.2 : 1);

  function collide() {
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i]!;
      if (a.out || a.falling || a.z > 4) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j]!;
        if (b.out || b.falling || b.z > 4) continue;
        const ra = a.r * (a.massUp > 0 ? 1.25 : 1);
        const rb = b.r * (b.massUp > 0 ? 1.25 : 1);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d >= ra + rb || d === 0) continue;
        const nx = dx / d;
        const ny = dy / d;
        const ma = a.shield > 0 ? 50 : effMass(a);
        const mb = b.shield > 0 ? 50 : effMass(b);
        const overlap = ra + rb - d;
        a.x -= nx * overlap * (mb / (ma + mb));
        a.y -= ny * overlap * (mb / (ma + mb));
        b.x += nx * overlap * (ma / (ma + mb));
        b.y += ny * overlap * (ma / (ma + mb));
        const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (rel <= 0) continue;
        const e = 0.92; // springy bumpers
        const jimp = ((1 + e) * rel) / (1 / ma + 1 / mb);
        a.vx -= (jimp / ma) * nx;
        a.vy -= (jimp / ma) * ny;
        b.vx += (jimp / mb) * nx;
        b.vy += (jimp / mb) * ny;
        a.hitBy = b;
        b.hitBy = a;
        a.hitT = b.hitT = 0;
        const strength = rel / 120;
        a.flash = b.flash = Math.min(1, strength);
        const p = toScreen(a.x + nx * ra, a.y + ny * ra, ra);
        fx.burst(p.x, p.y, ['#ffffff', '#ffe066', '#7dd3fc'], Math.round(4 + strength * 10), 60 + strength * 80, { g: 60, life: 0.35 });
        if (strength > 0.25) sfx(strength > 0.9 ? 'clack' : 'hit', Math.min(1, 0.3 + strength * 0.6));
        if (strength > 0.6) shake.kick(strength * 4);
      }
    }
  }

  function hazards(dt: number) {
    void dt;
    for (const b of balls) {
      if (b.out || b.falling) continue;
      for (const p of posts) {
        const px = Math.cos(p.a) * p.d;
        const py = Math.sin(p.a) * p.d;
        const dx = b.x - px;
        const dy = b.y - py;
        const d = Math.hypot(dx, dy);
        if (d < b.r + p.r && d > 0) {
          const nx = dx / d;
          const ny = dy / d;
          b.x = px + nx * (b.r + p.r);
          b.y = py + ny * (b.r + p.r);
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            b.vx -= 2.3 * vn * nx;
            b.vy -= 2.3 * vn * ny;
            b.vx += nx * 60;
            b.vy += ny * 60;
            sfx('bounce', 0.5);
            b.flash = 0.6;
          }
        }
      }
      if (sweeper) {
        // distance from the ball to the arm segment
        const ex = Math.cos(sweeper.a) * sweeper.len;
        const ey = Math.sin(sweeper.a) * sweeper.len;
        const tt = clamp((b.x * ex + b.y * ey) / (sweeper.len * sweeper.len), 0, 1);
        const qx = ex * tt;
        const qy = ey * tt;
        const dx = b.x - qx;
        const dy = b.y - qy;
        const d = Math.hypot(dx, dy);
        if (d < b.r + 3 && b.z <= 2) {
          // the arm sweeps: push along its direction of travel
          const tx = -Math.sin(sweeper.a) * sweeper.speed;
          const ty = Math.cos(sweeper.a) * sweeper.speed;
          const push = (sweeper.len * tt + 10) * (b.heavy ? 0.6 : 1.6);
          b.vx += tx * push * 0.9 + (dx / (d || 1)) * 40;
          b.vy += ty * push * 0.9 + (dy / (d || 1)) * 40;
          b.x = qx + (dx / (d || 1)) * (b.r + 3.2);
          b.y = qy + (dy / (d || 1)) * (b.r + 3.2);
          if (Math.random() < 0.2) sfx('thud', 0.35);
        }
      }
    }
  }

  function knockout(b: Ball) {
    b.out = true;
    b.falling = false;
    const p = toScreen(b.x, b.y);
    fx.burst(p.x, Math.min(H - 4, p.y + 40), ['#ffffff', '#ffe066', '#ff6a00'], 18, 120, { g: 120, life: 0.8, up: 60 });
    shake.kick(6);
    if (b === me) {
      lives--;
      sfx('lose', 0.7);
      combo = 0;
      if (lives <= 0) {
        game.over = true;
        return;
      }
      respawn = 1.3;
      balls.splice(balls.indexOf(me), 1);
      return;
    }
    const mine = b.hitBy === me && b.hitT < 3;
    combo = mine ? combo + 1 : combo;
    comboT = 3;
    const pts = (mine ? 120 : 60) * level * Math.max(1, combo);
    game.score += pts;
    pops.add(p.x, Math.max(20, p.y - 20), `${mine ? 'KNOCKOUT' : 'RING OUT'} +${pts}`, mine ? '#ffe066' : '#fff', 9);
    sfx('boom');
    sfx('crowd', 0.5);
    const remaining = balls.filter((o) => o !== me && !o.out).length;
    slowT = remaining === 0 ? 1.2 : 0.45;
  }

  return game;
};

function shade(color: string, amt: number) {
  if (!color.startsWith('#')) return color;
  const n = parseInt(color.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, v + amt));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
