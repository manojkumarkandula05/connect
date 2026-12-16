import { HP, PRIMARIES, WALL_HP, WALL_LIFE, blast, damage, fire, kill, newBrain, newFighter, resolve, respawn, revive, standing, startReload, stepFighter, stepNade, think, throwNade, tickFighter, wallBox, type BotBrain, type Fighter, type Hit, type Nade, type Shot, type WeaponId } from './combat';
import { addBox, removeBox, type MapDef, type V3 } from './world';

/**
 * A Ridgeline match: squads of up to four a side, rounds won by the last team standing (or, when the
 * clock runs out, the team with more health left), first to N rounds. One device, the host, runs the
 * round clock and the computer players; every player runs their own fighter. Grenades and shield walls
 * are simulated on every device from the same throw or placement. This module is the shared rules.
 */
export type Phase = 'squad' | 'count' | 'fight' | 'end' | 'over';
export const SQUAD_TIME = 20;
export const COUNT_TIME = 4;
export const ROUND_TIME = 150;
export const END_TIME = 5;

export interface Shield {
  id: string;
  box: number;
  hp: number;
  t: number;
  team: 0 | 1;
}
export interface Match {
  map: MapDef;
  fighters: Fighter[];
  brains: (BotBrain | null)[];
  phase: Phase;
  /** Seconds left in this phase. */
  t: number;
  round: number;
  score: [number, number];
  firstTo: number;
  skill: number;
  roundWinner: -1 | 0 | 1;
  /** Who is ready on the squad screen. */
  ready: boolean[];
  nades: Nade[];
  shields: Shield[];
  /** Ids for grenades and walls this device creates. */
  serial: number;
}

export type MatchEvent =
  | { k: 'shot'; shot: Shot; ends: V3[]; impacts: { at: V3; n: V3 }[] }
  | { k: 'hit'; by: number; hit: Hit }
  | { k: 'down'; by: number; to: number; w: WeaponId | 'nade'; head: boolean }
  | { k: 'kill'; by: number; to: number; w: WeaponId | 'nade' | 'bleed'; head: boolean }
  | { k: 'revive'; by: number; to: number }
  | { k: 'nade'; n: Nade }
  | { k: 'boom'; at: V3; by: number }
  | { k: 'wall'; s: Shield; by: number; box: { min: V3; max: V3 } }
  | { k: 'wallHit'; id: string; dmg: number }
  | { k: 'wallGone'; id: string }
  | { k: 'phase'; phase: Phase; round: number; winner: -1 | 0 | 1 };

export interface SeatSpec {
  name: string;
  bot: boolean;
  team: 0 | 1;
  slots?: WeaponId[];
}

export function createMatch(map: MapDef, seats: SeatSpec[], firstTo: number, skill: number, rand: () => number): Match {
  const fighters = seats.map((s, i) => newFighter(i, s.team, s.name, s.bot, s.slots ?? botLoadout(rand)));
  const m: Match = { map, fighters, brains: seats.map((s) => (s.bot ? newBrain() : null)), phase: 'squad', t: SQUAD_TIME, round: 1, score: [0, 0], firstTo, skill, roundWinner: -1, ready: seats.map((s) => s.bot), nades: [], shields: [], serial: 0 };
  placeTeams(m);
  return m;
}

/** A computer player's pair of primaries (a sidearm always). */
export function botLoadout(rand: () => number): WeaponId[] {
  const a = PRIMARIES[Math.floor(rand() * 3)]!;
  const rest = PRIMARIES.filter((w) => w !== a);
  return [a, rest[Math.floor(rand() * 2)]!, 'pistol'];
}

export function placeTeams(m: Match) {
  const used = [0, 0];
  for (const f of m.fighters) {
    const sp = m.map.spawns[f.team]![used[f.team]!++ % 4]!;
    respawn(f, sp, f.team === 0 ? 1 : -1);
  }
  for (const b of m.brains) if (b) Object.assign(b, newBrain());
  m.nades.length = 0;
  for (const s of m.shields) removeBox(m.map, s.box);
  m.shields.length = 0;
}

export const alive = (m: Match, team: 0 | 1) => m.fighters.filter((f) => f.team === team && standing(f)).length;
const teamHp = (m: Match, team: 0 | 1) => m.fighters.filter((f) => f.team === team && standing(f)).reduce((n, f) => n + Math.max(0, f.hp), 0);
const mateStanding = (m: Match, f: Fighter) => m.fighters.some((o) => o !== f && o.team === f.team && standing(o));

