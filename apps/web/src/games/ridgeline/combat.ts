import { RADIUS, los, move, path, raycast, type Box, type MapDef, type V3 } from './world';

/**
 * Ridgeline combat: fighters, the four weapons and how they handle, stances (stand, crouch, prone),
 * armour, knock-downs and revives, grenades and deployable shield walls, hit-scan shots against bodies and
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
  rifle: { id: 'rifle', name: 'VK-7 Carbine', cls: 'Medium range', dmg: 24, head: 2, interval: 0.1, mag: 30, reserve: 120, reload: 2.0, pellets: 1, spread: 0.02, adsSpread: 0.004, bloom: 0.005, recoil: 0.009, range: [30, 75], minDmg: 0.6, zoom: 1.5, auto: true, speed: 0.95, draw: 0.4, sound: 'rifle' },
  sniper: { id: 'sniper', name: 'Longbow .338', cls: 'Long range', dmg: 105, head: 2.4, interval: 1.3, mag: 5, reserve: 20, reload: 2.8, pellets: 1, spread: 0.09, adsSpread: 0, bloom: 0.04, recoil: 0.06, range: [90, 160], minDmg: 0.8, zoom: 4.2, auto: false, speed: 0.86, draw: 0.7, sound: 'sniper' },
  shotgun: { id: 'shotgun', name: 'Breacher 12', cls: 'Short range', dmg: 16, head: 1.5, interval: 0.8, mag: 6, reserve: 24, reload: 0.45, perShell: true, pellets: 9, spread: 0.07, adsSpread: 0.05, bloom: 0, recoil: 0.05, range: [7, 22], minDmg: 0.15, zoom: 1.15, auto: false, speed: 0.98, draw: 0.45, sound: 'shotgun' },
  pistol: { id: 'pistol', name: 'P9 Sidearm', cls: 'Sidearm', dmg: 22, head: 1.9, interval: 0.18, mag: 12, reserve: 48, reload: 1.3, pellets: 1, spread: 0.018, adsSpread: 0.007, bloom: 0.01, recoil: 0.02, range: [18, 45], minDmg: 0.55, zoom: 1.25, auto: false, speed: 1.05, draw: 0.25, sound: 'pistol' },
};
export const PRIMARIES: WeaponId[] = ['rifle', 'sniper', 'shotgun'];

export const EYE = 1.62;
export const CROUCH_EYE = 1.1;
export const PRONE_EYE = 0.42;
export const HP = 200;
/** A vest soaks part of every body hit until it is used up; a helmet takes the edge off headshots. */
export const ARMOR = 100;
const VEST_SHARE = 0.4;
const HELMET_CUT = 0.3;
/** Knocked down: this much "bleed" to lose before dying; it drains on its own too. */
export const BLEED = 100;
const BLEED_RATE = 5;
export const REVIVE_TIME = 4;
export const REVIVE_HP = 40;
export const REVIVE_REACH = 1.9;
export const HEAL_TIME = 3;
export const HEAL_HP = 80;

export type Stance = 'stand' | 'crouch' | 'prone';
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
  armor: number;
  helmet: boolean;
  /** Still in the round (standing, or knocked down and waiting for a revive). */
  alive: boolean;
  /** Knocked down: crawls, can't shoot, a teammate can revive. */
  down: boolean;
  bleed: number;
  knockBy: number;
  crouch: boolean;
  prone: boolean;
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
  /** Seconds spent reviving a teammate (counts up). */
  reviveT: number;
  medkits: number;
  grenades: number;
  walls: number;
  bloom: number;
  kills: number;
  knocks: number;
  deaths: number;
  dmg: number;
  /** Walk cycle, for the legs. */
  stride: number;
}

export function newFighter(i: number, team: 0 | 1, name: string, bot: boolean, slots: WeaponId[]): Fighter {
  const f = { i, team, name, bot, slots, kills: 0, knocks: 0, deaths: 0, dmg: 0 } as Fighter;
  respawn(f, [0, 0, 0], 1);
  return f;
}
export const weaponOf = (f: Fighter) => WEAPONS[f.slots[f.slot]!];
export const stanceOf = (f: Fighter): Stance => (f.prone || f.down ? 'prone' : f.crouch ? 'crouch' : 'stand');
export const eyeHeight = (f: Fighter) => (f.prone || f.down ? PRONE_EYE : f.crouch ? CROUCH_EYE : EYE);
export const eye = (f: Fighter): V3 => [f.x, f.y + eyeHeight(f), f.z];
export const forward = (yaw: number, pitch: number): V3 => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
/** Standing: can move, shoot and use gear (not knocked down). */
export const standing = (f: Fighter) => f.alive && !f.down;

