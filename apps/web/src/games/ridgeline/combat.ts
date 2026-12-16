import { RADIUS, los, move, path, raycast, type MapDef, type V3 } from './world';

/**
 * Ridgeline combat: fighters, the four weapons and how they handle, hit-scan shots against bodies and
 * heads, and the computer players. Pure (no drawing), so it runs the same in a test as in the game.
 */
export type WeaponId = 'rifle' | 'sniper' | 'shotgun' | 'pistol';
export interface Weapon {
  id: WeaponId;
  name: string;
  cls: string;
  dmg: number;
  head: number;
  /** Seconds between shots. */
  interval: number;
  mag: number;
  reserve: number;
  /** Seconds to reload the magazine (shotgun: per shell). */
  reload: number;
  perShell?: boolean;
  pellets: number;
  /** Cone half-angle (radians): hip fire, aimed. */
  spread: number;
  adsSpread: number;
  /** Extra spread per shot while firing (recovers). */
  bloom: number;
  /** Camera kick per shot (radians). */
  recoil: number;
  /** Full damage up to range[0], falling to minDmg × at range[1]. */
  range: [number, number];
  minDmg: number;
  zoom: number;
  auto: boolean;
  /** Movement speed while holding it. */
  speed: number;
  /** Seconds to raise it after a swap. */
  draw: number;
  sound: 'rifle' | 'sniper' | 'shotgun' | 'pistol';
}
export const WEAPONS: Record<WeaponId, Weapon> = {
  rifle: { id: 'rifle', name: 'VK-7 Carbine', cls: 'Medium range', dmg: 21, head: 2, interval: 0.1, mag: 30, reserve: 120, reload: 2.1, pellets: 1, spread: 0.028, adsSpread: 0.004, bloom: 0.006, recoil: 0.011, range: [28, 70], minDmg: 0.6, zoom: 1.45, auto: true, speed: 0.95, draw: 0.45, sound: 'rifle' },
  sniper: { id: 'sniper', name: 'Longbow .338', cls: 'Long range', dmg: 92, head: 2.4, interval: 1.35, mag: 5, reserve: 20, reload: 3.0, pellets: 1, spread: 0.09, adsSpread: 0, bloom: 0.04, recoil: 0.07, range: [90, 160], minDmg: 0.8, zoom: 4.2, auto: false, speed: 0.86, draw: 0.75, sound: 'sniper' },
  shotgun: { id: 'shotgun', name: 'Breacher 12', cls: 'Short range', dmg: 13, head: 1.5, interval: 0.85, mag: 6, reserve: 24, reload: 0.48, perShell: true, pellets: 9, spread: 0.075, adsSpread: 0.055, bloom: 0, recoil: 0.05, range: [7, 22], minDmg: 0.15, zoom: 1.15, auto: false, speed: 0.98, draw: 0.5, sound: 'shotgun' },
  pistol: { id: 'pistol', name: 'P9 Sidearm', cls: 'Sidearm', dmg: 18, head: 1.9, interval: 0.2, mag: 12, reserve: 48, reload: 1.4, pellets: 1, spread: 0.022, adsSpread: 0.008, bloom: 0.01, recoil: 0.02, range: [18, 45], minDmg: 0.55, zoom: 1.25, auto: false, speed: 1.05, draw: 0.3, sound: 'pistol' },
};
export const PRIMARIES: WeaponId[] = ['rifle', 'sniper', 'shotgun'];

export const EYE = 1.62;
export const CROUCH_EYE = 1.1;
export const HP = 100;

export interface Fighter {
  i: number;
  team: 0 | 1;
  name: string;
  bot: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  crouch: boolean;
  ads: boolean;
  /** Carried weapons: two primaries and the sidearm. */
  slots: WeaponId[];
  slot: number;
  ammo: { mag: number; reserve: number }[];
  /** Counting down: reloading, raising a weapon after a swap, the next shot, healing. */
  reloadT: number;
  drawT: number;
  fireT: number;
  healT: number;
  medkits: number;
  bloom: number;
  kills: number;
  deaths: number;
  dmg: number;
  /** Walk cycle, for the legs. */
  stride: number;
}

