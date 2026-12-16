import { HP, PRIMARIES, damage, fire, newBrain, newFighter, resolve, respawn, startReload, stepFighter, think, tickFighter, type BotBrain, type Fighter, type Hit, type Shot, type WeaponId } from './combat';
import type { MapDef, V3 } from './world';

/**
 * A Ridgeline match: squads of up to four a side, rounds won by the last team standing (or, when the
 * clock runs out, the team with more health left), first to N rounds. One device, the host, runs the
 * round clock and the computer players; every player runs their own fighter. This module is the host's
 * part, and the shared rules.
 */
export type Phase = 'squad' | 'count' | 'fight' | 'end' | 'over';
export const SQUAD_TIME = 20;
export const COUNT_TIME = 3;
export const ROUND_TIME = 150;
export const END_TIME = 5;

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
}

export type MatchEvent =
  | { k: 'shot'; shot: Shot; ends: V3[]; impacts: { at: V3; n: V3 }[] }
  | { k: 'hit'; by: number; hit: Hit }
  | { k: 'kill'; by: number; to: number; w: WeaponId; head: boolean }
  | { k: 'phase'; phase: Phase; round: number; winner: -1 | 0 | 1 };

export interface SeatSpec {
  name: string;
  bot: boolean;
  team: 0 | 1;
  slots?: WeaponId[];
}

export function createMatch(map: MapDef, seats: SeatSpec[], firstTo: number, skill: number, rand: () => number): Match {
  const fighters = seats.map((s, i) => newFighter(i, s.team, s.name, s.bot, s.slots ?? botLoadout(rand)));
  const m: Match = { map, fighters, brains: seats.map((s) => (s.bot ? newBrain() : null)), phase: 'squad', t: SQUAD_TIME, round: 1, score: [0, 0], firstTo, skill, roundWinner: -1, ready: seats.map((s) => s.bot) };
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
}

export const alive = (m: Match, team: 0 | 1) => m.fighters.filter((f) => f.team === team && f.alive).length;
const teamHp = (m: Match, team: 0 | 1) => m.fighters.filter((f) => f.team === team).reduce((n, f) => n + Math.max(0, f.hp), 0);

/** Applies a hit to whoever owns the target (the host for bots; a player for themself). */
export function applyHit(m: Match, by: number, hit: Hit, emit: (e: MatchEvent) => void) {
  const f = m.fighters[hit.to]!;
  if (!f.alive || m.phase !== 'fight') return;
  const shooter = m.fighters[by]!;
  shooter.dmg += Math.min(f.hp, hit.dmg);
  if (damage(f, hit.dmg)) {
    shooter.kills++;
    emit({ k: 'kill', by, to: f.i, w: shooter.slots[shooter.slot]!, head: hit.head });
  }
}

/**
 * The host's step: the phase clock, the computer players (think, move, fire, their hits on bots), and the
 * round result. `local(i)` says which fighters this device runs (bots, and its own); hits on others are
 * emitted for their owners to apply.
 */
export function hostStep(m: Match, dt: number, rand: () => number, emit: (e: MatchEvent) => void, ownsHit: (to: number) => boolean) {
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
    const { inp, fire: pull } = think(m.map, m.fighters, f, b, dt, m.skill, rand);
    stepFighter(m.map, f, inp, dt);
    if (pull) {
      const shot = fire(f, rand);
      if (shot) {
        const res = resolve(m.map, m.fighters, shot);
        emit({ k: 'shot', shot, ends: res.ends, impacts: res.impacts });
        for (const h of res.hits) {
          emit({ k: 'hit', by: f.i, hit: h });
          if (ownsHit(h.to)) applyHit(m, f.i, h, emit);
        }
      }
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
/** Most valuable player: kills, then damage. */
export const mvp = (m: Match) => [...m.fighters].sort((a, b) => b.kills - a.kills || b.dmg - a.dmg)[0]!;
export { HP };