/** Put a fighter back at a spawn point, fully loaded. */
export function respawn(f: Fighter, at: V3, faceX: number) {
  Object.assign(f, {
    x: at[0], y: at[1], z: at[2], vx: 0, vy: 0, vz: 0, onGround: true, hp: HP, armor: ARMOR, helmet: true, alive: true, down: false, bleed: 0, knockBy: -1,
    crouch: false, prone: false, ads: false, reloadT: 0, drawT: 0, fireT: 0, healT: 0, reviveT: 0, medkits: 2, grenades: 2, walls: 3, bloom: 0, slot: 0, stride: 0,
  });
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
  prone: boolean;
  sprint: boolean;
}
export const noInput = (): MoveInput => ({ fwd: 0, right: 0, jump: false, crouch: false, prone: false, sprint: false });

/** Movement: quick to get going and to stop (an arcade shooter's snappy feel), slower crouched, a crawl prone. */
export const RUN = 5.9;
export const SPRINT = 1.3;
export function stepFighter(map: MapDef, f: Fighter, inp: MoveInput, dt: number) {
  if (!f.alive) return;
  if (f.down) {
    f.crouch = false;
    f.prone = false;
    f.ads = false;
  } else {
    f.prone = inp.prone && f.onGround;
    f.crouch = inp.crouch && !f.prone;
  }
  const w = weaponOf(f);
  let speed = RUN * w.speed * (f.down ? 0.17 : f.prone ? 0.24 : f.crouch ? 0.52 : 1) * (f.ads ? 0.6 : 1) * (f.healT > 0 || f.reviveT > 0 ? 0.45 : 1);
  if (inp.sprint && !f.ads && !f.crouch && !f.prone && !f.down && inp.fwd > 0.5) speed *= SPRINT;
  const len = Math.hypot(inp.fwd, inp.right);
  const fx = len > 1 ? inp.fwd / len : inp.fwd;
  const rx = len > 1 ? inp.right / len : inp.right;
  const s = Math.sin(f.yaw);
  const c = Math.cos(f.yaw);
  const wantX = (-s * fx + c * rx) * speed;
  const wantZ = (-c * fx - s * rx) * speed;
  const k = f.onGround ? 16 : 2.8; // grip on the ground, a little control in the air
  f.vx += (wantX - f.vx) * Math.min(1, k * dt);
  f.vz += (wantZ - f.vz) * Math.min(1, k * dt);
  if (inp.jump && f.onGround && !f.crouch && !f.prone && !f.down) ((f.vy = 6.6), (f.onGround = false));
  move(map, f, f.prone || f.down ? 0.6 : f.crouch ? 1.2 : 1.8, dt);
  f.stride += Math.hypot(f.vx, f.vz) * dt * (f.prone || f.down ? 3 : 1.6);
}

export type FighterEvent = 'reloaded' | 'healed' | 'shell' | 'bled';
/** Timers: reload, swap, heal, bleeding out. Returns events for sounds and rules. */
export function tickFighter(f: Fighter, dt: number): FighterEvent[] {
  const ev: FighterEvent[] = [];
  if (!f.alive) return ev;
  if (f.down) {
    f.bleed -= BLEED_RATE * dt;
    if (f.bleed <= 0) ev.push('bled');
    return ev;
  }
  f.fireT = Math.max(0, f.fireT - dt);
  f.drawT = Math.max(0, f.drawT - dt);
  f.bloom = Math.max(0, f.bloom - dt * 0.14);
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
    f.hp = Math.min(HP, f.hp + dt * (HEAL_HP / HEAL_TIME));
    if (f.healT <= 0) ((f.healT = 0), ev.push('healed'));
  }
  return ev;
}