export function newFighter(i: number, team: 0 | 1, name: string, bot: boolean, slots: WeaponId[]): Fighter {
  return {
    i, team, name, bot, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: true, yaw: 0, pitch: 0, hp: HP, alive: true, crouch: false, ads: false,
    slots, slot: 0, ammo: slots.map((w) => ({ mag: WEAPONS[w].mag, reserve: WEAPONS[w].reserve })),
    reloadT: 0, drawT: 0, fireT: 0, healT: 0, medkits: 2, bloom: 0, kills: 0, deaths: 0, dmg: 0, stride: 0,
  };
}
export const weaponOf = (f: Fighter) => WEAPONS[f.slots[f.slot]!];
export const eye = (f: Fighter): V3 => [f.x, f.y + (f.crouch ? CROUCH_EYE : EYE), f.z];
export const forward = (yaw: number, pitch: number): V3 => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

/** Put a fighter back at a spawn point, fully loaded. */
export function respawn(f: Fighter, at: V3, faceX: number) {
  Object.assign(f, { x: at[0], y: at[1], z: at[2], vx: 0, vy: 0, vz: 0, hp: HP, alive: true, crouch: false, ads: false, reloadT: 0, drawT: 0, fireT: 0, healT: 0, medkits: 2, bloom: 0, slot: 0 });
  f.ammo = f.slots.map((w) => ({ mag: WEAPONS[w].mag, reserve: WEAPONS[w].reserve }));
  f.yaw = faceX > 0 ? -Math.PI / 2 : Math.PI / 2;
  f.pitch = 0;
}

export interface MoveInput {
  /** Wanted direction relative to facing: forward and right, −1..1. */
  fwd: number;
  right: number;
  jump: boolean;
  crouch: boolean;
  sprint: boolean;
}
/** One movement step for a fighter. */
export function stepFighter(map: MapDef, f: Fighter, inp: MoveInput, dt: number) {
  if (!f.alive) return;
  f.crouch = inp.crouch;
  const w = weaponOf(f);
  let speed = 5.2 * w.speed * (f.crouch ? 0.5 : 1) * (f.ads ? 0.55 : 1) * (f.healT > 0 ? 0.5 : 1);
  if (inp.sprint && !f.ads && !f.crouch && inp.fwd > 0.5) speed *= 1.35;
  const len = Math.hypot(inp.fwd, inp.right);
  const fx = len > 1 ? inp.fwd / len : inp.fwd;
  const rx = len > 1 ? inp.right / len : inp.right;
  const s = Math.sin(f.yaw);
  const c = Math.cos(f.yaw);
  const wantX = (-s * fx + c * rx) * speed;
  const wantZ = (-c * fx - s * rx) * speed;
  const k = f.onGround ? 12 : 2.5; // grip on the ground, little control in the air
  f.vx += (wantX - f.vx) * Math.min(1, k * dt);
  f.vz += (wantZ - f.vz) * Math.min(1, k * dt);
  if (inp.jump && f.onGround && !f.crouch) ((f.vy = 6.4), (f.onGround = false));
  move(map, f, f.crouch ? 1.2 : 1.8, dt);
  f.stride += Math.hypot(f.vx, f.vz) * dt * 1.6;
}

/** Timers: reload, swap, heal. Returns events for sounds. */
export function tickFighter(f: Fighter, dt: number): ('reloaded' | 'healed' | 'shell')[] {
  const ev: ('reloaded' | 'healed' | 'shell')[] = [];
  if (!f.alive) return ev;
  f.fireT = Math.max(0, f.fireT - dt);
  f.drawT = Math.max(0, f.drawT - dt);
  f.bloom = Math.max(0, f.bloom - dt * 0.12);
  const w = weaponOf(f);
  const a = f.ammo[f.slot]!;
  if (f.reloadT > 0) {
    f.reloadT -= dt;
    if (f.reloadT <= 0) {
      if (w.perShell) {
        if (a.reserve > 0 && a.mag < w.mag) ((a.mag++), a.reserve--, ev.push('shell'));
        if (a.reserve > 0 && a.mag < w.mag) f.reloadT = w.reload;
        else ((f.reloadT = 0), ev.push('reloaded'));
      } else {
        const n = Math.min(w.mag - a.mag, a.reserve);
        a.mag += n;
        a.reserve -= n;
        f.reloadT = 0;
        ev.push('reloaded');
      }
    }
  }
  if (f.healT > 0) {
    f.healT -= dt;
    f.hp = Math.min(HP, f.hp + dt * (55 / 3));
    if (f.healT <= 0) ((f.healT = 0), ev.push('healed'));
  }
  return ev;
}

