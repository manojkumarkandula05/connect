import { clamp, particles, popups, rng, shaker, text, roundRect, type CreateGame, type Game, type Input } from './core';
import { sfx } from './audio';
import { skin } from './skins';

/**
 * Tug of War: pull on the beat. A ring closes in on every beat; tap PULL as it lands for a perfect heave.
 * Mashing tires your team out. Watch the rival anchor: when they wind up a surge, hold BRACE to dig in.
 * Five perfects in a row and your team ROARS (double strength). Win two rounds to beat a team and face a
 * stronger one. Lose a match and it's over.
 *
 * Built like a little physics sim: the flag's position is a mass on a damped spring between two teams whose
 * pulls are impulses; the rope's slack is a damped spring that sags, snaps taut and twangs with the tension.
 */
const TEAMS: Record<string, { name: string; color: string; dark: string; mascot: string }> = {
  red: { name: 'Red Rhinos', color: '#e5484d', dark: '#8f1d22', mascot: '🦏' },
  blue: { name: 'Blue Bears', color: '#3d8bfd', dark: '#163f80', mascot: '🐻' },
  green: { name: 'Green Geckos', color: '#2fbf71', dark: '#14633a', mascot: '🦎' },
  gold: { name: 'Gold Lions', color: '#f5c518', dark: '#8a6a00', mascot: '🦁' },
};
const RIVALS = ['Pebble Pushers', 'Rope Rookies', 'Iron Grips', 'Mud Monsters', 'Thunder Haulers', 'Granite Giants', 'Storm Titans', 'The Unmovables'];
const ARENAS: Record<string, { sky: [string, string]; ground: string; ground2: string; pit: string; pitGlow: string; splash: string[]; crowd: string; lights: string }> = {
  mud: { sky: ['#7ec8f5', '#cfefff'], ground: '#7cb85a', ground2: '#5c9a3e', pit: '#5a3a1e', pitGlow: '#7a5230', splash: ['#6b4a2b', '#8a6236', '#4a2f17'], crowd: '#2f4a2a', lights: '#fff6d8' },
  beach: { sky: ['#4fb7ef', '#bfeaff'], ground: '#f2d49a', ground2: '#e0bb78', pit: '#2aa5d8', pitGlow: '#7fd8ff', splash: ['#bff0ff', '#4fc3f7', '#ffffff'], crowd: '#a3712f', lights: '#ffffff' },
  lava: { sky: ['#1a0606', '#3a0d0a'], ground: '#3a2a26', ground2: '#2a1d1a', pit: '#ff5a00', pitGlow: '#ffb000', splash: ['#ff8a00', '#ffcc00', '#ff3300'], crowd: '#120606', lights: '#ff9a3c' },
  ice: { sky: ['#a9d8ff', '#eef8ff'], ground: '#e9f5ff', ground2: '#cfe6f7', pit: '#2f6fa8', pitGlow: '#9fd6ff', splash: ['#ffffff', '#cdeeff', '#7cc4ff'], crowd: '#5b7c99', lights: '#ffffff' },
};