export function startReload(f: Fighter) {
  const w = weaponOf(f);
  const a = f.ammo[f.slot]!;
  if (f.reloadT > 0 || a.mag >= w.mag || a.reserve <= 0 || !standing(f)) return false;
  f.reloadT = w.reload + (w.perShell ? 0.25 : 0);
  return true;
}
export function swapTo(f: Fighter, slot: number) {
  if (slot === f.slot || !f.slots[slot] || !standing(f)) return false;
  f.slot = slot;
  f.reloadT = 0;
  f.drawT = weaponOf(f).draw;
  f.ads = false;
  return true;
}
export function startHeal(f: Fighter) {
  if (f.medkits <= 0 || f.hp >= HP || f.healT > 0 || !standing(f)) return false;
  f.medkits--;
  f.healT = HEAL_TIME;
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
/**
 * Fires if the weapon is ready. `aim` is where the shot goes (the crosshair's direction from the eye: in
 * third person it is worked out from the camera); spread grows with movement, jumping and sustained fire,
 * and shrinks aimed, crouched and prone.
 */
export function fire(f: Fighter, rand: () => number, aim?: { yaw: number; pitch: number }): Shot | null {
  if (!standing(f) || f.fireT > 0 || f.drawT > 0 || f.healT > 0) return null;
  const w = weaponOf(f);
  const a = f.ammo[f.slot]!;
  if (f.reloadT > 0 && !(w.perShell && a.mag > 0)) return null;
  if (a.mag <= 0) return null;
  if (f.reloadT > 0) f.reloadT = 0; // a shotgun can fire mid-reload
  f.reviveT = 0;
  a.mag--;
  f.fireT = w.interval;
  const moving = Math.hypot(f.vx, f.vz) / 5;
  const base = f.ads ? w.adsSpread : w.spread;
  const spread = base * Math.max(0.3, 1 + moving * (f.ads ? 1.5 : 0.8) + (f.onGround ? 0 : 2) - (f.crouch ? 0.3 : 0) - (f.prone ? 0.5 : 0)) + f.bloom;
  f.bloom = Math.min(0.05, f.bloom + w.bloom);
  const yaw = aim?.yaw ?? f.yaw;
  const pitch = aim?.pitch ?? f.pitch;
  const dirs: V3[] = [];
  for (let p = 0; p < w.pellets; p++) {
    const r = Math.sqrt(rand()) * spread;
    const th = rand() * Math.PI * 2;
    dirs.push(forward(yaw + Math.cos(th) * r, pitch + Math.sin(th) * r));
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
/** A fighter's hit shapes: a head sphere and a body box, laid along the ground when prone or knocked down. */
function hitShapes(f: Fighter): { head: V3; hr: number; mn: V3; mx: V3 } {
  if (f.prone || f.down) {
    const fx = -Math.sin(f.yaw);
    const fz = -Math.cos(f.yaw);
    const head: V3 = [f.x + fx * 0.75, f.y + 0.3, f.z + fz * 0.75];
    const cx = f.x - fx * 0.15;
    const cz = f.z - fz * 0.15;
    const ex = Math.abs(fx) * 0.75 + Math.abs(fz) * 0.3;
    const ez = Math.abs(fz) * 0.75 + Math.abs(fx) * 0.3;
    return { head, hr: 0.16, mn: [cx - ex, f.y, cz - ez], mx: [cx + ex, f.y + 0.42, cz + ez] };
  }
  const top = f.y + (f.crouch ? 1.25 : 1.8);
  const headY = top - 0.17;
  return { head: [f.x, headY, f.z], hr: 0.17, mn: [f.x - RADIUS, f.y, f.z - RADIUS], mx: [f.x + RADIUS, headY - 0.13, f.z + RADIUS] };
}
const falloff = (w: Weapon, d: number) => (d <= w.range[0] ? 1 : d >= w.range[1] ? w.minDmg : 1 - ((d - w.range[0]) / (w.range[1] - w.range[0])) * (1 - w.minDmg));

/** Where a shot's pellets end: on bodies (with damage and falloff), on shield walls, or on the map. */
export function resolve(map: MapDef, fighters: Fighter[], shot: Shot): { hits: Hit[]; impacts: Impact[]; ends: V3[]; shields: { box: number; dmg: number }[] } {
  const w = WEAPONS[shot.w];
  const shooter = fighters[shot.from]!;
  const byTarget = new Map<number, Hit>();
  const shields = new Map<number, number>();
  const impacts: Impact[] = [];
  const ends: V3[] = [];
  for (const d of shot.dirs) {
    const wall = raycast(map, shot.o, d, 200);
    let best = wall ? wall.t : 200;
    let hit: { f: Fighter; head: boolean } | null = null;
    for (const f of fighters) {
      if (!f.alive || f.i === shot.from || f.team === shooter.team) continue;
      const s = hitShapes(f);
      const t1 = sphere(shot.o, d, s.head, s.hr);
      if (t1 !== null && t1 < best) ((best = t1), (hit = { f, head: true }));
      const t2 = boxT(shot.o, d, s.mn, s.mx);
      if (t2 !== null && t2 < best) ((best = t2), (hit = { f, head: false }));
    }
    const at: V3 = [shot.o[0] + d[0] * best, shot.o[1] + d[1] * best, shot.o[2] + d[2] * best];
    ends.push(at);
    if (hit) {
      const dmg = w.dmg * falloff(w, best) * (hit.head ? w.head : 1);
      const prev = byTarget.get(hit.f.i);
      if (prev) ((prev.dmg += dmg), (prev.head ||= hit.head));
      else byTarget.set(hit.f.i, { to: hit.f.i, dmg, head: hit.head, at });
    } else if (wall) {
      impacts.push({ at, n: wall.n });
      if (wall.box?.kind === 'shield') {
        const bi = map.boxes.indexOf(wall.box);
        shields.set(bi, (shields.get(bi) ?? 0) + w.dmg * falloff(w, best));
      }
    }
  }
  return { hits: [...byTarget.values()].map((h) => ({ ...h, dmg: Math.round(h.dmg) })), impacts, ends, shields: [...shields].map(([box, dmg]) => ({ box, dmg })) };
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

/**
 * Applies a hit to its owner's copy of the fighter: armour first, then health. At zero health a fighter
 * with a teammate still standing is knocked down (a teammate can revive them); otherwise, or when a
 * knocked fighter is hit again until their bleed runs out, they are out of the round.
 */
export function damage(f: Fighter, dmg: number, head: boolean, by: number, teamStanding: boolean): 'down' | 'kill' | 'armor' | null {
  if (!f.alive) return null;
  f.healT = 0;
  f.reviveT = 0;
  if (f.down) {
    f.bleed -= dmg;
    return f.bleed <= 0 ? (kill(f), 'kill') : null;
  }
  let d = dmg;
  let armorHit = false;
  if (head && f.helmet) d *= 1 - HELMET_CUT;
  else if (!head && f.armor > 0) {
    const soak = Math.min(f.armor, d * VEST_SHARE);
    f.armor -= soak;
    d -= soak;
    armorHit = f.armor <= 0;
  }
  f.hp -= d;
  if (f.hp > 0) return armorHit ? 'armor' : null;
  f.hp = 0;
  if (teamStanding) {
    Object.assign(f, { down: true, bleed: BLEED, knockBy: by, crouch: false, prone: false, ads: false, reloadT: 0, healT: 0 });
    return 'down';
  }
  kill(f);
  return 'kill';
}
export function kill(f: Fighter) {
  f.alive = false;
  f.down = false;
  f.hp = 0;
  f.deaths++;
}
/** Back on their feet after a teammate's revive. */
export function revive(f: Fighter) {
  if (!f.alive || !f.down) return false;
  Object.assign(f, { down: false, bleed: 0, hp: REVIVE_HP, knockBy: -1 });
  return true;
}

// ---------- grenades ----------

export interface Nade {
  id: string;
  by: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
}
export const NADE_FUSE = 2.6;
export const NADE_RADIUS = 7;
export const NADE_SPEED = 20;
const NADE_DMG = 170;
/** The throw: from the shoulder, along the aim, lobbed a little higher. */
export function throwNade(f: Fighter, aim: { yaw: number; pitch: number }, id: string): Nade {
  const d = forward(aim.yaw, Math.min(1.2, aim.pitch + 0.28));
  const sp = NADE_SPEED;
  const e = eye(f);
  return { id, by: f.i, x: e[0] + d[0] * 0.5, y: e[1] + 0.1, z: e[2] + d[2] * 0.5, vx: d[0] * sp + f.vx * 0.5, vy: d[1] * sp, vz: d[2] * sp + f.vz * 0.5, fuse: NADE_FUSE };
}
/** One step of a grenade in flight: gravity, bounces off the ground and the map that lose energy. */
export function stepNade(map: MapDef, n: Nade, dt: number) {
  n.vy -= 20 * dt;
  const sp = Math.hypot(n.vx, n.vy, n.vz);
  if (sp > 1e-4) {
    const d: V3 = [n.vx / sp, n.vy / sp, n.vz / sp];
    const hit = raycast(map, [n.x, n.y, n.z], d, sp * dt + 0.08);
    if (hit) {
      const t = Math.max(0, hit.t - 0.08);
      n.x += d[0] * t;
      n.y += d[1] * t;
      n.z += d[2] * t;
      const vn = n.vx * hit.n[0] + n.vy * hit.n[1] + n.vz * hit.n[2];
      n.vx = (n.vx - 1.45 * vn * hit.n[0]) * 0.7;
      n.vy = (n.vy - 1.45 * vn * hit.n[1]) * 0.7;
      n.vz = (n.vz - 1.45 * vn * hit.n[2]) * 0.7;
    } else {
      n.x += n.vx * dt;
      n.y += n.vy * dt;
      n.z += n.vz * dt;
    }
  }
  if (n.y < 0.08) ((n.y = 0.08), (n.vy = Math.abs(n.vy) * 0.35), (n.vx *= 0.75), (n.vz *= 0.75));
  n.x = Math.max(-map.hx, Math.min(map.hx, n.x));
  n.z = Math.max(-map.hz, Math.min(map.hz, n.z));
  n.fuse -= dt;
}
/** Where a throw would go (for the dotted arc while you aim). */
export function nadeArc(map: MapDef, n: Nade): V3[] {
  const c = { ...n };
  const pts: V3[] = [];
  for (let i = 0; c.fuse > 0 && i < 400; i++) {
    stepNade(map, c, 1 / 60);
    if (i % 3 === 0) pts.push([c.x, c.y, c.z]);
  }
  return pts;
}
/** The blast: enemies in reach and in the open take damage that falls with distance; shield walls too. */
export function blast(map: MapDef, fighters: Fighter[], n: Nade): { hits: Hit[]; shields: { box: number; dmg: number }[] } {
  const by = fighters[n.by]!;
  const at: V3 = [n.x, n.y + 0.3, n.z];
  const hits: Hit[] = [];
  for (const f of fighters) {
    if (!f.alive || f.team === by.team) continue;
    const c: V3 = [f.x, f.y + (f.prone || f.down ? 0.3 : 1.0), f.z];
    const d = Math.hypot(c[0] - at[0], c[1] - at[1], c[2] - at[2]);
    if (d > NADE_RADIUS || !los(map, at, c)) continue;
    hits.push({ to: f.i, dmg: Math.round(NADE_DMG * Math.pow(1 - d / NADE_RADIUS, 1.3)), head: false, at: c });
  }
  const shields: { box: number; dmg: number }[] = [];
  map.boxes.forEach((b, i) => {
    if (b.kind !== 'shield') return;
    const d = Math.hypot((b.min[0] + b.max[0]) / 2 - at[0], (b.min[2] + b.max[2]) / 2 - at[2]);
    if (d < NADE_RADIUS) shields.push({ box: i, dmg: 600 * (1 - d / NADE_RADIUS) });
  });
  return { hits, shields };
}

// ---------- shield walls ----------

export const WALL_HP = 450;
export const WALL_LIFE = 30;
/**
 * A shield wall's box, 1.7 m in front, squared to the map's axes (so it lines up with the cover around it).
 * Null when there is no room (a wall or building right in front).
 */
export function wallBox(map: MapDef, f: Fighter): Box | null {
  const q = Math.round(f.yaw / (Math.PI / 2));
  const yaw = q * (Math.PI / 2);
  const dx = -Math.sin(yaw);
  const dz = -Math.cos(yaw);
  const blocked = raycast(map, [f.x, f.y + 0.6, f.z], [dx, 0, dz], 2.4);
  if (blocked && blocked.t < 1.2) return null;
  const cx = f.x + dx * 1.7;
  const cz = f.z + dz * 1.7;
  const along = Math.abs(dx) > 0.5; // facing along x: the wall spans z
  const hw = 1.35;
  const ht = 0.16;
  return { min: [cx - (along ? ht : hw), f.y, cz - (along ? hw : ht)], max: [cx + (along ? ht : hw), f.y + 2.1, cz + (along ? hw : ht)], kind: 'shield', tint: f.team };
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
  lostT: number;
  hold: number;
  gearT: number;
  lastHp: number;
}
export const newBrain = (): BotBrain => ({ path: null, repath: 0, target: -1, seen: 0, errYaw: 0, errPitch: 0, strafe: 1, strafeT: 0, goal: null, lastSeen: null, lostT: 0, hold: 0, gearT: 3, lastHp: HP });

export interface BotAct {
  inp: MoveInput;
  fire: boolean;
  /** Throw a grenade along this aim. */
  nade: { yaw: number; pitch: number } | null;
  wall: boolean;
  /** A teammate this bot has finished reviving. */
  revived: number;
}
const angleTo = (from: V3, to: V3) => ({ yaw: Math.atan2(-(to[0] - from[0]), -(to[2] - from[2])), pitch: Math.atan2(to[1] - from[1], Math.hypot(to[0] - from[0], to[2] - from[2])) });
const wrap = (a: number) => ((a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;

/**
 * One think for a computer player: pick a target it can see, turn toward it with a human delay and
 * wobble, choose the right weapon for the range, strafe, throw up a shield wall when caught in the open,
 * lob grenades at enemies hiding behind cover, revive knocked teammates when it is quiet, reload and heal
 * when safe. `skill` 1–3.
 */
export function think(map: MapDef, fighters: Fighter[], f: Fighter, b: BotBrain, dt: number, skill: number, rand: () => number): BotAct {
  const act: BotAct = { inp: noInput(), fire: false, nade: null, wall: false, revived: -1 };
  const inp = act.inp;
  if (!f.alive) return act;
  const me = eye(f);
  b.gearT -= dt;
  const hurt = f.hp < b.lastHp - 0.5;
  b.lastHp = f.hp;

  // the nearest visible enemy (standing ones first)
  let tgt: Fighter | null = null;
  let td = Infinity;
  for (const o of fighters) {
    if (!o.alive || o.team === f.team) continue;
    const d = Math.hypot(o.x - f.x, o.z - f.z) + (o.down ? 30 : 0);
    if (d > 130 || d > td) continue;
    // a bot only notices what is roughly in front of it, unless it is close or being shot
    const off = Math.abs(wrap(angleTo(me, [o.x, 0, o.z]).yaw - f.yaw));
    if (off > 1.6 && d > 12 && !hurt) continue;
    if (!los(map, me, [o.x, o.y + (o.prone || o.down ? 0.3 : o.crouch ? 1.0 : 1.4), o.z])) continue;
    tgt = o;
    td = d;
  }

  if (f.down) {
    // crawl away from the nearest threat
    if (tgt) {
      const away = angleTo([tgt.x, 0, tgt.z], [f.x, 0, f.z]).yaw;
      f.yaw += Math.max(-2 * dt, Math.min(2 * dt, wrap(away - f.yaw)));
      inp.fwd = 1;
    }
    return act;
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

  if (tgt) {
    f.reviveT = 0;
    b.lastSeen = [tgt.x, tgt.y, tgt.z];
    b.lostT = 0;
    b.seen += dt;
    const s = want(td);
    if (s !== f.slot && f.reloadT <= 0 && b.seen < 0.4) swapTo(f, s);
    // aim: the true angles plus an error that decays (faster for better bots)
    const aimY = tgt.y + (tgt.prone || tgt.down ? 0.3 : tgt.crouch ? 0.95 : 1.35) + (skill >= 3 && !tgt.prone && rand() < 0.3 ? 0.3 : 0);
    const a = angleTo(me, [tgt.x, aimY, tgt.z]);
    const decay = Math.exp(-dt * (1.2 + skill * 1.1));
    b.errYaw *= decay;
    b.errPitch *= decay;
    const wob = (0.02 / skill) * Math.sin(b.seen * 7 + f.i);
    const dyaw = wrap(a.yaw + b.errYaw + wob - f.yaw);
    const turn = (2.2 + skill * 1.6) * dt;
    f.yaw += Math.max(-turn, Math.min(turn, dyaw));
    f.pitch += Math.max(-turn, Math.min(turn, a.pitch + b.errPitch - f.pitch));
    const w = weaponOf(f);
    f.ads = w.id === 'sniper' ? b.seen > 0.5 : td > 15 && b.seen > 0.3;
    const onTarget = Math.abs(dyaw) < 0.05 + 0.6 / Math.max(4, td) && b.seen > 0.35 / skill;
    act.fire = onTarget && (w.auto || f.fireT <= 0) && rand() < (w.auto ? 0.9 : 0.6);
    if (w.id === 'sniper' && !f.ads) act.fire = false;
    if (f.ammo[f.slot]!.mag === 0) (startReload(f) || swapTo(f, 2), (act.fire = false));
    // caught in the open and hurting: throw up a shield wall toward them
    if (hurt && f.hp < HP * 0.55 && f.walls > 0 && b.gearT <= 0 && td > 6 && rand() < 0.5 * skill) {
      f.yaw = a.yaw;
      act.wall = true;
      b.gearT = 6;
    }
    // strafe while fighting; at range, sometimes drop to a crouch or prone
    b.strafeT -= dt;
    if (b.strafeT <= 0) ((b.strafe = rand() < 0.5 ? -1 : 1), (b.strafeT = 0.6 + rand() * 1.2), (b.hold = td > 35 && rand() < 0.3 ? 1 : 0));
    inp.right = w.id === 'sniper' && f.ads ? 0 : b.strafe * 0.85;
    inp.crouch = td > 22 && w.id !== 'shotgun' && b.hold === 0 && b.strafeT > 0.9;
    inp.prone = b.hold === 1 && w.id === 'sniper';
    if (w.id === 'shotgun' && td > 8) inp.fwd = 1;
    b.path = null;
    return act;
  }

  b.seen = 0;
  f.ads = false;
  b.lostT += dt;
  // flush an enemy who ducked behind cover with a grenade
  if (b.lastSeen && f.grenades > 0 && b.gearT <= 0 && b.lostT > 0.8 && b.lostT < 4 && rand() < dt * 0.8 * skill) {
    const d = Math.hypot(b.lastSeen[0] - f.x, b.lastSeen[2] - f.z);
    if (d > 6 && d < 21) {
      // a lob that lands near them: 45° up, speed for the distance (roughly)
      const yaw = angleTo(me, b.lastSeen).yaw + (rand() - 0.5) * 0.12;
      const pitch = 0.5 * Math.asin(Math.min(1, (20 * d) / (NADE_SPEED * NADE_SPEED))) - 0.28;
      act.nade = { yaw, pitch: Math.max(-0.2, Math.min(1, pitch)) };
      b.gearT = 7;
    }
  }
  // safe moment: reload, heal
  const a = f.ammo[f.slot]!;
  if (a.mag < weaponOf(f).mag * 0.5) startReload(f);
  if (f.hp < HP * 0.6 && f.medkits > 0 && f.healT <= 0 && f.reviveT <= 0) startHeal(f);
  if (f.healT > 0) return act;

  // a knocked teammate nearby: go and pick them up
  let mate: Fighter | null = null;
  let md = 40;
  for (const o of fighters)
    if (o.alive && o.down && o.team === f.team) {
      const d = Math.hypot(o.x - f.x, o.z - f.z);
      if (d < md) ((md = d), (mate = o));
    }
  if (mate && md < REVIVE_REACH * 0.8) {
    inp.crouch = true;
    f.reviveT += dt;
    if (f.reviveT >= REVIVE_TIME) ((f.reviveT = 0), (act.revived = mate.i));
    return act;
  }
  f.reviveT = 0;

  // go somewhere: a knocked teammate, where an enemy was last seen, the nearest living enemy, the middle
  b.repath -= dt;
  if (!b.path || b.repath <= 0 || !b.path.length) {
    b.repath = 1.5 + rand();
    let goal: V3 | null = mate ? [mate.x, 0, mate.z] : b.lastSeen;
    if (!mate && (!goal || Math.hypot(goal[0] - f.x, goal[2] - f.z) < 3)) {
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
    const dyaw = wrap(yaw - f.yaw);
    f.yaw += Math.max(-4 * dt, Math.min(4 * dt, dyaw));
    f.pitch *= 1 - Math.min(1, dt * 3);
    inp.fwd = Math.abs(dyaw) < 1 ? 1 : 0.3;
    inp.sprint = Math.abs(dyaw) < 0.3;
    // stuck against something low? hop
    if (Math.hypot(f.vx, f.vz) < 0.5 && inp.fwd > 0.5 && rand() < dt * 2) inp.jump = true;
  } else if (mate) {
    const yaw = Math.atan2(-(mate.x - f.x), -(mate.z - f.z));
    f.yaw += Math.max(-4 * dt, Math.min(4 * dt, wrap(yaw - f.yaw)));
    inp.fwd = 1;
  }
  // swap back to a primary that has ammo while walking
  if (f.slot === 2) {
    const s = f.ammo.findIndex((x, i) => i < 2 && x.mag + x.reserve > 0);
    if (s >= 0) swapTo(f, s);
  }
  return act;
}