export function startReload(f: Fighter) {
  const w = weaponOf(f);
  const a = f.ammo[f.slot]!;
  if (f.reloadT > 0 || a.mag >= w.mag || a.reserve <= 0 || !f.alive) return false;
  f.reloadT = w.reload + (w.perShell ? 0.25 : 0);
  f.ads = false;
  return true;
}
export function swapTo(f: Fighter, slot: number) {
  if (slot === f.slot || !f.slots[slot] || !f.alive) return false;
  f.slot = slot;
  f.reloadT = 0;
  f.drawT = weaponOf(f).draw;
  f.ads = false;
  return true;
}
export function startHeal(f: Fighter) {
  if (f.medkits <= 0 || f.hp >= HP || f.healT > 0 || !f.alive) return false;
  f.medkits--;
  f.healT = 3;
  f.reloadT = 0;
  f.ads = false;
  return true;
}

export interface Shot {
  from: number;
  w: WeaponId;
  o: V3;
  /** One direction per pellet. */
  dirs: V3[];
}
/** Fires if the weapon is ready. Spread grows with movement, jumping and sustained fire; aiming tightens it. */
export function fire(f: Fighter, rand: () => number): Shot | null {
  if (!f.alive || f.fireT > 0 || f.drawT > 0 || f.healT > 0) return null;
  const w = weaponOf(f);
  const a = f.ammo[f.slot]!;
  if (f.reloadT > 0 && !(w.perShell && a.mag > 0)) return null;
  if (a.mag <= 0) return null;
  if (f.reloadT > 0) f.reloadT = 0; // a shotgun can fire mid-reload
  a.mag--;
  f.fireT = w.interval;
  const moving = Math.hypot(f.vx, f.vz) / 5;
  const base = f.ads ? w.adsSpread : w.spread;
  const spread = base * (1 + moving * (f.ads ? 1.5 : 0.8) + (f.onGround ? 0 : 2) - (f.crouch ? 0.3 : 0)) + f.bloom;
  f.bloom = Math.min(0.06, f.bloom + w.bloom);
  const dirs: V3[] = [];
  for (let p = 0; p < w.pellets; p++) {
    const r = Math.sqrt(rand()) * spread;
    const th = rand() * Math.PI * 2;
    dirs.push(forward(f.yaw + Math.cos(th) * r, f.pitch + Math.sin(th) * r));
  }
  return { from: f.i, w: w.id, o: eye(f), dirs };
}

export interface Hit {
  to: number;
  dmg: number;
  head: boolean;
  at: V3;
}
export interface Impact {
  at: V3;
  n: V3;
}
/** Where a shot's pellets end: on bodies (with damage and falloff) or on the map. */
export function resolve(map: MapDef, fighters: Fighter[], shot: Shot): { hits: Hit[]; impacts: Impact[]; ends: V3[] } {
  const w = WEAPONS[shot.w];
  const shooter = fighters[shot.from]!;
  const byTarget = new Map<number, Hit>();
  const impacts: Impact[] = [];
  const ends: V3[] = [];
  for (const d of shot.dirs) {
    const wall = raycast(map, shot.o, d, 200);
    let best = wall ? wall.t : 200;
    let hit: { f: Fighter; head: boolean } | null = null;
    for (const f of fighters) {
      if (!f.alive || f.i === shot.from || f.team === shooter.team) continue;
      const top = f.y + (f.crouch ? 1.25 : 1.8);
      const headY = top - 0.17;
      // head: sphere
      const t1 = sphere(shot.o, d, [f.x, headY, f.z], 0.17);
      if (t1 !== null && t1 < best) ((best = t1), (hit = { f, head: true }));
      // body: an upright box below the head
      const t2 = boxT(shot.o, d, [f.x - RADIUS, f.y, f.z - RADIUS], [f.x + RADIUS, headY - 0.13, f.z + RADIUS]);
      if (t2 !== null && t2 < best) ((best = t2), (hit = { f, head: false }));
    }
    const at: V3 = [shot.o[0] + d[0] * best, shot.o[1] + d[1] * best, shot.o[2] + d[2] * best];
    ends.push(at);
    if (hit) {
      const fall = best <= w.range[0] ? 1 : best >= w.range[1] ? w.minDmg : 1 - ((best - w.range[0]) / (w.range[1] - w.range[0])) * (1 - w.minDmg);
      const dmg = w.dmg * fall * (hit.head ? w.head : 1);
      const prev = byTarget.get(hit.f.i);
      if (prev) ((prev.dmg += dmg), (prev.head ||= hit.head));
      else byTarget.set(hit.f.i, { to: hit.f.i, dmg, head: hit.head, at });
    } else if (wall) impacts.push({ at, n: wall.n });
  }
  return { hits: [...byTarget.values()].map((h) => ({ ...h, dmg: Math.round(h.dmg) })), impacts, ends };
}
function sphere(o: V3, d: V3, c: V3, r: number) {
  const ox = o[0] - c[0], oy = o[1] - c[1], oz = o[2] - c[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2];
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : null;
}
function boxT(o: V3, d: V3, mn: V3, mx: V3) {
  let t0 = 0;
  let t1 = 1e9;
  for (let a = 0; a < 3; a++) {
    const inv = 1 / (d[a] || 1e-12);
    let tn = (mn[a]! - o[a]!) * inv;
    let tf = (mx[a]! - o[a]!) * inv;
    if (tn > tf) [tn, tf] = [tf, tn];
    t0 = Math.max(t0, tn);
    t1 = Math.min(t1, tf);
    if (t0 > t1) return null;
  }
  return t0 > 0 ? t0 : null;
}