export const create: CreateGame = (seed, theme, size) => {
  const W = size?.width ?? 400;
  const H = size?.height ?? 224;
  const R = rng(seed);
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  const GROUND = H * 0.72;
  const MARK = 74; // flag distance to a win line
  const PULLERS = 4;

  // ── match state ──
  let level = 1;
  let rounds = [0, 0]; // wins: me, rival
  let phase: 'intro' | 'count' | 'pull' | 'won' | 'lost' | 'over' = 'intro';
  let phaseT = 0;
  let offset = 0; // flag position, −1 (my line) … 1 (their line)
  let vel = 0;
  let t = 0;
  let slow = 1; // time scale (slow motion at the finish)
  let zoom = 1;
  let camX = 0;

  // ── rhythm ──
  const bpm = () => Math.min(150, 92 + level * 7);
  let beatT = 0; // time inside the current beat
  let beatN = 0;
  let lastTapBeat = -1;
  let streak = 0;
  let best = 0;
  let roar = 0; // seconds of roar left
  let stamina = 1;
  let rating: { text: string; color: string; t: number } | null = null;

  // ── rival ──
  let surge: { phase: 'wind' | 'heave'; t: number } | null = null;
  let nextSurge = 4 + R.next() * 3;
  let rivalLean = 0;
  let myLean = 0;
  let braced = false;
  let shownBrace = 0;

  const myTeam = () => TEAMS[skin('tugwar', 'team')] ?? TEAMS.red!;
  const rivalTeam = () => {
    const mine = skin('tugwar', 'team');
    const keys = Object.keys(TEAMS).filter((k) => k !== mine);
    return TEAMS[keys[(level - 1) % keys.length]!]!;
  };
  const arena = () => ARENAS[skin('tugwar', 'arena')] ?? ARENAS.mud!;

  // The rope: one Verlet chain from the tail behind my anchor to the tail behind theirs, held in every
  // puller's hands (see updateRope). Gravity sags it, tension pulls it straight, the tails drape on the ground.
  const N = 64;
  const ROPE_L = 2 * (50 + (PULLERS - 1) * 24) + 60; // full length, in pixels
  const rope = Array.from({ length: N }, (_, i) => {
    const x = W / 2 - ROPE_L / 2 + (i * ROPE_L) / (N - 1);
    return { x, y: GROUND - 14, px: x, py: GROUND - 14 };
  });
  let tension = 0.5;
  let braid = 0; // how far the rope has slid, to scroll its braid
  // live strength of each team (smoothed pulls per second), for the HUD
  let myPow = 0;
  let rivalPow = 0;
  const sweat: { x: number; y: number; vy: number; life: number }[] = [];

  // Crowd: a row of fans that bounce harder when things get close.
  const crowd = Array.from({ length: 46 }, (_, i) => ({ x: (i / 45) * (W + 80) - 40, h: 10 + R.next() * 8, ph: R.next() * 6, side: i < 23 ? 0 : 1, flag: R.chance(0.25) }));
  // Footprints dragged into the ground.
  const marks: { x: number; life: number }[] = [];

  const game: Game = {
    width: W,
    height: H,
    score: 0,
    over: false,
    bg: arena().sky[0],
    level: 1,
    update(rawDt: number, input: Input) {
      const dt = rawDt * slow;
      t += dt;
      phaseT += rawDt;
      fx.update(dt);
      pops.update(dt);
      shake.update(rawDt);
      roar = Math.max(0, roar - dt);
      if (rating) rating.t += rawDt;
      game.bg = arena().sky[0];
      game.level = level;

      // beat clock
      const period = 60 / bpm();
      beatT += dt;
      if (beatT >= period) {
        beatT -= period;
        beatN++;
        if (phase === 'pull') {
          rivalBeat();
          if (beatN % 2 === 0) sfx('tick', 0.18);
        }
      }

      if (phase === 'intro') {
        if (phaseT > 1.6 || input.pressed.has('a')) setPhase('count');
      } else if (phase === 'count') {
        const n = 3 - Math.floor(phaseT);
        if (n !== lastCount && n > 0) ((lastCount = n), sfx('tick', 0.8));
        if (phaseT >= 3) {
          setPhase('pull');
          sfx('whoosh');
          sfx('crowd', 0.6);
          beatT = 0;
        }
      } else if (phase === 'pull') {
        pull(dt, input);
      } else if (phase === 'won' || phase === 'lost') {
        slow = Math.min(1, 0.25 + phaseT * 0.35);
        vel *= 0.96;
        offset += vel * dt;
        if (phaseT > 2.8) nextRound();
      } else if (phase === 'over') {
        slow = 1;
      }

      // camera: follow the flag, lean in when it's close
      const tense = Math.abs(offset);
      const wantZoom = phase === 'won' || phase === 'lost' ? 1.22 : 1 + Math.max(0, tense - 0.55) * 0.35;
      zoom += (wantZoom - zoom) * Math.min(1, rawDt * 2.5);
      camX += (offset * MARK * 0.55 - camX) * Math.min(1, rawDt * 3);

      // leaning: the team putting in force leans back
      const myForce = phase === 'pull' ? clamp(-vel * 0.9 + (braced ? 0.6 : 0), -1, 1) : phase === 'won' ? 0.9 : phase === 'lost' ? -0.6 : 0.2;
      myLean += (myForce - myLean) * Math.min(1, dt * 6);
      const rivalForce = surge?.phase === 'wind' ? 0.9 : surge?.phase === 'heave' ? 1 : phase === 'lost' ? 0.9 : phase === 'won' ? -0.6 : clamp(vel * 0.9, -1, 1);
      rivalLean += (rivalForce - rivalLean) * Math.min(1, dt * 6);

      updateRope(dt);
      myPow *= 1 - Math.min(1, dt * 1.6);
      rivalPow *= 1 - Math.min(1, dt * 1.6);
      // sweat flies off a tired team
      if (phase === 'pull' && stamina < 0.35 && Math.random() < dt * 6) {
        const p = pullerAt(-1, Math.floor(Math.random() * PULLERS));
        sweat.push({ x: p.x, y: p.y - 26, vy: -30, life: 0.6 });
      }
      for (let i = sweat.length - 1; i >= 0; i--) {
        const d = sweat[i]!;
        d.vy += 160 * dt;
        d.y += d.vy * dt;
        d.x -= 12 * dt;
        if ((d.life -= dt) <= 0) sweat.splice(i, 1);
      }
      for (let i = marks.length - 1; i >= 0; i--) if ((marks[i]!.life -= dt * 0.25) <= 0) marks.splice(i, 1);
      game.hud = `Level ${level} · ${RIVALS[(level - 1) % RIVALS.length]} · ${rounds[0]}–${rounds[1]}`;
    },
    draw(g: CanvasRenderingContext2D) {
      const A = arena();
      const me = myTeam();
      const riv = rivalTeam();
      const s = shake.offset();
      g.save();
      // sky
      const sky = g.createLinearGradient(0, 0, 0, GROUND);
      sky.addColorStop(0, A.sky[0]);
      sky.addColorStop(1, A.sky[1]);
      g.fillStyle = sky;
      g.fillRect(0, 0, W, H);
      // camera transform: zoom around the flag
      g.translate(W / 2 + s.x, GROUND - 20 + s.y);
      g.scale(zoom, zoom);
      g.translate(-W / 2 - camX, -(GROUND - 20));

      // stadium lights
      for (const lx of [-30, W * 0.25, W * 0.75, W + 30]) {
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(lx - 1.5, GROUND - 120, 3, 70);
        g.fillStyle = A.lights;
        g.globalAlpha = 0.9;
        roundRect(g, lx - 9, GROUND - 126, 18, 7, 2);
        g.fill();
        const beam = g.createRadialGradient(lx, GROUND - 122, 1, lx, GROUND - 122, 40);
        beam.addColorStop(0, A.lights);
        beam.addColorStop(1, 'rgba(255,255,255,0)');
        g.globalAlpha = 0.25;
        g.fillStyle = beam;
        g.fillRect(lx - 40, GROUND - 162, 80, 80);
        g.globalAlpha = 1;
      }
      // crowd stands
      g.fillStyle = shadeHex(A.crowd, -10);
      g.fillRect(-60, GROUND - 52, W + 120, 30);
      const hype = 1 + Math.abs(offset) * 2 + (roar ? 1.5 : 0) + (phase === 'won' ? 3 : 0);
      for (const c of crowd) {
        const bounce = Math.abs(Math.sin(t * (3 + hype) + c.ph)) * (1.5 + hype);
        const cx = c.x;
        const cy = GROUND - 30 - bounce;
        g.fillStyle = A.crowd;
        g.beginPath();
        g.arc(cx, cy - c.h, 4, 0, Math.PI * 2);
        g.fill();
        g.fillRect(cx - 4, cy - c.h + 2, 8, c.h);
        if (c.flag) {
          g.fillStyle = c.side === 0 ? me.color : riv.color;
          g.save();
          g.translate(cx + 4, cy - c.h - 4);
          g.rotate(Math.sin(t * 6 + c.ph) * 0.4);
          g.fillRect(0, -9, 1, 12);
          g.fillRect(1, -9, 8, 5);
          g.restore();
        }
      }
      // ground
      g.fillStyle = A.ground;
      g.fillRect(-80, GROUND - 22, W + 160, H);
      g.fillStyle = A.ground2;
      for (let i = -4; i < 30; i++) g.fillRect(i * 18 - 80 + ((i * 7) % 5), GROUND - 22 + (i % 3) * 7 + 6, 10, 2);
      // the pit
      const pitW = 46;
      const pg = g.createLinearGradient(0, GROUND - 22, 0, GROUND + 10);
      pg.addColorStop(0, A.pitGlow);
      pg.addColorStop(1, A.pit);
      g.fillStyle = pg;
      g.beginPath();
      g.ellipse(W / 2, GROUND - 6, pitW, 12, 0, 0, Math.PI * 2);
      g.fill();
      // pit shimmer
      g.globalAlpha = 0.35;
      g.strokeStyle = A.pitGlow;
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.ellipse(W / 2 + Math.sin(t * 1.5 + i) * 8, GROUND - 6 + Math.cos(t + i) * 2, pitW * (0.3 + i * 0.2), 3 + i * 2, 0, 0, Math.PI * 2);
        g.stroke();
      }
      g.globalAlpha = 1;
      // win lines
      for (const side of [-1, 1]) {
        const x = W / 2 + side * MARK;
        g.fillStyle = side < 0 ? me.color : riv.color;
        g.globalAlpha = 0.85;
        g.fillRect(x - 1.5, GROUND - 22, 3, 40);
        g.globalAlpha = 1;
      }
      // drag marks
      for (const m of marks) {
        g.globalAlpha = m.life * 0.5;
        g.fillStyle = A.ground2;
        g.fillRect(m.x - 3, GROUND + 3, 6, 2);
      }
      g.globalAlpha = 1;

      // teams
      const team = (side: -1 | 1, col: { color: string; dark: string; mascot: string }) => {
        for (let i = PULLERS - 1; i >= 0; i--) {
          const p = pullerAt(side, i);
          drawPuller(g, p.x, p.y, side, col, p.lean, t * 9 + i * 1.3, p.fall, roar > 0 && side === -1, p.hand);
        }
      };
      // rope shadow on the ground, then the teams, then the rope in their hands
      g.fillStyle = 'rgba(0,0,0,0.16)';
      for (let i = 0; i < N; i += 2) {
        const q = rope[i]!;
        const h = Math.max(0, GROUND + 4 - q.y);
        g.fillRect(q.x - 2, GROUND + 3, 4, Math.max(0.6, 2 - h * 0.05));
      }
      team(-1, me);
      team(1, riv);
      drawRope(g);
      // centre flag on the rope
      const mid = rope[Math.floor(N / 2)]!;
      g.fillStyle = '#fff';
      g.fillRect(mid.x - 0.6, mid.y, 1.2, 12);
      g.fillStyle = Math.abs(offset) > 0.7 ? (offset < 0 ? me.color : riv.color) : '#ffdd33';
      g.beginPath();
      g.moveTo(mid.x, mid.y + 12);
      g.lineTo(mid.x - 5 + Math.sin(t * 8) * 1.5, mid.y + 18);
      g.lineTo(mid.x + 5 + Math.sin(t * 8 + 1) * 1.5, mid.y + 18);
      g.fill();

      g.fillStyle = '#bfe8ff';
      for (const d of sweat) {
        g.globalAlpha = Math.min(1, d.life * 2);
        g.beginPath();
        g.ellipse(d.x, d.y, 1, 1.6, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      // momentum: an arrow over the flag showing which way it is moving, and how fast
      if (phase === 'pull' && Math.abs(vel) > 0.04) {
        const dir = Math.sign(vel);
        const len = Math.min(30, Math.abs(vel) * 40);
        const ax = mid.x;
        const ay = mid.y - 18;
        g.strokeStyle = dir > 0 ? me.color : riv.color;
        g.fillStyle = g.strokeStyle;
        g.lineWidth = 2.4;
        g.beginPath();
        g.moveTo(ax - (dir * len) / 2, ay);
        g.lineTo(ax + (dir * len) / 2, ay);
        g.stroke();
        g.beginPath();
        g.moveTo(ax + (dir * len) / 2 + dir * 5, ay);
        g.lineTo(ax + (dir * len) / 2, ay - 4);
        g.lineTo(ax + (dir * len) / 2, ay + 4);
        g.fill();
      }
      fx.draw(g);
      pops.draw(g);
      g.restore();

      // ── HUD (screen space) ──
      drawHud(g, me, riv);
    },
  };

  /** For automated checks. */
  (game as Game & { view: () => unknown }).view = () => ({ phase, beatT, period: 60 / bpm(), offset, level, rounds: [...rounds], stamina });
  let lastCount = 0;
  function setPhase(p: typeof phase) {
    phase = p;
    phaseT = 0;
  }

  function rivalSkill() {
    return Math.min(0.78, 0.15 + level * 0.07);
  }
  function rivalBeat() {
    if (surge) return;
    const r = Math.random();
    const k = rivalSkill();
    const power = r < k ? 1 : r < k + 0.25 ? 0.6 : 0.3;
    // overtime: the longer a round drags on, the harder they dig in
    const overtime = phaseT > 20 ? 1 + (phaseT - 20) * 0.03 : 1;
    applyImpulse(power * (0.7 + level * 0.07) * overtime, -1);
  }

  /** Positive pushes the flag toward the rival's line (good for me). */
  function applyImpulse(power: number, side: -1 | 1) {
    const k = 0.42;
    vel += side === -1 ? -power * k : power * k;
    if (side === 1) myPow += power;
    else rivalPow += power;
  }

  function pull(dt: number, input: Input) {
    const period = 60 / bpm();
    braced = input.held.has('b');
    shownBrace += ((braced ? 1 : 0) - shownBrace) * Math.min(1, dt * 12);
    stamina = clamp(stamina + dt * (braced ? -0.04 : 0.16), 0, 1);

    if ((input.pressed.has('a') || input.pointer.tapped) && !braced) {
      // how far from the nearest beat?
      const off = Math.min(beatT, period - beatT);
      const beatId = beatT < period / 2 ? beatN : beatN + 1;
      const twice = beatId === lastTapBeat;
      lastTapBeat = beatId;
      let power: number;
      let label: string;
      let color: string;
      if (twice) {
        power = 0.15;
        label = 'TOO FAST';
        color = '#ff9a3c';
        stamina -= 0.14;
        streak = 0;
      } else if (off < 0.075) {
        power = 1;
        label = 'PERFECT';
        color = '#7dffb0';
        streak++;
        game.score += 6 + level * 2 + Math.min(streak, 8);
        sfx('hit', 0.9);
      } else if (off < 0.15) {
        power = 0.62;
        label = 'GOOD';
        color = '#ffe066';
        streak = 0;
        game.score += 3 + level;
        sfx('thud', 0.7);
      } else {
        power = 0.25;
        label = 'OFF BEAT';
        color = '#ff6b6b';
        streak = 0;
        stamina -= 0.08;
        sfx('tap', 0.5);
      }
      best = Math.max(best, streak);
      if (stamina < 0.2) power *= 0.5;
      if (roar) power *= 1.8;
      if (streak === 5 && !roar) {
        roar = 2.6;
        streak = 0;
        sfx('crowd');
        sfx('power');
        shake.kick(5);
        pops.add(W / 2 + camX, GROUND - 70, 'TEAM ROAR!', myTeam().color, 13);
        game.score += 25 * level;
      }
      applyImpulse(power, 1);
      lastHaul = t;
      rating = { text: label, color, t: 0 };
      // dust kicked up at my team's feet, and a drag mark
      const fx0 = W / 2 + offset * MARK;
      for (let i = 0; i < PULLERS; i++) fx.burst(fx0 - 50 - i * 24, GROUND + 6, arena().splash, power > 0.6 ? 5 : 2, 40 + power * 50, { g: 120, life: 0.5, up: 30 });
      marks.push({ x: fx0 - 50, life: 1 });
      if (power >= 1) shake.kick(1.5);
    }

    // rival surges: wind up (telegraphed), then a big heave
    nextSurge -= dt;
    if (!surge && nextSurge <= 0) {
      surge = { phase: 'wind', t: 0 };
      sfx('zap', 0.6);
    }
    if (surge) {
      surge.t += dt;
      if (surge.phase === 'wind' && surge.t > Math.max(0.6, 1.05 - level * 0.05)) {
        surge = { phase: 'heave', t: 0 };
        const heave = 2.3 + level * 0.18;
        if (braced) {
          applyImpulse(heave * 0.28, -1); // dug in: only a fraction gets through
          pops.add(W / 2 + camX, GROUND - 60, 'BLOCKED!', '#7dd3fc', 12);
          game.score += 15 * level;
          sfx('clack');
          shake.kick(3);
        } else {
          applyImpulse(heave, -1);
          pops.add(W / 2 + camX, GROUND - 60, 'YANKED!', '#ff6b6b', 12);
          sfx('boom', 0.7);
          shake.kick(7);
          const fx0 = W / 2 + offset * MARK;
          fx.burst(fx0 + 60, GROUND + 4, arena().splash, 14, 90, { g: 140, life: 0.6, up: 40 });
        }
      } else if (surge.phase === 'heave' && surge.t > 0.4) {
        surge = null;
        nextSurge = Math.max(2.6, 6.5 - level * 0.35) + Math.random() * 3;
      }
    }
    if (braced && surge?.phase === 'heave') vel *= 1 - dt * 4; // digging in also stops the drift
    // the flag: damped motion, a gentle pull back toward centre from the rope's elasticity
    vel *= 1 - dt * 1.9;
    offset += vel * dt;
    tension = clamp(0.35 + Math.abs(vel) * 0.8 + (surge ? 0.4 : 0) + (roar ? 0.3 : 0), 0, 1);

    if (offset >= 1) endRound(true);
    else if (offset <= -1) endRound(false);
  }

  function endRound(iWon: boolean) {
    const A = arena();
    rounds[iWon ? 0 : 1]!++;
    setPhase(iWon ? 'won' : 'lost');
    slow = 0.25;
    shake.kick(9);
    sfx('splash');
    sfx(iWon ? 'cheer' : 'lose', 0.8);
    fx.burst(W / 2, GROUND - 8, A.splash, 46, 170, { g: 220, life: 1.1, up: 120, size: 2.6 });
    if (iWon) {
      game.score += 120 * level + Math.round(stamina * 40);
      pops.add(W / 2 + camX, GROUND - 80, `ROUND! +${120 * level}`, '#ffe066', 13);
    }
  }

  function nextRound() {
    slow = 1;
    offset = 0;
    vel = 0;
    surge = null;
    nextSurge = 4 + Math.random() * 3;
    stamina = 1;
    roar = 0;
    if (rounds[0] === 2) {
      level++;
      rounds = [0, 0];
      sfx('level');
      game.score += 200 * (level - 1);
      pops.add(W / 2, GROUND - 90, `Beat them! Next: ${RIVALS[(level - 1) % RIVALS.length]}`, '#fff', 11);
      setPhase('intro');
    } else if (rounds[1] === 2) {
      setPhase('over');
      game.over = true;
    } else setPhase('count');
  }

  /** Where puller i of a team stands, how far they lean, and where their hands hold the rope. */
  function pullerAt(side: -1 | 1, i: number) {
    const fx0 = W / 2 + offset * MARK;
    const lean = side === -1 ? myLean : rivalLean;
    const x = fx0 + side * (50 + i * 24);
    let y = GROUND + 4;
    let fall = 0;
    // the loser's front puller tumbles into the pit
    const losing = (phase === 'won' && side === 1) || (phase === 'lost' && side === -1);
    if (losing && i === 0) {
      fall = Math.min(1, phaseT / 1.2);
      y += fall * 14;
    }
    // hand-over-hand: on a pull, the hands reach forward and haul back
    const haul = side === -1 ? Math.max(0, 1 - (t - lastHaul) * 5) : surge?.phase === 'heave' ? 1 - surge.t / 0.4 : 0;
    return { x, y, fall, lean, hand: handOf(x, y, side, lean, fall, haul) };
  }
  let lastHaul = -9;

  function updateRope(dt: number) {
    const hold = new Map<number, { x: number; y: number }>();
    const step = ROPE_L / (N - 1);
    // each puller grips the rope at the point nearest their reach along it
    const fx0 = W / 2 + offset * MARK;
    for (const side of [-1, 1] as const)
      for (let i = 0; i < PULLERS; i++) {
        const p = pullerAt(side, i);
        const k = Math.round((N - 1) / 2 + (side * (50 + i * 24) - side * 4) / step);
        if (p.fall < 0.6) hold.set(Math.max(1, Math.min(N - 2, k)), p.hand);
      }
    // Verlet: gravity, a little air damping
    const damp = 0.985;
    for (let i = 0; i < N; i++) {
      const q = rope[i]!;
      if (hold.has(i)) continue;
      const vx = (q.x - q.px) * damp;
      const vy = (q.y - q.py) * damp;
      q.px = q.x;
      q.py = q.y;
      q.x += vx;
      q.y += vy + 420 * dt * dt;
    }
    // the rope stretches a touch under tension, and goes slack when nobody heaves
    const rest = step * (1.02 - tension * 0.05);
    for (let it = 0; it < 14; it++) {
      for (const [k, h] of hold) ((rope[k]!.x = h.x), (rope[k]!.y = h.y));
      for (let i = 0; i < N - 1; i++) {
        const a = rope[i]!;
        const b = rope[i + 1]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const diff = (d - rest) / d;
        const aFixed = hold.has(i);
        const bFixed = hold.has(i + 1);
        if (aFixed && bFixed) continue;
        const wa = aFixed ? 0 : bFixed ? 1 : 0.5;
        const wb = bFixed ? 0 : aFixed ? 1 : 0.5;
        a.x += dx * diff * wa;
        a.y += dy * diff * wa;
        b.x -= dx * diff * wb;
        b.y -= dy * diff * wb;
      }
      // the tails lie on the ground
      for (const q of rope) if (q.y > GROUND + 3) q.y = GROUND + 3;
    }
    // a sudden jump in tension twangs the middle
    if (tension - lastTension > 0.12) {
      const m = rope[Math.floor(N / 2)]!;
      m.py += (tension - lastTension) * 10;
    }
    lastTension = tension;
    braid = fx0;
  }
  let lastTension = 0.5;

  /** A braided rope: a dark core, the fibre colour, and twisted strands that slide as the rope moves. */
  function drawRope(g: CanvasRenderingContext2D) {
    const path = () => {
      g.beginPath();
      g.moveTo(rope[0]!.x, rope[0]!.y);
      for (let i = 1; i < N - 1; i++) {
        const a = rope[i]!;
        const b = rope[i + 1]!;
        g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
      g.lineTo(rope[N - 1]!.x, rope[N - 1]!.y);
    };
    g.lineCap = 'round';
    g.lineJoin = 'round';
    path();
    g.strokeStyle = '#6e5130';
    g.lineWidth = 3.6;
    g.stroke();
    g.strokeStyle = tension > 0.8 ? '#e2c08a' : '#cfa86e';
    g.lineWidth = 2.6;
    g.stroke();
    g.strokeStyle = 'rgba(90,60,25,0.75)';
    g.lineWidth = 2.6;
    g.setLineDash([1.4, 2.6]);
    g.lineDashOffset = -braid * 0.9;
    g.stroke();
    g.strokeStyle = 'rgba(255,240,210,0.45)';
    g.lineWidth = 0.7;
    g.setLineDash([2, 2]);
    g.lineDashOffset = -braid * 0.9 + 1;
    path();
    g.stroke();
    g.setLineDash([]);
    // the knot markers, a hand's width each side of the centre
    for (const k of [Math.floor(N / 2) - 5, Math.floor(N / 2) + 5]) {
      const q = rope[k]!;
      g.fillStyle = '#8a1c1c';
      g.fillRect(q.x - 1, q.y - 2.5, 2, 5);
    }
  }

  function drawHud(g: CanvasRenderingContext2D, me: { color: string; mascot: string; name?: string }, riv: { color: string }) {
    // tension bar across the top: where the flag is
    const bw = W * 0.56;
    const bx = (W - bw) / 2;
    g.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(g, bx - 3, 8, bw + 6, 10, 5);
    g.fill();
    const grd = g.createLinearGradient(bx, 0, bx + bw, 0);
    grd.addColorStop(0, me.color);
    grd.addColorStop(0.5, '#ffffff');
    grd.addColorStop(1, riv.color);
    g.fillStyle = grd;
    g.globalAlpha = 0.85;
    roundRect(g, bx, 10, bw, 6, 3);
    g.fill();
    g.globalAlpha = 1;
    const fxp = bx + bw / 2 + clamp(offset, -1, 1) * (bw / 2);
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(fxp, 13, 5, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.4)';
    g.stroke();
    text(g, me.mascot, bx - 16, 13, 10, '#fff', 'center');
    // round pips
    for (let i = 0; i < 2; i++) {
      g.fillStyle = i < rounds[0]! ? me.color : 'rgba(255,255,255,0.25)';
      g.beginPath();
      g.arc(bx + 6 + i * 9, 26, 3, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = i < rounds[1]! ? riv.color : 'rgba(255,255,255,0.25)';
      g.beginPath();
      g.arc(bx + bw - 6 - i * 9, 26, 3, 0, Math.PI * 2);
      g.fill();
    }
    // live team strength: how hard each side is pulling right now
    const sw = bw * 0.36;
    const sy = 32;
    g.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(g, W / 2 - sw - 2, sy - 1, sw * 2 + 4, 6, 3);
    g.fill();
    const mp = clamp(myPow / 3.2, 0, 1);
    const rp = clamp(rivalPow / 3.2, 0, 1);
    g.fillStyle = me.color;
    roundRect(g, W / 2 - sw * mp, sy, sw * mp, 4, 2);
    g.fill();
    g.fillStyle = riv.color;
    roundRect(g, W / 2, sy, sw * rp, 4, 2);
    g.fill();
    g.fillStyle = '#fff';
    g.fillRect(W / 2 - 0.5, sy - 2, 1, 8);
    text(g, 'POWER', W / 2, sy + 11, 5.5, 'rgba(255,255,255,0.7)', 'center');
    if (phase === 'pull') {
      const metres = Math.max(0, (1 - offset) * 4).toFixed(1);
      const theirs = Math.max(0, (1 + offset) * 4).toFixed(1);
      text(g, `${metres} m to win`, bx + bw * 0.25, 26, 6.5, '#ffffff', 'center');
      text(g, `${theirs} m to lose`, bx + bw * 0.75, 26, 6.5, 'rgba(255,255,255,0.7)', 'center');
    }
    text(g, `${game.score}`, W - 10, 13, 10, '#fff', 'right');
    text(g, `LV ${level}`, 10, 13, 9, '#fff', 'left');

    // stamina
    g.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(g, 10, 24, 52, 6, 3);
    g.fill();
    g.fillStyle = stamina < 0.25 ? '#ff6b6b' : '#7dffb0';
    roundRect(g, 10, 24, 52 * stamina, 6, 3);
    g.fill();
    text(g, 'STAMINA', 10, 36, 6, 'rgba(255,255,255,0.75)');

    // the beat ring: the closing circle meets the target ring on the beat
    const cx = W / 2;
    const cy = H - 30;
    const period = 60 / bpm();
    const p = beatT / period; // 0 at the beat
    const closing = 1 - p;
    if (phase === 'pull') {
      g.lineWidth = 2;
      g.strokeStyle = roar ? '#ffd166' : 'rgba(255,255,255,0.9)';
      g.beginPath();
      g.arc(cx, cy, 13, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 0.25 + closing * 0.6;
      g.strokeStyle = roar ? '#ffd166' : me.color;
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(cx, cy, 13 + closing * 26, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
      // flash right on the beat
      if (p < 0.12) {
        g.fillStyle = `rgba(255,255,255,${0.35 * (1 - p / 0.12)})`;
        g.beginPath();
        g.arc(cx, cy, 13, 0, Math.PI * 2);
        g.fill();
      }
      text(g, braced ? '⛨' : 'PULL', cx, cy, braced ? 11 : 7, '#fff', 'center');
      if (streak > 1) text(g, `${streak}× streak`, cx, cy + 20, 7, '#ffe066', 'center');
    }
    if (rating && rating.t < 0.6) {
      g.globalAlpha = 1 - rating.t / 0.6;
      text(g, rating.text, cx, cy - 46 - rating.t * 14, 11 + (1 - rating.t) * 2, rating.color, 'center');
      g.globalAlpha = 1;
    }
    if (phase === 'pull' && phaseT > 20) text(g, 'OVERTIME', W / 2, 36, 8, '#ff8a3c', 'center');
    // surge warning
    if (surge?.phase === 'wind') {
      const blink = Math.sin(t * 30) > 0;
      g.fillStyle = blink ? 'rgba(255,60,60,0.9)' : 'rgba(255,60,60,0.5)';
      roundRect(g, W / 2 - 62, 40, 124, 18, 9);
      g.fill();
      text(g, '⚠ THEY HEAVE · HOLD BRACE', W / 2, 49, 7.5, '#fff', 'center');
      // red vignette on their side
      const v = g.createLinearGradient(W, 0, W * 0.6, 0);
      v.addColorStop(0, 'rgba(255,0,0,0.25)');
      v.addColorStop(1, 'rgba(255,0,0,0)');
      g.fillStyle = v;
      g.fillRect(W * 0.6, 0, W * 0.4, H);
    }
    if (shownBrace > 0.05) {
      g.strokeStyle = `rgba(125,211,252,${shownBrace * 0.7})`;
      g.lineWidth = 3;
      g.strokeRect(2, 2, W - 4, H - 4);
    }
    if (roar) {
      g.fillStyle = `rgba(255,209,102,${0.12 + Math.sin(t * 20) * 0.05})`;
      g.fillRect(0, 0, W, H);
    }
    // phase overlays
    if (phase === 'intro') {
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(0, H / 2 - 26, W, 52);
      text(g, `LEVEL ${level}`, W / 2, H / 2 - 10, 9, '#ffe066', 'center');
      text(g, `vs ${RIVALS[(level - 1) % RIVALS.length]}`, W / 2, H / 2 + 6, 13, '#fff', 'center');
    } else if (phase === 'count') {
      const n = 3 - Math.floor(phaseT);
      const f = phaseT % 1;
      g.globalAlpha = 1 - f * 0.6;
      text(g, n > 0 ? String(n) : '', W / 2, H / 2 - 10, 30 + f * 14, '#fff', 'center');
      g.globalAlpha = 1;
      text(g, 'Tap PULL as the ring closes · hold BRACE when they heave', W / 2, H / 2 - 44, 7.5, 'rgba(255,255,255,0.9)', 'center');
    } else if (phase === 'won' || phase === 'lost') {
      text(g, phase === 'won' ? 'ROUND WON!' : 'ROUND LOST', W / 2, H / 2 - 30, 18, phase === 'won' ? '#ffe066' : '#ff8a8a', 'center');
    }
  }

  return game;
};

function shadeHex(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `rgb(${r},${g},${b})`;
}

/** One puller: leaning back against the rope, legs braced, feet digging in. */
/** The angle a puller leans at (away from the centre), and where their hands are in the world. */
const leanAngle = (side: -1 | 1, lean: number, fall: number) => side * -1 * (0.25 + lean * 0.45) + fall * side * -1.6;
function handOf(x: number, y: number, side: -1 | 1, lean: number, fall: number, haul: number) {
  const ang = leanAngle(side, lean, fall);
  // torso pivot, then the hands out in front (toward the centre) at chest height, reaching on a haul
  const tx = x + Math.sin(ang) * -10;
  const ty = y - 12;
  const hx = -side * (8 + haul * 4);
  const hy = -9 - lean * 1.5;
  return { x: tx + Math.cos(ang) * hx - Math.sin(ang) * hy, y: ty + Math.sin(ang) * hx + Math.cos(ang) * hy };
}

function drawPuller(g: CanvasRenderingContext2D, x: number, y: number, side: -1 | 1, col: { color: string; dark: string; mascot: string }, lean: number, phase: number, fall: number, glow: boolean, hand: { x: number; y: number }) {
  g.save();
  g.translate(x, y);
  // lean away from the centre: my team (left, side −1) leans left
  const ang = leanAngle(side, lean, fall);
  // feet dig in: a little mound of dirt in front of the boots when the lean is hard
  if (lean > 0.4 && fall === 0) {
    g.fillStyle = 'rgba(80,55,30,0.45)';
    g.beginPath();
    g.ellipse(-side * 7, 1, 3 + lean * 2, 1.6, 0, Math.PI, 0);
    g.fill();
  }
  // shadow
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.beginPath();
  g.ellipse(0, 2, 9, 2.5, 0, 0, Math.PI * 2);
  g.fill();
  // legs (braced, pumping a little)
  const step = Math.sin(phase) * 2;
  g.strokeStyle = '#2b2b33';
  g.lineWidth = 3;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-side * 5 + step, 0);
  g.lineTo(Math.sin(ang) * -10, -12);
  g.moveTo(side * 3 - step, 0);
  g.lineTo(Math.sin(ang) * -10, -12);
  g.stroke();
  // torso
  g.save();
  g.translate(Math.sin(ang) * -10, -12);
  g.rotate(ang);
  if (glow) {
    g.shadowColor = '#ffd166';
    g.shadowBlur = 10;
  }
  const body = g.createLinearGradient(-5, -16, 5, 0);
  body.addColorStop(0, col.color);
  body.addColorStop(1, col.dark);
  g.fillStyle = body;
  roundRect(g, -5, -17, 10, 17, 4);
  g.fill();
  g.shadowBlur = 0;
  // number stripe
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.fillRect(-5, -10, 10, 1.6);
  // head
  g.fillStyle = '#f1c27d';
  g.beginPath();
  g.arc(0, -21, 4.4, 0, Math.PI * 2);
  g.fill();
  // headband
  g.fillStyle = col.color;
  g.fillRect(-4.4, -23.5, 8.8, 1.8);
  // gritted face: eyes squint toward the rope
  g.fillStyle = '#2b2b33';
  g.fillRect(side * 1.4 - 0.6, -21.6, 1.6, 0.9);
  g.restore();
  g.restore();
  // arms from the shoulder to where the hands grip the rope (world space, so they meet the rope exactly)
  const sx = x + Math.sin(ang) * -10 - Math.sin(ang) * -13;
  const sy = y - 12 + Math.cos(ang) * -13;
  g.strokeStyle = '#f1c27d';
  g.lineWidth = 2.4;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(sx, sy);
  g.lineTo(hand.x, hand.y);
  g.stroke();
  g.fillStyle = '#e0ad6a';
  g.beginPath();
  g.arc(hand.x, hand.y, 1.7, 0, Math.PI * 2);
  g.fill();
}