/** Applies a hit to whoever owns the target (the host for bots; a player for themself). */
export function applyHit(m: Match, by: number, hit: Hit, emit: (e: MatchEvent) => void, w?: WeaponId | 'nade') {
  const f = m.fighters[hit.to]!;
  if (!f.alive || m.phase !== 'fight') return null;
  const shooter = m.fighters[by]!;
  const before = f.down ? f.bleed : f.hp + f.armor;
  const r = damage(f, hit.dmg, hit.head, by, mateStanding(m, f));
  shooter.dmg += Math.max(0, Math.min(before, hit.dmg));
  const weapon = w ?? shooter.slots[shooter.slot]!;
  if (r === 'down') {
    shooter.knocks++;
    emit({ k: 'down', by, to: f.i, w: weapon, head: hit.head });
  } else if (r === 'kill') {
    shooter.kills++;
    emit({ k: 'kill', by, to: f.i, w: weapon, head: hit.head });
  }
  return r;
}

/** Revives a knocked fighter (on the device that owns them). */
export function applyRevive(m: Match, by: number, to: number, emit: (e: MatchEvent) => void) {
  const f = m.fighters[to];
  if (!f || m.phase !== 'fight' || !revive(f)) return false;
  emit({ k: 'revive', by, to });
  return true;
}

/** A fighter this device owns throws a grenade. */
export function addNade(m: Match, f: Fighter, aim: { yaw: number; pitch: number }, emit: (e: MatchEvent) => void) {
  if (!standing(f) || f.grenades <= 0) return null;
  f.grenades--;
  const n = throwNade(f, aim, `${f.i}.${m.serial++}`);
  m.nades.push(n);
  emit({ k: 'nade', n });
  return n;
}
/** A fighter this device owns puts up a shield wall. */
export function addShield(m: Match, f: Fighter, emit: (e: MatchEvent) => void) {
  if (!standing(f) || f.walls <= 0 || m.phase !== 'fight') return null;
  const b = wallBox(m.map, f);
  if (!b) return null;
  f.walls--;
  const s: Shield = { id: `${f.i}.${m.serial++}`, box: addBox(m.map, b), hp: WALL_HP, t: WALL_LIFE, team: f.team };
  m.shields.push(s);
  emit({ k: 'wall', s, by: f.i, box: { min: b.min, max: b.max } });
  return s;
}
/** A wall placed on another device. */
export function remoteShield(m: Match, id: string, team: 0 | 1, min: V3, max: V3) {
  if (m.shields.some((s) => s.id === id)) return;
  m.shields.push({ id, box: addBox(m.map, { min, max, kind: 'shield', tint: team }), hp: WALL_HP, t: WALL_LIFE, team });
}
export function hurtShield(m: Match, id: string, dmg: number, emit: (e: MatchEvent) => void) {
  const s = m.shields.find((x) => x.id === id);
  if (!s) return;
  s.hp -= dmg;
  if (s.hp <= 0) dropShield(m, s, emit);
}
function dropShield(m: Match, s: Shield, emit: (e: MatchEvent) => void) {
  removeBox(m.map, s.box);
  m.shields.splice(m.shields.indexOf(s), 1);
  emit({ k: 'wallGone', id: s.id });
}
export const shieldAt = (m: Match, box: number) => m.shields.find((s) => s.box === box);

/** Resolves a shot by a fighter this device owns: hits (applied here or sent to their owners), walls. */
export function shoot(m: Match, f: Fighter, shot: Shot, emit: (e: MatchEvent) => void, owns: (i: number) => boolean) {
  const res = resolve(m.map, m.fighters, shot);
  emit({ k: 'shot', shot, ends: res.ends, impacts: res.impacts });
  for (const h of res.hits) {
    emit({ k: 'hit', by: f.i, hit: h });
    if (owns(h.to)) applyHit(m, f.i, h, emit);
  }
  for (const s of res.shields) {
    const sh = shieldAt(m, s.box);
    if (!sh) continue;
    emit({ k: 'wallHit', id: sh.id, dmg: s.dmg });
    hurtShield(m, sh.id, s.dmg, emit);
  }
  return res;
}

/**
 * Every device, every frame: grenades fly and explode (the thrower's device works out who they hurt),
 * walls wear out, and the fighters this device owns bleed out when knocked, or go down for good when no
 * teammate is left standing.
 */