/** Applies damage; returns true if it killed. */
export function damage(f: Fighter, dmg: number) {
  if (!f.alive) return false;
  f.hp -= dmg;
  f.healT = 0;
  if (f.hp <= 0) {
    f.hp = 0;
    f.alive = false;
    f.deaths++;
    return true;
  }
  return false;
}

// ---------- computer players ----------

export interface BotBrain {
  path: V3[] | null;
  repath: number;
  target: number;
  /** Seconds the current target has been in sight (aim settles over time). */
  seen: number;
  /** Aim error that shrinks as they track. */
  errYaw: number;
  errPitch: number;
  strafe: number;
  strafeT: number;
  goal: V3 | null;
  lastSeen: V3 | null;
  hold: number;
}
export const newBrain = (): BotBrain => ({ path: null, repath: 0, target: -1, seen: 0, errYaw: 0, errPitch: 0, strafe: 1, strafeT: 0, goal: null, lastSeen: null, hold: 0 });

/**
 * One think for a computer player: pick a target it can see, turn toward it with a human delay and
 * wobble, choose the right weapon for the range, keep moving between cover points, reload and heal
 * when safe. `skill` 1–3. Returns the move input and whether to pull the trigger.
 */
export function think(map: MapDef, fighters: Fighter[], f: Fighter, b: BotBrain, dt: number, skill: number, rand: () => number): { inp: MoveInput; fire: boolean } {
  const inp: MoveInput = { fwd: 0, right: 0, jump: false, crouch: false, sprint: false };
  if (!f.alive) return { inp, fire: false };
  const me = eye(f);
  // the nearest visible enemy
  let tgt: Fighter | null = null;
  let td = Infinity;
  for (const o of fighters) {
    if (!o.alive || o.team === f.team) continue;
    const d = Math.hypot(o.x - f.x, o.z - f.z);
    if (d > 120 || d > td) continue;
    // a bot only notices what is roughly in front of it, unless it is close or shooting
    const ang = Math.atan2(-(o.x - f.x), -(o.z - f.z));
    const off = Math.abs(((ang - f.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (off > 1.6 && d > 12) continue;
    if (!los(map, me, [o.x, o.y + (o.crouch ? 1.0 : 1.4), o.z])) continue;
    tgt = o;
    td = d;
  }
  if (tgt && tgt.i !== b.target) {
    b.target = tgt.i;
    b.seen = 0;
    const e = (0.25 + rand() * 0.25) / skill;
    b.errYaw = (rand() < 0.5 ? -1 : 1) * e;
    b.errPitch = (rand() - 0.5) * e * 0.6;
  }
  if (!tgt) b.target = -1;

  // weapon choice for the range
  const want = (d: number) => {
    const has = (w: WeaponId) => f.slots.indexOf(w);
    const pick = d > 40 ? has('sniper') : d < 12 ? has('shotgun') : has('rifle');
    const fallback = f.slots.findIndex((w, i) => i < 2 && WEAPONS[w].id !== 'sniper');
    const s = pick >= 0 ? pick : d > 40 && has('rifle') >= 0 ? has('rifle') : fallback >= 0 ? fallback : 0;
    return f.ammo[s]!.mag + f.ammo[s]!.reserve > 0 ? s : 2;
  };

  let shoot = false;
  if (tgt) {
    b.lastSeen = [tgt.x, tgt.y, tgt.z];
    b.seen += dt;
    const s = want(td);
    if (s !== f.slot && f.reloadT <= 0 && b.seen < 0.4) swapTo(f, s);
    // aim: the true angles plus an error that decays (faster for better bots)
    const aimY = tgt.y + (tgt.crouch ? 0.95 : 1.35) + (skill >= 3 && rand() < 0.3 ? 0.3 : 0);
    const dx = tgt.x - me[0];
    const dy = aimY - me[1];
    const dz = tgt.z - me[2];
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    const decay = Math.exp(-dt * (1.2 + skill * 1.1));
    b.errYaw *= decay;
    b.errPitch *= decay;
    const wob = (0.02 / skill) * Math.sin(b.seen * 7 + f.i);
    const wantYaw = yaw + b.errYaw + wob;
    const wantPitch = pitch + b.errPitch;
    const dyaw = ((wantYaw - f.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const turn = (2.2 + skill * 1.6) * dt;
    f.yaw += Math.max(-turn, Math.min(turn, dyaw));
    f.pitch += Math.max(-turn, Math.min(turn, wantPitch - f.pitch));
    const w = weaponOf(f);
    f.ads = w.id === 'sniper' ? b.seen > 0.5 : td > 15 && b.seen > 0.3;
    const onTarget = Math.abs(dyaw) < 0.05 + 0.6 / Math.max(4, td) && b.seen > 0.35 / skill;
    shoot = onTarget && (w.auto || f.fireT <= 0) && rand() < (w.auto ? 0.9 : 0.6);
    if (w.id === 'sniper' && !f.ads) shoot = false;
    if (f.ammo[f.slot]!.mag === 0) (startReload(f) || swapTo(f, 2), (shoot = false));
    // strafe while fighting, crouch behind cover at range
    b.strafeT -= dt;
    if (b.strafeT <= 0) ((b.strafe = rand() < 0.5 ? -1 : 1), (b.strafeT = 0.6 + rand() * 1.2));
    inp.right = w.id === 'sniper' && f.ads ? 0 : b.strafe * 0.8;
    inp.crouch = td > 25 && w.id !== 'shotgun' && rand() < 0.02 ? !f.crouch : f.crouch && td > 25;
    if (w.id === 'shotgun' && td > 8) inp.fwd = 1;
    b.path = null;
  } else {
    b.seen = 0;
    f.ads = false;
    f.crouch = false;
    // safe moment: reload, heal
    const a = f.ammo[f.slot]!;
    if (a.mag < weaponOf(f).mag * 0.5) startReload(f);
    if (f.hp < 55 && f.medkits > 0 && f.healT <= 0) startHeal(f);
    if (f.healT > 0) return { inp, fire: false };
    // go somewhere: where an enemy was last seen, else toward the nearest living enemy, else the middle
    b.repath -= dt;
    if (!b.path || b.repath <= 0 || !b.path.length) {
      b.repath = 1.5 + rand();
      let goal: V3 | null = b.lastSeen;
      if (!goal || Math.hypot(goal[0] - f.x, goal[2] - f.z) < 3) {
        b.lastSeen = null;
        let nd = Infinity;
        for (const o of fighters)
          if (o.alive && o.team !== f.team) {
            const d = Math.hypot(o.x - f.x, o.z - f.z);
            if (d < nd) ((nd = d), (goal = [o.x + (rand() - 0.5) * 10, 0, o.z + (rand() - 0.5) * 10]));
          }
      }
      b.goal = goal ?? [0, 0, 0];
      b.path = path(map, [f.x, 0, f.z], b.goal);
    }
    const next = b.path?.[0];
    if (next) {
      if (Math.hypot(next[0] - f.x, next[2] - f.z) < 1.2) b.path!.shift();
      const yaw = Math.atan2(-(next[0] - f.x), -(next[2] - f.z));
      const dyaw = ((yaw - f.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      f.yaw += Math.max(-4 * dt, Math.min(4 * dt, dyaw));
      f.pitch *= 1 - Math.min(1, dt * 3);
      inp.fwd = Math.abs(dyaw) < 1 ? 1 : 0.3;
      inp.sprint = Math.abs(dyaw) < 0.3;
      // stuck against something low? hop
      if (Math.hypot(f.vx, f.vz) < 0.5 && inp.fwd > 0.5 && rand() < dt * 2) inp.jump = true;
    }
    // swap back to a primary that has ammo while walking
    if (f.slot === 2) {
      const s = f.ammo.findIndex((x, i) => i < 2 && x.mag + x.reserve > 0);
      if (s >= 0) swapTo(f, s);
    }
  }
  return { inp, fire: shoot };
}