export function stepWorld(m: Match, dt: number, emit: (e: MatchEvent) => void, owns: (i: number) => boolean) {
  for (let k = m.nades.length - 1; k >= 0; k--) {
    const n = m.nades[k]!;
    stepNade(m.map, n, dt);
    if (n.fuse > 0) continue;
    m.nades.splice(k, 1);
    emit({ k: 'boom', at: [n.x, n.y, n.z], by: n.by });
    const b = blast(m.map, m.fighters, n);
    for (const s of b.shields) {
      const sh = shieldAt(m, s.box);
      if (sh) hurtShield(m, sh.id, s.dmg, emit);
    }
    if (!owns(n.by) || m.phase !== 'fight') continue;
    for (const h of b.hits) {
      emit({ k: 'hit', by: n.by, hit: h });
      if (owns(h.to)) applyHit(m, n.by, h, emit, 'nade');
    }
  }
  for (let k = m.shields.length - 1; k >= 0; k--) {
    const s = m.shields[k]!;
    if ((s.t -= dt) <= 0) dropShield(m, s, emit);
  }
  if (m.phase !== 'fight') return;
  for (const f of m.fighters) {
    if (!owns(f.i) || !f.down) continue;
    if (f.bleed <= 0 || !mateStanding(m, f)) {
      kill(f);
      const by = f.knockBy >= 0 ? f.knockBy : f.i;
      m.fighters[by]!.kills++;
      emit({ k: 'kill', by, to: f.i, w: 'bleed', head: false });
    }
  }
}

/**
 * The host's step: the phase clock, the computer players (think, move, fire, gear, revives), and the
 * round result. `owns(i)` says which fighters this device runs (bots, and its own); hits on others are
 * emitted for their owners to apply.
 */
export function hostStep(m: Match, dt: number, rand: () => number, emit: (e: MatchEvent) => void, owns: (i: number) => boolean) {
  m.t -= dt;
  switch (m.phase) {
    case 'squad':
      if (m.t <= 0 || m.ready.every(Boolean)) setPhase(m, 'count', COUNT_TIME, emit);
      return;
    case 'count':
      if (m.t <= 0) setPhase(m, 'fight', ROUND_TIME, emit);
      return;
    case 'end':
      if (m.t <= 0) {
        if (m.score[0] >= m.firstTo || m.score[1] >= m.firstTo) setPhase(m, 'over', 0, emit);
        else {
          m.round++;
          placeTeams(m);
          setPhase(m, 'count', COUNT_TIME, emit);
        }
      }
      return;
    case 'over':
      return;
  }
  // fight: the computer players
  for (const f of m.fighters) {
    const b = m.brains[f.i];
    if (!b || !f.alive) continue;
    tickFighter(f, dt);
    const act = think(m.map, m.fighters, f, b, dt, m.skill, rand);
    stepFighter(m.map, f, act.inp, dt);
    if (act.wall) addShield(m, f, emit);
    if (act.nade) addNade(m, f, act.nade, emit);
    if (act.revived >= 0) {
      if (owns(act.revived)) applyRevive(m, f.i, act.revived, emit);
      else emit({ k: 'revive', by: f.i, to: act.revived });
    }
    if (act.fire) {
      const shot = fire(f, rand);
      if (shot) shoot(m, f, shot, emit, owns);
      if (f.ammo[f.slot]!.mag === 0) startReload(f);
    }
  }
  checkRound(m, emit);
}

export function checkRound(m: Match, emit: (e: MatchEvent) => void) {
  if (m.phase !== 'fight') return;
  const a = alive(m, 0);
  const b = alive(m, 1);
  let w: -1 | 0 | 1 = -1;
  if (!a || !b) w = !a && !b ? -1 : a ? 0 : 1;
  else if (m.t <= 0) w = teamHp(m, 0) === teamHp(m, 1) ? -1 : teamHp(m, 0) > teamHp(m, 1) ? 0 : 1;
  else return;
  if (w !== -1) m.score[w]++;
  m.roundWinner = w;
  setPhase(m, 'end', END_TIME, emit);
}

function setPhase(m: Match, p: Phase, t: number, emit: (e: MatchEvent) => void) {
  m.phase = p;
  m.t = t;
  emit({ k: 'phase', phase: p, round: m.round, winner: m.roundWinner });
}

/** The match's winning team once over, or -1. */
export const winnerOf = (m: Match) => (m.phase !== 'over' ? -1 : m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : -1);
/** Most valuable player: kills, then knocks, then damage. */
export const mvp = (m: Match) => [...m.fighters].sort((a, b) => b.kills - a.kills || b.knocks - a.knocks || b.dmg - a.dmg)[0]!;
export { HP };
