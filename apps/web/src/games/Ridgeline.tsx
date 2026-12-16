import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { localPoint, opt, type BoardProps } from './net';
import { useResult } from './TableKit';
import { sfx } from './audio';
import { openLiveLink, type LiveLink, type LiveMsg, type LinkState } from '../lib/livelink';
import { buildMap, los, raycast, MAP_NAMES, type V3 } from './ridgeline/world';
import { ARMOR, HP, PRIMARIES, REVIVE_REACH, REVIVE_TIME, BLEED, WEAPONS, eyeHeight, fire, forward, nadeArc, noInput, resolve, standing, startHeal, startReload, stepFighter, swapTo, throwNade, tickFighter, weaponOf, type Fighter, type Hit, type MoveInput, type Nade, type WeaponId } from './ridgeline/combat';
import { addNade, addShield, alive, applyHit, applyRevive, botLoadout, checkRound, createMatch, hostStep, hurtShield, mvp, placeTeams, remoteShield, shoot, stepWorld, winnerOf, type Match, type MatchEvent, type Phase } from './ridgeline/match';
import { TEAM_COLORS, TEAM_NAMES, buildView, type View } from './ridgeline/render';

/**
 * Ridgeline: two squads, a walled outpost, last team standing. An over-the-shoulder shooter with the
 * familiar mobile layout: a joystick on the left (push it past the top to lock sprint), fire buttons on
 * both sides that also aim when dragged, scope, jump, crouch, prone, reload, grenades with a throw arc,
 * shield walls, medkits, and reviving knocked-down teammates.
 *
 * Multiplayer: every player runs their own soldier and reports where it is many times a second over a
 * direct WebRTC data channel (set up inside the end-to-end encrypted chat). The shooter decides what their
 * bullets hit, and whoever was hit applies the damage. The first player still in (the host) runs the round
 * clock and the computer players who fill empty places.
 */
const SLOT_KEYS: Record<string, number> = { Digit1: 0, Digit2: 1, Digit3: 2 };
const r2 = (v: number) => Math.round(v * 100) / 100;
const FLAG = { alive: 1, crouch: 2, ads: 4, reload: 8, heal: 16, prone: 32, down: 64 };
type FeedW = WeaponId | 'nade' | 'bleed';
const WCODE: Record<FeedW, string> = { rifle: 'r', sniper: 's', shotgun: 'g', pistol: 'p', nade: 'n', bleed: 'b' };
const WFROM: Record<string, FeedW> = { r: 'rifle', s: 'sniper', g: 'shotgun', p: 'pistol', n: 'nade', b: 'bleed' };
const gunFrom = (c: unknown): WeaponId => {
  const w = WFROM[c as string];
  return w && w in WEAPONS ? (w as WeaponId) : 'pistol';
};
const WICON: Record<FeedW, string> = { rifle: '▬▬╦', sniper: '━━━╤═', shotgun: '▬▬▬╗', pistol: '╦═', nade: '💥', bleed: '✚' };
const STREAK = ['', 'ELIMINATED', 'DOUBLE KILL', 'TRIPLE KILL', 'SQUAD WIPE', 'UNSTOPPABLE'];
const wrap = (a: number) => ((a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;

interface Settings {
  sens: number;
  firstPerson: boolean;
  assist: boolean;
  leftFire: boolean;
}
const SETTINGS_KEY = 'games.ridgeline.settings';
const DEFAULTS: Settings = { sens: 1, firstPerson: false, assist: true, leftFire: true };
const loadSettings = (): Settings => {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return DEFAULTS;
  }
};

interface Feed {
  k: number;
  by: number;
  to: number;
  w: FeedW;
  head: boolean;
  knock: boolean;
}
interface Hud {
  phase: Phase;
  t: number;
  round: number;
  score: [number, number];
  hp: number;
  armor: number;
  helmet: boolean;
  alive: boolean;
  down: boolean;
  bleed: number;
  slot: number;
  slots: WeaponId[];
  ammo: { mag: number; reserve: number }[];
  reloading: number;
  healing: number;
  reviving: number;
  canRevive: string | null;
  medkits: number;
  grenades: number;
  walls: number;
  zoom: number;
  ads: boolean;
  crouch: boolean;
  prone: boolean;
  nade: boolean;
  aliveA: number;
  aliveB: number;
  teamA: number;
  teamB: number;
  spread: number;
  spectating: string | null;
  kills: number;
}

export default function Ridgeline({ net, touch, rotated }: BoardProps) {
  const firstTo = opt(net, 'rounds', 2);
  const mapId = opt(net, 'map', 1);
  const skill = opt(net, 'skill', 2);
  const map = useMemo(() => buildMap(mapId), [mapId]);
  const me = net.me;
  const host = useRef<HTMLDivElement>(null);
  const numbers = useRef<HTMLDivElement>(null);
  const view = useRef<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const cfg = useRef(settings);
  cfg.current = settings;
  const [showSettings, setShowSettings] = useState(false);
  // no pointer lock (some embedded browsers): the mouse drives the on-screen controls like a finger
  const [noLock, setNoLock] = useState(false);
  const touchUI = touch || noLock;
  const touchRef = useRef(touchUI);
  touchRef.current = touchUI;
  const mine = useRef<WeaponId[]>(
    ((): WeaponId[] => {
      try {
        const v = JSON.parse(localStorage.getItem('games.ridgeline.loadout') ?? '[]') as WeaponId[];
        if (v.length === 2 && v.every((w) => PRIMARIES.includes(w)) && v[0] !== v[1]) return [v[0]!, v[1]!, 'pistol'];
      } catch {
        /* default */
      }
      return ['rifle', 'sniper', 'pistol'];
    })(),
  );

  const rand = useMemo(() => {
    let s = (net.seed ^ Math.imul(me + 1, 0x9e3779b9)) >>> 0 || 1;
    return () => (s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296;
  }, [net.seed, me]);
  // The match: the same shape on every device (the host's copy decides the rounds).
  const match = useRef<Match | null>(null);
  if (!match.current) {
    let k = net.seed >>> 0 || 7;
    const seedRand = () => (k = (Math.imul(k ^ (k >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296;
    match.current = createMatch(
      map,
      net.seats.map((s, i) => ({ name: s.name, bot: s.bot, team: (i % 2) as 0 | 1, slots: i === me ? [...mine.current] : s.bot ? botLoadout(seedRand) : ['rifle', 'sniper', 'pistol'] })),
      firstTo,
      skill,
      seedRand,
    );
  }
  const M = match.current;
  const isHost = net.drivesBots;
  const owns = (i: number) => i === me || (isHost && !!net.seats[i]?.bot);
  const botOwner = () => net.seats.findIndex((s) => !s.bot && !s.left);

  const [hud, setHud] = useState<Hud | null>(null);
  const [feed, setFeed] = useState<Feed[]>([]);
  const [hitMark, setHitMark] = useState<{ k: number; head: boolean; kill: boolean } | null>(null);
  const [hurt, setHurt] = useState<{ k: number; ang: number }[]>([]);
  const [callout, setCallout] = useState<{ k: number; text: string; sub: string; color: string } | null>(null);
  const [board, setBoard] = useState(false);
  const [links, setLinks] = useState<Record<string, LinkState>>({});
  const [squad, setSquad] = useState(0);
  const [locked, setLocked] = useState(false);
  const banner = useRef<{ text: string; sub?: string; color: string; k: number } | null>(null);
  const [, force] = useState(0);
  const link = useRef<LiveLink | null>(null);
  const targets = useRef(new Map<number, { x: number; y: number; z: number; yaw: number; pitch: number }>());
  const radar = useRef(new Map<number, number>());
  const killed = useRef(new Set<string>());
  const streak = useRef(0);
  const shake = useRef(0);
  const camPos = useRef<V3>([0, 0, 0]);
  const dmgNums = useRef<{ el: HTMLDivElement; at: V3; born: number }[]>([]);

  // input
  const keys = useRef(new Set<string>());
  const look = useRef({ dx: 0, dy: 0 });
  const stick = useRef({ x: 0, y: 0, id: -1, ox: 0, oy: 0, lockZone: false });
  const sprintLock = useRef(false);
  const lookPtr = useRef({ id: -1, x: 0, y: 0 });
  /** Pointers holding a fire button, and the mouse button (pointer lock). Every release clears them. */
  const firePtrs = useRef(new Set<number>());
  const mouseFire = useRef(false);
  const pressed = useRef(false);
  const adsOn = useRef(false);
  const crouchOn = useRef(false);
  const proneOn = useRef(false);
  const jumpPress = useRef(false);
  const nadeMode = useRef(false);
  const nadeRelease = useRef(false);
  const reviveHold = useRef(false);
  const revivePtr = useRef(-1);

  const clearInput = () => {
    firePtrs.current.clear();
    mouseFire.current = false;
    pressed.current = false;
    adsOn.current = false;
    nadeMode.current = false;
    nadeRelease.current = false;
    reviveHold.current = false;
    sprintLock.current = false;
  };

  // ---------- events ----------
  const send = (msg: LiveMsg, reliable = false) => link.current?.send(msg, reliable);
  const broadcastPhase = () => {
    if (isHost) send({ t: 'ph', ph: M.phase, tl: r2(M.t), rd: M.round, sc: M.score, w: M.roundWinner, tm: M.fighters.map((f) => f.team), rdy: M.ready }, true);
  };
  const distTo = (p: { x: number; z: number }) => {
    const my = M.fighters[me]!;
    return Math.hypot(p.x - my.x, p.z - my.z);
  };
  const shotSound = (f: Fighter, w: WeaponId) => {
    const d = distTo(f);
    if (d < 45) sfx(WEAPONS[w].sound, Math.max(0.15, 1 - d / 55));
    else sfx('distant', Math.max(0.15, 1 - d / 140));
  };
  const hurtFrom = (by: number) => {
    const a = M.fighters[by]!;
    const my = M.fighters[me]!;
    const ang = Math.atan2(-(a.x - my.x), -(a.z - my.z)) - my.yaw;
    setHurt((x) => [...x.filter((h) => performance.now() - h.k < 1200), { k: performance.now(), ang }]);
    sfx('hit', 0.6);
    shake.current = Math.max(shake.current, 0.35);
    navigator.vibrate?.(30);
  };
  const damageNumber = (at: V3, dmg: number, head: boolean) => {
    const box = numbers.current;
    if (!box) return;
    const el = document.createElement('div');
    el.textContent = String(Math.max(1, Math.round(dmg)));
    el.style.cssText = `position:absolute;left:0;top:0;font-weight:900;font-size:${head ? 19 : 15}px;color:${head ? '#ff4d4d' : '#ffffff'};text-shadow:0 2px 3px rgba(0,0,0,.8);pointer-events:none;will-change:transform,opacity`;
    box.appendChild(el);
    dmgNums.current.push({ el, at: [at[0] + (Math.random() - 0.5) * 0.3, at[1] + 0.2, at[2]], born: performance.now() });
  };
  const addFeed = (by: number, to: number, w: FeedW, head: boolean, knock: boolean) => {
    const key = `${M.round}:${to}:k`;
    if (!knock && killed.current.has(key)) return;
    if (!knock) killed.current.add(key);
    setFeed((x) => [...x.slice(-4), { k: performance.now() + Math.random(), by, to, w, head, knock }]);
    const victim = M.fighters[to]!;
    if (knock) {
      victim.down = true;
      victim.bleed = BLEED;
    } else ((victim.alive = false), (victim.down = false), (victim.hp = 0));
    if (by === me && to !== me) {
      setHitMark({ k: performance.now(), head, kill: true });
      if (knock) {
        sfx('knock', 0.7);
        setCallout({ k: performance.now(), text: 'KNOCKED', sub: victim.name, color: '#ffd23f' });
      } else {
        streak.current++;
        sfx('power', 0.7);
        setCallout({ k: performance.now(), text: STREAK[Math.min(5, streak.current)]!, sub: victim.name + (head ? ' · headshot' : ''), color: streak.current > 1 ? '#ff5a3c' : '#ffffff' });
      }
    }
    if (to === me) {
      sfx(knock ? 'knock' : 'lose', 0.6);
      clearInput();
    }
  };

  const onPhase = () => {
    const my = M.fighters[me]!;
    const k = performance.now();
    clearInput();
    if (M.phase === 'count') {
      placeTeams(M);
      targets.current.clear();
      streak.current = 0;
      banner.current = { text: `Round ${M.round}`, sub: `First to ${firstTo} · ${MAP_NAMES[mapId]}`, color: '#ffffff', k };
      sfx('whoosh');
    } else if (M.phase === 'fight') {
      banner.current = { text: 'Fight!', color: TEAM_COLORS[my.team], k };
      sfx('level');
    } else if (M.phase === 'end') {
      const w = M.roundWinner;
      banner.current = w === -1 ? { text: 'Draw', color: '#ffffff', k } : w === my.team ? { text: 'Round won', sub: `${TEAM_NAMES[w]} squad`, color: '#7dffb0', k } : { text: 'Round lost', sub: `${TEAM_NAMES[w]} squad`, color: '#ff7a7a', k };
      sfx(w === my.team ? 'cheer' : 'lose', 0.7);
    } else if (M.phase === 'over') banner.current = null;
    force((x) => x + 1);
  };

  const onEvent = (e: MatchEvent) => {
    const v = view.current;
    switch (e.k) {
      case 'shot': {
        const f = M.fighters[e.shot.from]!;
        v?.shot({ from: e.shot.o, ends: e.ends, impacts: e.impacts, mine: e.shot.from === me, w: e.shot.w });
        if (e.shot.from !== me) shotSound(f, e.shot.w);
        if (f.team !== M.fighters[me]!.team) radar.current.set(f.i, performance.now());
        if (!net.solo && owns(e.shot.from)) send({ t: 'sh', i: e.shot.from, w: WCODE[e.shot.w], o: e.shot.o.map(r2), e: e.ends.slice(0, 3).map((p) => p.map(r2)), im: e.impacts.slice(0, 4).map((x) => [...x.at.map(r2), ...x.n]) });
        break;
      }
      case 'hit':
        v?.hit(e.hit.at, e.hit.head);
        if (e.by === me) {
          sfx(e.hit.head ? 'headshot' : 'hitmark');
          setHitMark({ k: performance.now(), head: e.hit.head, kill: false });
          damageNumber(e.hit.at, e.hit.dmg, e.hit.head);
        }
        if (e.hit.to === me) hurtFrom(e.by);
        if (!net.solo && !owns(e.hit.to)) send({ t: 'hit', by: e.by, to: e.hit.to, d: e.hit.dmg, h: e.hit.head ? 1 : 0, at: e.hit.at.map(r2) }, true);
        break;
      case 'down':
        addFeed(e.by, e.to, e.w, e.head, true);
        if (!net.solo) send({ t: 'dn', by: e.by, to: e.to, w: WCODE[e.w], h: e.head ? 1 : 0, rd: M.round }, true);
        if (isHost) checkRound(M, onEvent);
        break;
      case 'kill':
        addFeed(e.by, e.to, e.w, e.head, false);
        if (!net.solo) send({ t: 'kill', by: e.by, to: e.to, w: WCODE[e.w], h: e.head ? 1 : 0, rd: M.round }, true);
        break;
      case 'revive':
        if (owns(e.to)) {
          sfx('revive', e.to === me || e.by === me ? 0.8 : 0.4);
          if (e.to === me) setCallout({ k: performance.now(), text: 'REVIVED', sub: `by ${M.fighters[e.by]!.name}`, color: '#7dffb0' });
          if (!net.solo) send({ t: 'rvd', by: e.by, to: e.to }, true);
        } else if (!net.solo) send({ t: 'rv', by: e.by, to: e.to }, true);
        break;
      case 'nade':
        if (distTo(e.n) < 30) sfx('pin', 0.6);
        if (!net.solo && owns(e.n.by)) send({ t: 'gr', id: e.n.id, by: e.n.by, p: [r2(e.n.x), r2(e.n.y), r2(e.n.z)], v: [r2(e.n.vx), r2(e.n.vy), r2(e.n.vz)], f: e.n.fuse }, true);
        break;
      case 'boom': {
        v?.boom(e.at);
        const d = distTo({ x: e.at[0], z: e.at[2] });
        sfx('explode', Math.max(0.2, 1 - d / 60));
        shake.current = Math.max(shake.current, Math.max(0, 1.2 - d / 14));
        break;
      }
      case 'wall':
        sfx('wall', Math.max(0.2, 1 - distTo(M.fighters[e.by]!) / 40));
        if (!net.solo && owns(e.by)) send({ t: 'wl', id: e.s.id, tm: e.s.team, mn: e.box.min.map(r2), mx: e.box.max.map(r2) }, true);
        break;
      case 'wallHit':
        if (!net.solo) send({ t: 'wh', id: e.id, d: Math.round(e.dmg) }, true);
        break;
      case 'wallGone':
        sfx('thud', 0.4);
        break;
      case 'phase':
        onPhase();
        broadcastPhase();
        break;
    }
  };

  /** Move a player to the other squad: swap places with a computer player there, or cross if the sides stay even. */
  const switchTeam = (i: number) => {
    const f = M.fighters[i]!;
    const other = (1 - f.team) as 0 | 1;
    const bot = M.fighters.find((x) => x.team === other && x.bot);
    if (bot) bot.team = f.team;
    else if (M.fighters.filter((x) => x.team === other).length >= M.fighters.filter((x) => x.team === f.team).length) return;
    f.team = other;
    placeTeams(M);
    broadcastPhase();
    setSquad((x) => x + 1);
    sfx('turn');
  };

  // ---------- live link (online) ----------
  useEffect(() => {
    if (net.solo || !net.session) return;
    const humans = net.seats.filter((s, i) => !s.bot && i !== me).map((s) => s.id);
    const L = openLiveLink(net.session, net.seats[me]!.id, humans);
    link.current = L;
    const offState = L.onState(() => setLinks(L.state()));
    setLinks(L.state());
    const off = L.on((fromId, m) => {
      const from = net.seats.findIndex((s) => s.id === fromId);
      if (from < 0) return;
      // only a fighter's owner may speak for it: the host for computer players, a player for themself
      const speaksFor = (i: number) => (net.seats[i]?.bot ? from === botOwner() : i === from);
      switch (m.t) {
        case 'st':
          for (const e of (m.f as unknown[][]) ?? []) {
            const [i, x, y, z, yaw, pitch, flags, slot, hp, sl, ar] = e as [number, number, number, number, number, number, number, number, number, string, number];
            const f = M.fighters[i];
            if (!f || owns(i) || !speaksFor(i)) continue;
            targets.current.set(i, { x, y, z, yaw, pitch });
            f.crouch = !!(flags & FLAG.crouch);
            f.prone = !!(flags & FLAG.prone);
            f.ads = !!(flags & FLAG.ads);
            f.reloadT = flags & FLAG.reload ? 1 : 0;
            f.healT = flags & FLAG.heal ? 1 : 0;
            const was = standing(f);
            if (M.phase === 'fight' || M.phase === 'end') {
              f.alive = !!(flags & FLAG.alive);
              f.down = f.alive && !!(flags & FLAG.down);
            }
            if (f.down) f.bleed = hp;
            else f.hp = hp;
            f.armor = Number(ar) || 0;
            if (typeof sl === 'string' && sl.length === 3) f.slots = [...sl].map(gunFrom);
            f.slot = Math.max(0, Math.min(2, slot | 0));
            if (was !== standing(f) && isHost) checkRound(M, onEvent);
          }
          break;
        case 'sh': {
          const f = M.fighters[m.i as number];
          if (!f) return;
          const w = gunFrom(m.w);
          const ends = ((m.e as number[][]) ?? []).map((p) => p as V3);
          const impacts = ((m.im as number[][]) ?? []).map((x) => ({ at: [x[0]!, x[1]!, x[2]!] as V3, n: [x[3]!, x[4]!, x[5]!] as V3 }));
          view.current?.shot({ from: m.o as V3, ends, impacts, mine: false, w });
          shotSound(f, w);
          if (f.team !== M.fighters[me]!.team) radar.current.set(f.i, performance.now());
          break;
        }
        case 'hit': {
          const to = m.to as number;
          const by = m.by as number;
          if (!owns(to) || !M.fighters[by] || !speaksFor(by)) return;
          const h: Hit = { to, dmg: Math.min(250, Math.max(0, Number(m.d) || 0)), head: !!m.h, at: (m.at as V3) ?? [0, 0, 0] };
          view.current?.hit(h.at, h.head);
          if (to === me) hurtFrom(by);
          applyHit(M, by, h, onEvent);
          if (isHost) checkRound(M, onEvent);
          break;
        }
        case 'dn':
        case 'kill': {
          const by = m.by as number;
          const to = m.to as number;
          if (!M.fighters[by] || !M.fighters[to] || owns(to) || !speaksFor(to) || m.rd !== M.round) return;
          const knock = m.t === 'dn';
          if (knock) M.fighters[by]!.knocks++;
          else if (!killed.current.has(`${M.round}:${to}:k`)) {
            M.fighters[by]!.kills++;
            M.fighters[to]!.deaths++;
          }
          addFeed(by, to, WFROM[m.w as string] ?? 'rifle', !!m.h, knock);
          if (isHost) checkRound(M, onEvent);
          break;
        }
        case 'rv': // someone (or the host's computer player) finished reviving a fighter I run
          if (owns(m.to as number) && speaksFor(m.by as number)) applyRevive(M, m.by as number, m.to as number, onEvent);
          break;
        case 'rvd': {
          const f = M.fighters[m.to as number];
          if (f && !owns(f.i) && speaksFor(f.i)) ((f.down = false), sfx('revive', 0.4));
          break;
        }
        case 'gr': {
          const by = m.by as number;
          if (!M.fighters[by] || owns(by) || !speaksFor(by) || M.nades.some((n) => n.id === m.id)) return;
          const p = m.p as number[];
          const v = m.v as number[];
          const n: Nade = { id: String(m.id), by, x: p[0]!, y: p[1]!, z: p[2]!, vx: v[0]!, vy: v[1]!, vz: v[2]!, fuse: Number(m.f) || 2.5 };
          M.nades.push(n);
          if (distTo(n) < 30) sfx('pin', 0.6);
          break;
        }
        case 'wl': {
          const id = String(m.id);
          if (!speaksFor(Number(id.split('.')[0]))) return;
          remoteShield(M, id, m.tm ? 1 : 0, m.mn as V3, m.mx as V3);
          sfx('wall', 0.5);
          break;
        }
        case 'wh':
          hurtShield(M, String(m.id), Math.min(600, Math.max(0, Number(m.d) || 0)), onEvent);
          break;
        case 'ph': {
          if (from !== botOwner() || isHost) return;
          const ph = m.ph as Phase;
          const changed = ph !== M.phase || m.rd !== M.round;
          M.t = Number(m.tl) || 0;
          M.round = Number(m.rd) || 1;
          M.score = m.sc as [number, number];
          M.roundWinner = m.w as -1 | 0 | 1;
          const tm = m.tm as (0 | 1)[];
          if (Array.isArray(tm)) tm.forEach((t, i) => M.fighters[i] && (M.fighters[i]!.team = t ? 1 : 0));
          if (Array.isArray(m.rdy)) M.ready = (m.rdy as boolean[]).map(Boolean);
          if (changed) {
            M.phase = ph;
            onPhase();
          }
          setSquad((x) => x + 1);
          break;
        }
        case 'ready':
          if (!isHost) return;
          M.ready[from] = true;
          if (Array.isArray(m.sl)) M.fighters[from]!.slots = (m.sl as string[]).map(gunFrom);
          broadcastPhase();
          setSquad((x) => x + 1);
          break;
        case 'team':
          if (isHost && M.phase === 'squad') switchTeam(from);
          break;
      }
    });
    return () => {
      off();
      offState();
      L.close();
      link.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Where the crosshair points: from the camera, the first thing it meets (a body or the map); aimed from the eye. */
  const crosshairAim = (my: Fighter) => {
    const c = camPos.current;
    const d = forward(my.yaw, my.pitch);
    const probe = resolve(M.map, M.fighters, { from: my.i, w: 'sniper', o: c, dirs: [d] });
    const p = probe.ends[0]!;
    const e: V3 = [my.x, my.y + eyeHeight(my), my.z];
    const dx = p[0] - e[0];
    const dy = p[1] - e[1];
    const dz = p[2] - e[2];
    if (Math.hypot(dx, dy, dz) < 1.2) return { yaw: my.yaw, pitch: my.pitch };
    return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  };

  /** Touch aim assist: over an enemy the view slows, and while you look or fire it eases onto them. */
  const aimAssist = (my: Fighter, dt: number, active: boolean) => {
    if (!touchRef.current || !cfg.current.assist || !standing(my)) return 1;
    const c = camPos.current;
    let best: { dy: number; dp: number; err: number } | null = null;
    for (const o of M.fighters) {
      if (!o.alive || o.team === my.team) continue;
      const ty = o.y + (o.prone || o.down ? 0.3 : o.crouch ? 0.9 : 1.25);
      const dx = o.x - c[0];
      const dz = o.z - c[2];
      const dist = Math.hypot(dx, dz);
      if (dist > 70) continue;
      const dy = wrap(Math.atan2(-dx, -dz) - my.yaw);
      const dp = Math.atan2(ty - c[1], dist) - my.pitch;
      const err = Math.hypot(dy, dp);
      const reach = 0.04 + 0.8 / Math.max(3, dist);
      if (err > reach || (best && err > best.err)) continue;
      if (!los(M.map, [my.x, my.y + eyeHeight(my), my.z], [o.x, ty, o.z])) continue;
      best = { dy, dp, err };
    }
    if (!best) return 1;
    if (active) {
      const k = Math.min(1, dt * 5) * 0.6;
      my.yaw += best.dy * k;
      my.pitch += best.dp * k;
    }
    return 0.6;
  };

  // ---------- the game loop ----------
  useEffect(() => {
    let v: View;
    try {
      v = buildView(host.current!, map, net.seats.map((s) => s.name), M.fighters[me]!.team, touch);
      view.current = v;
    } catch (e) {
      console.error(e);
      setFailed(true);
      return;
    }
    let raf = 0;
    let last = performance.now();
    let sendAt = 0;
    let hudAt = 0;
    let stepAcc = 0;
    let zoom = 1;
    let eyeH = 1.62;
    let camDist = 2.6;
    let recoilDebt = 0;
    let orbit = 0;
    let lastStride = 0;
    let breath = 0;
    let phaseSentAt = 0;
    let wasUp = true;
    const my = M.fighters[me]!;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const fighting = M.phase === 'fight';
      const k = keys.current;
      if (wasUp && !standing(my)) clearInput();
      wasUp = standing(my);

      // movement input: keys, the joystick, and the sprint lock (push the stick past the top)
      const st = stick.current;
      if (st.id >= 0) sprintLock.current = false;
      const runLocked = sprintLock.current;
      const inp: MoveInput = {
        ...noInput(),
        fwd: runLocked ? 1 : Math.max(-1, Math.min(1, (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - st.y)),
        right: runLocked ? 0 : Math.max(-1, Math.min(1, (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + st.x)),
        jump: k.has('Space') || jumpPress.current,
        crouch: k.has('ControlLeft') || crouchOn.current,
        prone: proneOn.current,
        sprint: runLocked || k.has('ShiftLeft') || -st.y > 0.95,
      };
      jumpPress.current = false;
      if (M.phase === 'count') ((inp.fwd = 0), (inp.right = 0), (inp.jump = false));

      // looking: drag or mouse, scaled by the sensitivity setting and the zoom
      const moved = look.current.dx !== 0 || look.current.dy !== 0;
      const slow = aimAssist(my, dt, moved || firePtrs.current.size > 0);
      const sens = (cfg.current.sens * 0.0024 * slow) / Math.max(1, zoom * 0.8);
      my.yaw -= look.current.dx * sens;
      my.pitch = Math.max(-1.35, Math.min(1.35, my.pitch - look.current.dy * sens));
      look.current.dx = look.current.dy = 0;

      const w = weaponOf(my);
      let arc: V3[] | null = null;
      if ((fighting || M.phase === 'count') && my.alive) {
        my.ads = adsOn.current && standing(my) && !nadeMode.current && my.reloadT <= 0 && my.healT <= 0 && my.drawT <= 0;
        for (const ev of tickFighter(my, dt)) if (ev === 'shell') sfx('clack', 0.4);
        stepFighter(map, my, inp, dt);
        if (my.onGround && Math.floor(my.stride) !== lastStride) ((lastStride = Math.floor(my.stride)), sfx('step', 0.16));

        // revive a knocked teammate: hold the button (or F) near them
        if (fighting && standing(my) && reviveHold.current) {
          const mate = M.fighters.find((o) => o.alive && o.down && o.team === my.team && o.i !== me && Math.hypot(o.x - my.x, o.z - my.z) < REVIVE_REACH);
          if (mate) {
            my.reviveT += dt;
            if (my.reviveT >= REVIVE_TIME) {
              my.reviveT = 0;
              reviveHold.current = false;
              if (owns(mate.i)) applyRevive(M, me, mate.i, onEvent);
              else onEvent({ k: 'revive', by: me, to: mate.i });
              setCallout({ k: performance.now(), text: 'REVIVED', sub: mate.name, color: '#7dffb0' });
            }
          } else my.reviveT = 0;
        } else my.reviveT = 0;

        const held = firePtrs.current.size > 0 || mouseFire.current;
        if (fighting && standing(my) && nadeMode.current) {
          // grenade in hand: holding fire shows the arc (always shown with a mouse), letting go throws
          if (held || !touchRef.current) arc = nadeArc(map, throwNade(my, crosshairAim(my), 'preview'));
          if (nadeRelease.current) {
            nadeRelease.current = false;
            if (addNade(M, my, crosshairAim(my), onEvent)) sfx('whoosh', 0.6);
            nadeMode.current = false;
          }
        } else if (fighting && standing(my)) {
          nadeRelease.current = false;
          // automatic weapons fire while held; the others once per press
          const want = w.auto ? held : pressed.current;
          if (want) {
            const a = my.ammo[my.slot]!;
            if (a.mag <= 0 && my.reloadT <= 0) {
              if (pressed.current) sfx('empty');
              if (a.reserve > 0 && startReload(my)) sfx('reload');
            } else {
              const shot = fire(my, rand, crosshairAim(my));
              if (shot) {
                sfx(w.sound);
                if (w.id === 'sniper') setTimeout(() => sfx('bolt', 0.7), 450);
                const kick = w.recoil * (my.ads ? 0.65 : 1) * (my.crouch ? 0.75 : my.prone ? 0.55 : 1);
                my.pitch += kick;
                my.yaw += (rand() - 0.5) * kick * 0.6;
                recoilDebt += kick * 0.5;
                shake.current = Math.max(shake.current, w.id === 'sniper' || w.id === 'shotgun' ? 0.25 : 0.08);
                shoot(M, my, shot, onEvent, owns);
                if (isHost) checkRound(M, onEvent);
                if (my.ammo[my.slot]!.mag === 0 && my.ammo[my.slot]!.reserve > 0) setTimeout(() => startReload(my) && sfx('reload'), w.id === 'sniper' ? 500 : 150);
              }
            }
          }
        }
        pressed.current = false;
        // the gun settles back part of the way after the kick
        const back = Math.min(recoilDebt, dt * 0.4);
        my.pitch -= back;
        recoilDebt -= back;
        // a scope sways with your breathing (less crouched, hardly at all prone)
        if (my.ads && w.id === 'sniper') {
          breath += dt;
          const calm = my.prone ? 0.15 : my.crouch ? 0.4 : 1;
          my.yaw += Math.sin(breath * 1.3) * dt * 0.006 * calm;
          my.pitch += Math.cos(breath * 2.1) * dt * 0.005 * calm;
        }
      } else {
        my.ads = false;
        pressed.current = false;
      }

      // the host: round clock and computer players, 30 steps a second
      if (isHost) {
        stepAcc += dt;
        while (stepAcc >= 1 / 30) {
          stepAcc -= 1 / 30;
          hostStep(M, 1 / 30, rand, onEvent, owns);
          net.seats.forEach((s, i) => {
            if (s.left && M.fighters[i]!.alive && M.phase === 'fight') {
              M.fighters[i]!.alive = false;
              checkRound(M, onEvent);
            }
          });
        }
        if (now - phaseSentAt > 2000) ((phaseSentAt = now), broadcastPhase());
      } else M.t -= dt;
      // grenades, walls, bleeding out: on every device
      stepWorld(M, dt, onEvent, owns);
      if (isHost) checkRound(M, onEvent);

      // fighters run by other devices glide toward where they were last reported
      for (const [i, tg] of targets.current) {
        const f = M.fighters[i]!;
        const a = Math.min(1, dt * 14);
        const px = f.x;
        const pz = f.z;
        f.x += (tg.x - f.x) * a;
        f.y += (tg.y - f.y) * a;
        f.z += (tg.z - f.z) * a;
        f.vx = (f.x - px) / Math.max(dt, 1e-3);
        f.vz = (f.z - pz) / Math.max(dt, 1e-3);
        f.stride += Math.hypot(f.vx, f.vz) * dt * 1.6;
        f.yaw += wrap(tg.yaw - f.yaw) * a;
        f.pitch += (tg.pitch - f.pitch) * a;
      }

      // tell the others where my fighters are, 15 times a second
      if (!net.solo && now - sendAt > 66) {
        sendAt = now;
        const list = M.fighters
          .filter((f) => owns(f.i))
          .map((f) => [
            f.i, r2(f.x), r2(f.y), r2(f.z), r2(f.yaw), r2(f.pitch),
            (f.alive ? FLAG.alive : 0) | (f.crouch ? FLAG.crouch : 0) | (f.ads ? FLAG.ads : 0) | (f.reloadT > 0 ? FLAG.reload : 0) | (f.healT > 0 ? FLAG.heal : 0) | (f.prone ? FLAG.prone : 0) | (f.down ? FLAG.down : 0),
            f.slot, Math.round(f.down ? f.bleed : f.hp), f.slots.map((x) => WCODE[x]).join(''), Math.round(f.armor),
          ]);
        send({ t: 'st', f: list });
      }

      // camera: over the right shoulder (first person if chosen, and always through a scope), a teammate's
      // shoulder when you're out, a slow flyover between matches
      const scoped = my.ads && w.id === 'sniper';
      zoom += ((my.ads && fighting ? w.zoom : 1) - zoom) * Math.min(1, dt * 14);
      eyeH += (eyeHeight(my) - eyeH) * Math.min(1, dt * 10);
      shake.current = Math.max(0, shake.current - dt * 2.5);
      const sh = shake.current * shake.current * 0.05;
      const jit = () => (Math.random() - 0.5) * sh;
      let cam = { x: my.x, y: my.y + eyeH, z: my.z, yaw: my.yaw + jit(), pitch: my.pitch + jit(), zoom, thirdPerson: false };
      let spectating: string | null = null;
      const shoulder = (f: Fighter, eyeY: number, dist: number, side: number) => {
        const piv: V3 = [f.x, f.y + eyeY + 0.12, f.z];
        const b = forward(f.yaw, f.pitch);
        const rx = Math.cos(f.yaw);
        const rz = -Math.sin(f.yaw);
        const want: V3 = [piv[0] - b[0] * dist + rx * side, piv[1] - b[1] * dist + 0.38, piv[2] - b[2] * dist + rz * side];
        const dx = want[0] - piv[0];
        const dy = want[1] - piv[1];
        const dz = want[2] - piv[2];
        const L = Math.hypot(dx, dy, dz) || 1;
        const hit = raycast(map, piv, [dx / L, dy / L, dz / L], L);
        const t = hit ? Math.max(0.2, hit.t - 0.25) / L : 1;
        return { x: piv[0] + dx * t, y: Math.max(0.25, piv[1] + dy * t), z: piv[2] + dz * t };
      };
      if (M.phase === 'squad' || M.phase === 'over') {
        orbit += dt * 0.06;
        cam = { x: Math.sin(orbit) * 42, y: 22, z: Math.cos(orbit) * 30, yaw: orbit, pitch: -0.42, zoom: 1, thirdPerson: true };
      } else if (!my.alive) {
        const mate = M.fighters.find((f) => f.alive && f.team === my.team) ?? M.fighters.find((f) => f.alive);
        if (mate) {
          spectating = mate.name;
          const p = shoulder(mate, eyeHeight(mate), 3.2, 0.5);
          cam = { ...p, yaw: mate.yaw, pitch: mate.pitch * 0.8, zoom: 1, thirdPerson: true };
        }
      } else if (!scoped && !cfg.current.firstPerson) {
        camDist += ((my.down ? 3.1 : my.ads ? 1.5 : my.prone ? 2.4 : 2.9) - camDist) * Math.min(1, dt * 10);
        const p = shoulder(my, eyeH, camDist, my.ads ? 0.55 : 0.78);
        cam = { ...cam, ...p, thirdPerson: true };
      }
      camPos.current = [cam.x, cam.y, cam.z];
      const moving = Math.min(1, Math.hypot(my.vx, my.vz) / 5) * (my.onGround ? 1 : 0.2);
      v.frame(
        dt,
        my,
        M.fighters,
        cam,
        { reload: my.reloadT > 0 ? 1 - my.reloadT / Math.max(0.01, w.reload + 0.25) : 0, draw: my.drawT / Math.max(0.01, w.draw), recoil: 0, moving, heal: my.healT > 0 },
        { shields: M.shields.map((s) => ({ id: s.id, min: M.map.boxes[s.box]!.min, max: M.map.boxes[s.box]!.max, hp: s.hp, team: s.team })), nades: M.nades, arc },
      );

      // damage numbers float up from where they hit
      for (let i = dmgNums.current.length - 1; i >= 0; i--) {
        const d = dmgNums.current[i]!;
        const age = (now - d.born) / 1000;
        const p = age < 0.9 ? v.project([d.at[0], d.at[1] + age * 0.9, d.at[2]]) : null;
        if (!p) {
          d.el.remove();
          dmgNums.current.splice(i, 1);
          continue;
        }
        d.el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%,-50%) scale(${age < 0.12 ? 1.5 - age * 4 : 1})`;
        d.el.style.opacity = String(Math.min(1, 2.2 - age * 2.4));
      }

      // HUD, ten times a second
      if (now - hudAt > 100) {
        hudAt = now;
        const mate = standing(my) ? M.fighters.find((o) => o.alive && o.down && o.team === my.team && o.i !== me && Math.hypot(o.x - my.x, o.z - my.z) < REVIVE_REACH) : undefined;
        setHud({
          phase: M.phase,
          t: Math.max(0, M.t),
          round: M.round,
          score: [M.score[0], M.score[1]],
          hp: Math.round(my.hp),
          armor: Math.round(my.armor),
          helmet: my.helmet,
          alive: my.alive,
          down: my.down,
          bleed: my.bleed,
          slot: my.slot,
          slots: [...my.slots],
          ammo: my.ammo.map((a) => ({ ...a })),
          reloading: my.reloadT > 0 ? 1 - my.reloadT / Math.max(0.01, w.reload + 0.25) : 0,
          healing: my.healT,
          reviving: my.reviveT / REVIVE_TIME,
          canRevive: mate ? mate.name : null,
          medkits: my.medkits,
          grenades: my.grenades,
          walls: my.walls,
          zoom,
          ads: my.ads,
          crouch: my.crouch,
          prone: my.prone,
          nade: nadeMode.current,
          aliveA: alive(M, 0),
          aliveB: alive(M, 1),
          teamA: M.fighters.filter((f) => f.team === 0).length,
          teamB: M.fighters.filter((f) => f.team === 1).length,
          spread: (my.ads ? w.adsSpread : w.spread) * (1 + Math.hypot(my.vx, my.vz) / 5) + my.bloom,
          spectating,
          kills: my.kills,
        });
      }
    };
    raf = requestAnimationFrame(loop);
    const vis = () => {
      last = performance.now();
      keys.current.clear();
      clearInput();
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', vis);
      for (const d of dmgNums.current) d.el.remove();
      dmgNums.current = [];
      v.dispose();
      view.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- actions (buttons and keys) ----------
  const my = M.fighters[me]!;
  const act: Acts = {
    reload: () => startReload(my) && sfx('reload'),
    slot: (i: number) => {
      nadeMode.current = false;
      if (swapTo(my, i)) ((adsOn.current = false), sfx('clack', 0.5));
      force((x) => x + 1);
    },
    ads: () => {
      if (!standing(my) || nadeMode.current) return;
      adsOn.current = !adsOn.current;
      sfx('tap', 0.4);
    },
    crouch: () => {
      proneOn.current = false;
      crouchOn.current = !crouchOn.current;
      force((x) => x + 1);
    },
    prone: () => {
      crouchOn.current = false;
      proneOn.current = !proneOn.current;
      if (proneOn.current) sfx('thud', 0.25);
      force((x) => x + 1);
    },
    jump: () => {
      if (proneOn.current || crouchOn.current) ((proneOn.current = false), (crouchOn.current = false), force((x) => x + 1));
      else jumpPress.current = true;
    },
    heal: () => startHeal(my) && sfx('zap', 0.5),
    nade: () => {
      if (!standing(my) || my.grenades <= 0) return void sfx('error', 0.4);
      nadeMode.current = !nadeMode.current;
      adsOn.current = false;
      sfx('pin', 0.4);
      force((x) => x + 1);
    },
    wall: () => {
      if (M.phase !== 'fight' || !addShield(M, my, onEvent)) sfx('error', 0.4);
    },
    camera: () => setSettings((s) => ({ ...s, firstPerson: !s.firstPerson })),
  };
  const actRef = useRef(act);
  actRef.current = act;

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
  }, [settings]);

  // ---------- keyboard and mouse ----------
  useEffect(() => {
    const A = () => actRef.current;
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
      keys.current.add(e.code);
      if (e.repeat) return;
      const my = M.fighters[me]!;
      if (e.code === 'KeyR') A().reload();
      if (e.code in SLOT_KEYS) A().slot(SLOT_KEYS[e.code]!);
      if (e.code === 'KeyQ') A().slot(my.slot === 0 ? 1 : 0);
      if (e.code === 'KeyH') A().heal();
      if (e.code === 'KeyC') A().crouch();
      if (e.code === 'KeyZ') A().prone();
      if (e.code === 'KeyG') A().nade();
      if (e.code === 'KeyX') A().wall();
      if (e.code === 'KeyV') A().camera();
      if (e.code === 'KeyF') reviveHold.current = true;
      if (e.code === 'Tab') setBoard(true);
    };
    const up = (e: KeyboardEvent) => {
      keys.current.delete(e.code);
      if (e.code === 'Tab') setBoard(false);
      if (e.code === 'KeyF') reviveHold.current = false;
    };
    const lockedNow = () => document.pointerLockElement === host.current;
    const mm = (e: MouseEvent) => {
      if (!lockedNow()) return;
      look.current.dx += e.movementX;
      look.current.dy += e.movementY;
    };
    const md = (e: MouseEvent) => {
      if (!lockedNow()) return;
      if (e.button === 0) ((mouseFire.current = true), (pressed.current = true));
      if (e.button === 2) A().ads();
    };
    const mu = (e: MouseEvent) => {
      if (e.button === 0 && mouseFire.current) {
        mouseFire.current = false;
        if (nadeMode.current) nadeRelease.current = true;
      }
    };
    const wheel = (e: WheelEvent) => {
      if (!lockedNow()) return;
      const my = M.fighters[me]!;
      A().slot((my.slot + (e.deltaY > 0 ? 1 : 2)) % 3);
    };
    const lockChange = () => {
      const l = lockedNow();
      setLocked(l);
      if (!l) ((mouseFire.current = false), keys.current.clear());
    };
    const lockError = () => setNoLock(true);
    const blur = () => {
      keys.current.clear();
      clearInput();
    };
    // a finger or button lifted anywhere ends what it was doing (so nothing keeps firing on its own)
    const release = (e: PointerEvent) => {
      const id = e.pointerId;
      if (firePtrs.current.delete(id) && firePtrs.current.size === 0 && nadeMode.current) nadeRelease.current = true;
      if (stick.current.id === id) {
        if (stick.current.lockZone) ((sprintLock.current = true), sfx('tap', 0.4));
        stick.current = { x: 0, y: 0, id: -1, ox: 0, oy: 0, lockZone: false };
        force((x) => x + 1);
      }
      if (lookPtr.current.id === id) lookPtr.current.id = -1;
      if (revivePtr.current === id) ((revivePtr.current = -1), (reviveHold.current = false));
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('mousemove', mm);
    window.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    window.addEventListener('wheel', wheel, { passive: true });
    window.addEventListener('blur', blur);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    document.addEventListener('pointerlockchange', lockChange);
    document.addEventListener('pointerlockerror', lockError);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('mousemove', mm);
      window.removeEventListener('mousedown', md);
      window.removeEventListener('mouseup', mu);
      window.removeEventListener('wheel', wheel);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      document.removeEventListener('pointerlockchange', lockChange);
      document.removeEventListener('pointerlockerror', lockError);
      if (lockedNow()) document.exitPointerLock();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- touch (and the mouse without pointer lock): the left part moves, the right part looks ----------
  const moveStick = (p: { x: number; y: number }) => {
    const R = 54;
    const dx = p.x - stick.current.ox;
    const dy = p.y - stick.current.oy;
    const L = Math.hypot(dx, dy);
    const k = L > R ? R / L : 1;
    stick.current.x = (dx * k) / R;
    stick.current.y = (dy * k) / R;
    stick.current.lockZone = dy < -R * 1.55 && Math.abs(dx) < R;
  };
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && !touchUI) {
      if (M.phase !== 'fight' && M.phase !== 'count') return;
      const el = host.current as (HTMLElement & { requestPointerLock?: () => Promise<void> | void }) | null;
      if (!el?.requestPointerLock) return void setNoLock(true);
      try {
        const r = el.requestPointerLock();
        if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => setNoLock(true));
      } catch {
        setNoLock(true);
      }
      return;
    }
    const p = localPoint(e.currentTarget, e.clientX, e.clientY, rotated);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (p.x < p.w * 0.4 && p.y > p.h * 0.3 && stick.current.id < 0) {
      // the stick appears where you press, or snaps to its home spot if you press near it
      const hx = 84;
      const hy = p.h - 92;
      const near = Math.hypot(p.x - hx, p.y - hy) < 80;
      stick.current = { x: 0, y: 0, id: e.pointerId, ox: near ? hx : p.x, oy: near ? hy : p.y, lockZone: false };
      sprintLock.current = false;
      if (near) moveStick(p);
      force((x) => x + 1);
    } else if (lookPtr.current.id < 0) lookPtr.current = { id: e.pointerId, x: p.x, y: p.y };
  };
  const dragLook = (el: Element, e: React.PointerEvent) => {
    const p = localPoint(el, e.clientX, e.clientY, rotated);
    look.current.dx += (p.x - lookPtr.current.x) * 2.1;
    look.current.dy += (p.y - lookPtr.current.y) * 2.1;
    lookPtr.current.x = p.x;
    lookPtr.current.y = p.y;
  };
  const onMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && !touchUI) return;
    if (e.pointerId === stick.current.id) {
      moveStick(localPoint(e.currentTarget, e.clientX, e.clientY, rotated));
      force((x) => x + 1);
    } else if (e.pointerId === lookPtr.current.id) dragLook(e.currentTarget, e);
  };
  // the fire buttons also aim: drag on them to steer while shooting
  const fireDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    firePtrs.current.add(e.pointerId);
    pressed.current = true;
    const p = localPoint(host.current!, e.clientX, e.clientY, rotated);
    lookPtr.current = { id: e.pointerId, x: p.x, y: p.y };
  };
  const fireMove = (e: React.PointerEvent) => {
    if (e.pointerId === lookPtr.current.id) dragLook(host.current!, e);
  };
  const reviveDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    revivePtr.current = e.pointerId;
    reviveHold.current = true;
  };

  // ---------- result ----------
  const over = hud?.phase === 'over';
  const win = winnerOf(M);
  const myTeam = M.fighters[me]!.team;
  useResult(net, 'ridgeline', over, over ? M.fighters.filter((f) => f.team === win).map((f) => f.i) : [], over ? `${win === -1 ? 'Draw' : `${TEAM_NAMES[win as 0 | 1]} squad won`} · ${M.score[0]}–${M.score[1]}` : '');
  useEffect(() => {
    if (!hitMark) return;
    const t = setTimeout(() => setHitMark(null), hitMark.kill ? 520 : 220);
    return () => clearTimeout(t);
  }, [hitMark]);
  useEffect(() => {
    if (!callout) return;
    const t = setTimeout(() => setCallout(null), 1600);
    return () => clearTimeout(t);
  }, [callout]);

  const ready = () => {
    try {
      localStorage.setItem('games.ridgeline.loadout', JSON.stringify(mine.current.slice(0, 2)));
    } catch {
      /* private mode */
    }
    const f = M.fighters[me]!;
    f.slots = [...mine.current];
    f.ammo = f.slots.map((w) => ({ mag: WEAPONS[w].mag, reserve: WEAPONS[w].reserve }));
    M.ready[me] = true;
    sfx('match');
    if (isHost) broadcastPhase();
    else send({ t: 'ready', sl: mine.current.map((w) => WCODE[w]) }, true);
    setSquad((x) => x + 1);
  };

  if (failed) return <div className="absolute inset-0 grid place-items-center p-8 text-center text-[14px] muted">This device can’t show 3D graphics (WebGL is off or unsupported). Try another browser, or turn on hardware acceleration.</div>;

  const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const scoped = !!hud && hud.slots[hud.slot] === 'sniper' && hud.zoom > 2.2;
  const b = banner.current && performance.now() - banner.current.k < 2600 ? banner.current : null;
  const relayed = Object.values(links).filter((s) => s === 'relay').length;
  const inRound = !!hud && hud.phase !== 'squad' && hud.phase !== 'over';
  const playing = !!hud && (hud.phase === 'fight' || hud.phase === 'count') && hud.alive;

  return (
    <div className="absolute inset-0 select-none overflow-hidden bg-black text-white" style={{ touchAction: 'none' }} onContextMenu={(e) => e.preventDefault()}>
      <div ref={host} className="absolute inset-0" onPointerDown={onDown} onPointerMove={onMove} />
      <div ref={numbers} className="pointer-events-none absolute inset-0 overflow-hidden" />

      {scoped && (
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at center, transparent 0, transparent min(38vh,38vw), rgba(0,0,0,0.97) calc(min(38vh,38vw) + 2px))' }} />
          <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-black/90" />
          <div className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-black/90" />
          {[-3, -2, -1, 1, 2, 3].map((k) => (
            <div key={k} className="absolute left-1/2 top-1/2 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-black" style={{ marginTop: k * 22 }} />
          ))}
          <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-600" />
        </div>
      )}
      {hud && hud.alive && !hud.down && inRound && hud.hp < HP * 0.35 && <div className="pointer-events-none absolute inset-0 animate-pulse" style={{ boxShadow: `inset 0 0 ${130 - hud.hp}px rgba(200,0,0,${0.55 - hud.hp / 200})` }} />}
      {hud?.down && <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(circle at center, rgba(120,0,0,0.05) 30%, rgba(120,0,0,0.55))' }} />}
      {hud?.phase === 'fight' && hud.alive && !hud.down && !scoped && hud.healing <= 0 && (
        <div className="pointer-events-none absolute left-1/2 top-1/2">
          {hud.nade ? (
            <div className="absolute -left-3 -top-3 h-6 w-6 rounded-full border-2 border-amber-300/90" />
          ) : (
            [0, 90, 180, 270].map((r) => <div key={r} className="absolute h-[2px] w-[9px] bg-white shadow-[0_0_2px_black]" style={{ transform: `rotate(${r}deg) translateX(${5 + Math.min(40, (hud.spread * 600) / hud.zoom)}px)`, transformOrigin: '0 50%', left: 0, top: -1 }} />)
          )}
          <div className="absolute -left-[1.5px] -top-[1.5px] h-[3px] w-[3px] rounded-full bg-white shadow-[0_0_2px_black]" />
        </div>
      )}
      {hitMark && (
        <div key={hitMark.k} className="pointer-events-none absolute left-1/2 top-1/2" style={{ animation: 'pop 200ms ease-out' }}>
          {[45, 135, 225, 315].map((r) => (
            <div key={r} className="absolute h-[2.5px] w-[10px]" style={{ background: hitMark.kill ? '#ff4545' : hitMark.head ? '#ffd23f' : '#ffffff', transform: `rotate(${r}deg) translateX(7px)`, transformOrigin: '0 50%', left: 0, top: -1 }} />
          ))}
        </div>
      )}
      {hurt
        .filter((h) => performance.now() - h.k < 1200)
        .map((h) => (
          <div key={h.k} className="pointer-events-none absolute left-1/2 top-1/2 h-[min(46vh,46vw)] w-[min(46vh,46vw)]" style={{ transform: `translate(-50%,-50%) rotate(${-h.ang}rad)`, animation: 'fade 1.2s ease reverse forwards' }}>
            <div className="absolute left-1/2 top-0 h-10 w-24 -translate-x-1/2 rounded-[50%] border-t-[6px] border-red-500/80" />
          </div>
        ))}

      {/* top: score, round clock, squads still standing, my kills, the kill feed, the minimap */}
      {inRound && hud && (
        <div className="pointer-events-none absolute inset-x-0 top-1.5 flex items-start justify-center gap-2.5">
          <TeamPips n={hud.teamA} alive={hud.aliveA} team={0} />
          <div className="rounded-xl bg-black/55 px-3 py-1 text-center backdrop-blur">
            <div className="text-[15px] font-black tabular-nums tracking-wide">
              <span style={{ color: TEAM_COLORS[0] }}>{hud.score[0]}</span> <span className="text-white/50">–</span> <span style={{ color: TEAM_COLORS[1] }}>{hud.score[1]}</span>
            </div>
            <div className={`text-[11px] font-semibold tabular-nums ${hud.phase === 'fight' && hud.t < 20 ? 'text-red-400' : 'text-white/75'}`}>{hud.phase === 'fight' ? fmt(hud.t) : hud.phase === 'count' ? 'Get ready' : `Round ${hud.round}`}</div>
          </div>
          <TeamPips n={hud.teamB} alive={hud.aliveB} team={1} />
        </div>
      )}
      {inRound && hud && (
        <div className="pointer-events-none absolute right-2 top-1.5 flex items-center gap-1 rounded-lg bg-black/50 px-2 py-1 text-[12px] font-bold backdrop-blur">
          <span className="text-red-400">☠</span> {hud.kills}
        </div>
      )}
      <div className="pointer-events-none absolute right-2 top-10 flex flex-col items-end gap-1">
        {feed.slice(-5).map((f) => (
          <div key={f.k} className="animate-pop flex items-center gap-1.5 rounded-md bg-black/55 px-2 py-0.5 text-[11.5px] font-semibold backdrop-blur" style={{ outline: f.by === me || f.to === me ? '1px solid rgba(255,255,255,0.5)' : undefined }}>
            <span style={{ color: TEAM_COLORS[M.fighters[f.by]!.team] }}>{M.fighters[f.by]!.name}</span>
            <span className="font-mono text-[10px] text-white/80">{f.knock ? '⤓' : WICON[f.w]}</span>
            {f.head && <span title="Headshot">◎</span>}
            <span style={{ color: TEAM_COLORS[M.fighters[f.to]!.team] }}>{M.fighters[f.to]!.name}</span>
            {f.knock && <span className="text-[9.5px] text-amber-300">KNOCKED</span>}
          </div>
        ))}
      </div>
      {inRound && <Minimap M={M} me={me} radar={radar.current} />}

      {/* kill and knock callouts */}
      {callout && (
        <div key={callout.k} className="pointer-events-none absolute inset-x-0 top-[60%] text-center" style={{ animation: 'pop 300ms var(--ease-spring)' }}>
          <div className="text-[clamp(18px,4vw,28px)] font-black italic tracking-wide drop-shadow-[0_3px_6px_rgba(0,0,0,0.8)]" style={{ color: callout.color }}>
            {callout.text}
          </div>
          <div className="text-[12.5px] font-semibold text-white/85 drop-shadow">{callout.sub}</div>
        </div>
      )}

      {/* bottom centre: health, armour, and the weapon cards */}
      {inRound && hud?.alive && (
        <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1">
          {hud.down ? (
            <div className="pointer-events-none w-[240px] rounded-xl bg-black/60 px-3 py-1.5 text-center backdrop-blur">
              <div className="text-[12px] font-black text-red-400">KNOCKED DOWN</div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/15">
                <div className="h-full rounded-full bg-red-500 transition-all" style={{ width: `${(hud.bleed / BLEED) * 100}%` }} />
              </div>
              <div className="mt-1 text-[10.5px] text-white/70">Crawl to cover · a teammate can revive you</div>
            </div>
          ) : (
            <>
              <div className="pointer-events-none w-[min(300px,46vw)]">
                <div className="flex items-center gap-1.5 text-[10.5px] font-bold drop-shadow">
                  <span className="truncate">{my.name}</span>
                  {hud.helmet && <span title="Helmet">⛑</span>}
                  <span className="ml-auto tabular-nums">{hud.hp}</span>
                </div>
                <div className="relative mt-0.5 h-2.5 overflow-hidden rounded-sm bg-black/50 ring-1 ring-white/20">
                  <div className="h-full transition-all duration-200" style={{ width: `${(hud.hp / HP) * 100}%`, background: hud.hp > HP * 0.5 ? '#f2f2f2' : hud.hp > HP * 0.25 ? '#facc15' : '#f87171' }} />
                  {hud.healing > 0 && <div className="absolute inset-y-0 animate-pulse bg-green-400/60" style={{ left: `${(hud.hp / HP) * 100}%`, width: `${Math.min(100 - (hud.hp / HP) * 100, 40)}%` }} />}
                </div>
                <div className="mt-0.5 h-1 overflow-hidden rounded-sm bg-black/50">
                  <div className="h-full bg-sky-400 transition-all duration-200" style={{ width: `${(hud.armor / ARMOR) * 100}%` }} />
                </div>
              </div>
              <div className="flex items-end gap-1.5">
                {hud.slots.map((w, i) => (
                  <WeaponCard key={i} w={w} on={i === hud.slot && !hud.nade} ammo={hud.ammo[i]!} reload={i === hud.slot ? hud.reloading : 0} small={i === 2} onTap={() => act.slot(i)} keyHint={touchUI ? '' : String(i + 1)} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {hud && hud.reviving > 0 && <ProgressPill label="Reviving" v={hud.reviving} color="#7dffb0" />}
      {hud && hud.healing > 0 && hud.reviving <= 0 && <ProgressPill label="Using medkit" v={1 - hud.healing / 3} color="#4ade80" />}
      {hud?.spectating && hud.phase === 'fight' && !hud.alive && <div className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-[13px] font-semibold backdrop-blur">You’re out · watching {hud.spectating}</div>}
      {!net.solo && relayed > 0 && inRound && <div className="pointer-events-none absolute left-1/2 top-14 -translate-x-1/2 rounded-full bg-amber-500/80 px-3 py-0.5 text-[11px] font-semibold">No direct link to {relayed} player{relayed > 1 ? 's' : ''}: playing through the chat relay (slower)</div>}

      {hud?.canRevive && playing && !hud.down && (
        <button className="absolute bottom-[132px] left-1/2 -translate-x-1/2 rounded-full border-2 border-green-300/80 bg-green-500/35 px-4 py-2 text-[13px] font-black backdrop-blur active:scale-95" onPointerDown={reviveDown}>
          ✚ Hold to revive {hud.canRevive}
          {!touchUI && <span className="ml-1 text-[10px] text-white/70">(or hold F)</span>}
        </button>
      )}

      {touchUI && hud && playing && <TouchControls stick={stick.current} sprintLock={sprintLock.current} hud={hud} leftFire={settings.leftFire} onFireDown={fireDown} onFireMove={fireMove} act={act} onBoard={() => setBoard((x) => !x)} onSettings={() => setShowSettings(true)} />}
      {!touchUI && playing && hud?.phase === 'fight' && !hud.down && (
        <div className="pointer-events-none absolute bottom-24 right-2 flex flex-col items-end gap-1 text-[11px]">
          <KeyChip k="G" label={`Grenade ×${hud.grenades}`} on={hud.nade} />
          <KeyChip k="X" label={`Shield wall ×${hud.walls}`} />
          <KeyChip k="H" label={`Medkit ×${hud.medkits}`} />
          <KeyChip k="C / Z" label={hud.prone ? 'Prone' : hud.crouch ? 'Crouched' : 'Crouch / prone'} on={hud.crouch || hud.prone} />
        </div>
      )}
      {!touchUI && hud?.phase === 'fight' && !locked && hud.alive && (
        <div className="pointer-events-none absolute left-1/2 top-[38%] -translate-x-1/2 whitespace-nowrap rounded-xl bg-black/70 px-4 py-2 text-center text-[12.5px] leading-relaxed">
          <div className="text-[14px] font-bold">Click to play</div>
          WASD move · Shift sprint · Space jump · C crouch · Z prone · R reload · 1–3 weapons
          <br />
          Right click scope · G grenade · X shield wall · H medkit · F revive · V camera · Tab scores
        </div>
      )}
      {!touchUI && inRound && (
        <button className="absolute left-[160px] top-2 rounded-lg bg-black/50 px-2 py-1 text-[11px] font-bold backdrop-blur" onClick={() => setShowSettings(true)}>
          ⚙ Settings
        </button>
      )}

      {b && inRound && (
        <div key={b.k} className="pointer-events-none absolute inset-x-0 top-[24%] text-center" style={{ animation: 'pop 380ms var(--ease-spring)' }}>
          <div className="text-[clamp(28px,7vw,54px)] font-black uppercase italic tracking-tight drop-shadow-[0_4px_10px_rgba(0,0,0,0.7)]" style={{ color: b.color }}>
            {b.text}
          </div>
          {b.sub && <div className="text-[14px] font-semibold text-white/85 drop-shadow">{b.sub}</div>}
          {hud?.phase === 'count' && <div className="mt-1 text-[34px] font-black tabular-nums">{Math.max(1, Math.ceil(hud.t))}</div>}
        </div>
      )}

      {showSettings && <SettingsSheet s={settings} touch={touchUI} onChange={setSettings} onClose={() => setShowSettings(false)} />}
      {(board || over) && <Scoreboard M={M} me={me} over={over} win={win} myTeam={myTeam} onAgain={() => net.again()} />}
      {hud?.phase === 'squad' && (
        <SquadScreen
          key={squad}
          M={M}
          me={me}
          mapName={MAP_NAMES[mapId]!}
          firstTo={firstTo}
          t={hud.t}
          loadout={mine.current}
          setLoadout={(l) => {
            mine.current = [...l, 'pistol'];
            force((x) => x + 1);
          }}
          onSwitch={() => (isHost ? switchTeam(me) : send({ t: 'team' }, true))}
          onReady={ready}
          isReady={!!M.ready[me]}
          links={links}
          ids={net.seats.map((s) => s.id)}
          touch={touchUI}
        />
      )}
    </div>
  );
}

type Acts = Record<'reload' | 'ads' | 'crouch' | 'prone' | 'jump' | 'heal' | 'nade' | 'wall' | 'camera', () => unknown> & { slot: (i: number) => void };

function KeyChip({ k, label, on }: { k: string; label: string; on?: boolean }) {
  return (
    <div className={`flex items-center gap-1.5 rounded-md px-1.5 py-0.5 backdrop-blur ${on ? 'bg-amber-400/70 text-black' : 'bg-black/45'}`}>
      <span className="rounded bg-white/85 px-1 text-[10px] font-black text-black">{k}</span>
      {label}
    </div>
  );
}

function ProgressPill({ label, v, color }: { label: string; v: number; color: string }) {
  return (
    <div className="pointer-events-none absolute left-1/2 top-[56%] w-[200px] -translate-x-1/2 rounded-full bg-black/60 px-3 py-1.5 text-center backdrop-blur">
      <div className="text-[11px] font-bold">{label}</div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15">
        <div className="h-full rounded-full" style={{ width: `${Math.min(1, v) * 100}%`, background: color }} />
      </div>
    </div>
  );
}

function WeaponCard({ w, on, ammo, reload, small, onTap, keyHint }: { w: WeaponId; on: boolean; ammo: { mag: number; reserve: number }; reload: number; small: boolean; onTap: () => void; keyHint: string }) {
  return (
    <button onPointerDown={(e) => (e.stopPropagation(), onTap())} className={`relative overflow-hidden rounded-lg px-2 py-1 text-left backdrop-blur transition ${on ? 'bg-white/85 text-black ring-2 ring-amber-300' : 'bg-black/50 text-white'} ${small ? 'w-[74px]' : 'w-[104px]'}`}>
      <div className="flex items-center justify-between">
        <span className="font-mono text-[11px]">{WICON[w]}</span>
        {keyHint && <span className="text-[9px] opacity-60">{keyHint}</span>}
      </div>
      <div className="truncate text-[10px] font-bold">{WEAPONS[w].name.split(' ')[0]}</div>
      <div className="text-[13px] font-black leading-none tabular-nums">
        <span className={ammo.mag === 0 ? 'text-red-500' : ''}>{ammo.mag}</span>
        <span className="text-[10px] opacity-60"> / {ammo.reserve}</span>
      </div>
      {reload > 0 && <div className="absolute bottom-0 left-0 h-1 bg-amber-400" style={{ width: `${reload * 100}%` }} />}
    </button>
  );
}

function TeamPips({ n, alive, team }: { n: number; alive: number; team: 0 | 1 }) {
  return (
    <div className={`flex items-center gap-1 rounded-xl bg-black/45 px-2 py-1.5 backdrop-blur ${team ? 'flex-row-reverse' : ''}`}>
      <span className="text-[10px] font-black uppercase tracking-wider" style={{ color: TEAM_COLORS[team] }}>
        {TEAM_NAMES[team]}
      </span>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="h-3 w-2 rounded-sm transition-colors" style={{ background: i < alive ? TEAM_COLORS[team] : 'rgba(255,255,255,0.18)' }} />
      ))}
    </div>
  );
}

function Minimap({ M, me, radar }: { M: Match; me: number; radar: Map<number, number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bg = useMemo(() => {
    const c = document.createElement('canvas');
    const s = 2;
    c.width = M.map.hx * 2 * s;
    c.height = M.map.hz * 2 * s;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(20,24,20,0.75)';
    g.fillRect(0, 0, c.width, c.height);
    for (const b of M.map.boxes) {
      if (b.kind === 'wall' || b.kind === 'shield') continue;
      g.fillStyle = b.kind === 'roof' ? 'rgba(220,220,220,0.55)' : 'rgba(200,200,200,0.4)';
      g.fillRect((b.min[0] + M.map.hx) * s, (b.min[2] + M.map.hz) * s, (b.max[0] - b.min[0]) * s, (b.max[2] - b.min[2]) * s);
    }
    return c;
  }, [M.map]);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = ref.current;
      if (!c) return;
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(bg, 0, 0, c.width, c.height);
      const sx = c.width / (M.map.hx * 2);
      const sz = c.height / (M.map.hz * 2);
      const my = M.fighters[me]!;
      const now = performance.now();
      g.fillStyle = 'rgba(190,240,255,0.9)';
      for (const s of M.shields) {
        const b = M.map.boxes[s.box]!;
        g.fillRect((b.min[0] + M.map.hx) * sx, (b.min[2] + M.map.hz) * sz, Math.max(1.5, (b.max[0] - b.min[0]) * sx), Math.max(1.5, (b.max[2] - b.min[2]) * sz));
      }
      for (const f of M.fighters) {
        if (!f.alive || f.i === me) continue;
        const enemy = f.team !== my.team;
        if (enemy && now - (radar.get(f.i) ?? -1e9) > 1600) continue; // enemies show only when they fire
        g.fillStyle = f.down ? '#ff5a5a' : TEAM_COLORS[f.team];
        g.beginPath();
        g.arc((f.x + M.map.hx) * sx, (f.z + M.map.hz) * sz, enemy ? 3.4 : 2.6, 0, Math.PI * 2);
        g.fill();
      }
      g.save();
      g.translate((my.x + M.map.hx) * sx, (my.z + M.map.hz) * sz);
      g.rotate(-my.yaw);
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(0, -6);
      g.lineTo(4, 4);
      g.lineTo(-4, 4);
      g.fill();
      g.restore();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [bg, M, me, radar]);
  return <canvas ref={ref} width={150} height={93} className="pointer-events-none absolute left-2 top-2 rounded-lg border border-white/20" />;
}

function TouchControls(p: { stick: { x: number; y: number; id: number; ox: number; oy: number; lockZone: boolean }; sprintLock: boolean; hud: Hud; leftFire: boolean; onFireDown: (e: React.PointerEvent) => void; onFireMove: (e: React.PointerEvent) => void; act: Acts; onBoard: () => void; onSettings: () => void }) {
  const { hud, act } = p;
  const btn = 'absolute grid place-items-center rounded-full border border-white/30 bg-black/35 font-bold text-white backdrop-blur-sm active:scale-90 transition-transform';
  const tap = (fn: () => unknown) => ({ onPointerDown: (e: React.PointerEvent) => (e.stopPropagation(), e.preventDefault(), void fn()) });
  const R = 54;
  const down = hud.down;
  const count = (n: number) => <span className="absolute -bottom-1 -right-1 rounded-full bg-black/80 px-1 text-[9.5px]">{n}</span>;
  return (
    <>
      {/* joystick: home spot bottom-left, or wherever you press in the left part; past the top locks sprint */}
      {p.stick.id >= 0 ? (
        <div className="pointer-events-none absolute h-[108px] w-[108px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/35 bg-white/10" style={{ left: p.stick.ox, top: p.stick.oy }}>
          <div className={`absolute -top-[72px] left-1/2 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border-2 text-[13px] ${p.stick.lockZone ? 'border-amber-300 bg-amber-400/70' : 'border-white/40 bg-black/30'}`}>⇈</div>
          <div className="absolute left-1/2 top-1/2 h-12 w-12 rounded-full bg-white/70 shadow-lg" style={{ transform: `translate(calc(-50% + ${p.stick.x * R}px), calc(-50% + ${p.stick.y * R}px))` }} />
        </div>
      ) : (
        <div className="pointer-events-none absolute bottom-[38px] left-[30px] grid h-[108px] w-[108px] place-items-center rounded-full border-2 border-white/25 bg-white/5">
          <div className={`h-12 w-12 rounded-full ${p.sprintLock ? 'bg-amber-400/70' : 'bg-white/30'}`} />
          {p.sprintLock && <div className="absolute -top-6 whitespace-nowrap text-[11px] font-bold text-amber-300">SPRINT LOCKED</div>}
        </div>
      )}
      {!down && p.leftFire && (
        <div className={`${btn} bottom-[170px] left-[40px] h-[58px] w-[58px] border-red-300/60 bg-red-500/30 text-[13px]`} onPointerDown={p.onFireDown} onPointerMove={p.onFireMove}>
          {hud.nade ? '💣' : '◉'}
        </div>
      )}

      {!down && (
        <>
          {/* the main fire button (drag on it to aim), with scope, jump, crouch, prone around it */}
          <div className={`${btn} bottom-[64px] right-[22px] h-[92px] w-[92px] border-red-300/70 bg-red-500/35 text-[13px]`} onPointerDown={p.onFireDown} onPointerMove={p.onFireMove}>
            {hud.nade ? 'THROW' : 'FIRE'}
          </div>
          <button className={`${btn} bottom-[96px] right-[128px] h-[52px] w-[52px] text-[18px] ${hud.ads ? 'bg-amber-400/70' : ''}`} aria-label="Scope" {...tap(act.ads)}>
            ◎
          </button>
          <button className={`${btn} bottom-[166px] right-[118px] h-[50px] w-[50px] text-[16px]`} aria-label="Jump" {...tap(act.jump)}>
            ▲
          </button>
          <button className={`${btn} bottom-[16px] right-[128px] h-[48px] w-[48px] text-[15px] ${hud.crouch ? 'bg-amber-400/70' : ''}`} aria-label="Crouch" {...tap(act.crouch)}>
            ⌄
          </button>
          <button className={`${btn} bottom-[16px] right-[184px] h-[48px] w-[48px] text-[13px] ${hud.prone ? 'bg-amber-400/70' : ''}`} aria-label="Prone" {...tap(act.prone)}>
            ⎯
          </button>
          <button className={`${btn} bottom-[168px] right-[28px] h-[44px] w-[44px] text-[17px]`} aria-label="Reload" {...tap(act.reload)}>
            ⟳
          </button>
          <button className={`${btn} bottom-[226px] right-[84px] h-[46px] w-[46px] text-[15px] ${hud.nade ? 'bg-amber-400/70' : ''} ${hud.grenades ? '' : 'opacity-40'}`} aria-label="Grenade" {...tap(act.nade)}>
            💣{count(hud.grenades)}
          </button>
          <button className={`${btn} bottom-[226px] right-[28px] h-[46px] w-[46px] text-[15px] ${hud.walls ? '' : 'opacity-40'}`} aria-label="Shield wall" {...tap(act.wall)}>
            🛡{count(hud.walls)}
          </button>
          <button className={`${btn} bottom-[16px] right-[240px] h-[46px] w-[46px] text-[16px] ${hud.medkits ? '' : 'opacity-40'}`} aria-label="Medkit" {...tap(act.heal)}>
            ✚{count(hud.medkits)}
          </button>
        </>
      )}
      <div className="absolute right-[64px] top-1.5 flex gap-1.5">
        <button {...tap(act.camera)} aria-label="Camera" className="rounded-lg bg-black/45 px-2 py-1 text-[10.5px] font-bold backdrop-blur">
          👁
        </button>
        <button {...tap(p.onBoard)} className="rounded-lg bg-black/45 px-2 py-1 text-[10.5px] font-bold backdrop-blur">
          Scores
        </button>
        <button {...tap(p.onSettings)} aria-label="Settings" className="rounded-lg bg-black/45 px-2 py-1 text-[10.5px] font-bold backdrop-blur">
          ⚙
        </button>
      </div>
    </>
  );
}

function SettingsSheet({ s, touch, onChange, onClose }: { s: Settings; touch: boolean; onChange: (s: Settings) => void; onClose: () => void }) {
  const row = 'flex items-center justify-between gap-3 py-2 text-[13px]';
  const toggle = (on: boolean, fn: () => void) => (
    <button onClick={fn} className={`h-6 w-11 rounded-full p-0.5 transition ${on ? 'bg-green-500' : 'bg-white/25'}`}>
      <span className={`block h-5 w-5 rounded-full bg-white transition ${on ? 'translate-x-5' : ''}`} />
    </button>
  );
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-black/60 p-4" onPointerDown={(e) => e.stopPropagation()}>
      <div className="w-full max-w-[340px] rounded-2xl bg-[#15181c] p-4 shadow-2xl">
        <div className="mb-1 text-[16px] font-black">Settings</div>
        <div className={row}>
          <span>Look sensitivity</span>
          <input type="range" min={0.4} max={2.5} step={0.05} value={s.sens} onChange={(e) => onChange({ ...s, sens: Number(e.target.value) })} className="w-36" />
        </div>
        <div className={row}>
          <span>First-person camera</span>
          {toggle(s.firstPerson, () => onChange({ ...s, firstPerson: !s.firstPerson }))}
        </div>
        {touch && (
          <>
            <div className={row}>
              <span>Aim assist</span>
              {toggle(s.assist, () => onChange({ ...s, assist: !s.assist }))}
            </div>
            <div className={row}>
              <span>Left fire button</span>
              {toggle(s.leftFire, () => onChange({ ...s, leftFire: !s.leftFire }))}
            </div>
          </>
        )}
        <button onClick={onClose} className="mt-2 w-full rounded-full bg-white py-2 text-[14px] font-bold text-black">
          Done
        </button>
      </div>
    </div>
  );
}

function Stat({ label, v }: { label: string; v: number }) {
  return (
    <div className="flex items-center gap-1.5 text-[10px] text-white/70">
      <span className="w-[52px]">{label}</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
        <span className="block h-full rounded-full bg-white/85" style={{ width: `${Math.round(v * 100)}%` }} />
      </span>
    </div>
  );
}
// damage, fire rate, range, handling (for the loadout cards)
const STATS: Record<WeaponId, [number, number, number, number]> = {
  rifle: [0.45, 0.9, 0.6, 0.75],
  sniper: [1, 0.12, 1, 0.3],
  shotgun: [0.95, 0.25, 0.18, 0.7],
  pistol: [0.3, 0.6, 0.35, 0.95],
};

function SquadScreen(p: { M: Match; me: number; mapName: string; firstTo: number; t: number; loadout: WeaponId[]; setLoadout: (l: WeaponId[]) => void; onSwitch: () => void; onReady: () => void; isReady: boolean; links: Record<string, LinkState>; ids: string[]; touch: boolean }) {
  const { M, me } = p;
  const picked = p.loadout.slice(0, 2);
  const choose = (w: WeaponId) => {
    if (p.isReady || picked.includes(w)) return;
    sfx('tap', 0.5);
    p.setLoadout([picked[1]!, w]);
  };
  const side = (team: 0 | 1): ReactNode => (
    <div className="min-w-0 flex-1 rounded-2xl p-2.5" style={{ background: `linear-gradient(160deg, ${TEAM_COLORS[team]}33, rgba(0,0,0,0.35))`, border: `1px solid ${TEAM_COLORS[team]}66` }}>
      <div className="mb-1.5 text-[12px] font-black uppercase tracking-[0.18em]" style={{ color: TEAM_COLORS[team] }}>
        {TEAM_NAMES[team]} squad
      </div>
      {M.fighters
        .filter((f) => f.team === team)
        .map((f) => {
          const st = p.links[p.ids[f.i]!];
          return (
            <div key={f.i} className={`mb-1 flex items-center gap-2 rounded-lg px-2 py-1 text-[12.5px] ${f.i === me ? 'bg-white/20' : 'bg-black/25'}`}>
              <span className="grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold text-black" style={{ background: TEAM_COLORS[team] }}>
                {f.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold">{f.i === me ? `${f.name} (you)` : f.name}</span>
              {f.bot ? <span className="text-[10px] text-white/55">CPU</span> : st && <span className={`text-[10px] ${st === 'direct' ? 'text-green-300' : st === 'relay' ? 'text-amber-300' : 'text-white/50'}`}>{st === 'direct' ? 'linked' : st === 'relay' ? 'relay' : 'linking…'}</span>}
              <span className={`text-[11px] ${M.ready[f.i] ? 'text-green-300' : 'text-white/40'}`}>{M.ready[f.i] ? '✓' : '·'}</span>
            </div>
          );
        })}
    </div>
  );
  return (
    <div className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-gradient-to-b from-black/80 via-black/70 to-black/85 p-3 backdrop-blur-sm">
      <div className="flex items-baseline justify-between">
        <div>
          <div className="text-[20px] font-black italic tracking-tight">RIDGELINE</div>
          <div className="text-[11.5px] text-white/65">
            {p.mapName} · first to {p.firstTo} rounds · last squad standing
          </div>
        </div>
        <div className="text-right text-[11px] text-white/65">
          Starts in <span className="text-[16px] font-bold tabular-nums text-white">{Math.ceil(p.t)}</span>s
        </div>
      </div>
      <div className="mt-2 flex gap-2">
        {side(0)}
        {side(1)}
      </div>
      <div className="mt-2.5 text-[11px] font-bold uppercase tracking-wider text-white/60">Loadout · pick two, plus the P9 sidearm</div>
      <div className="text-[10.5px] text-white/50">Every round: vest and helmet, 2 grenades, 3 shield walls, 2 medkits</div>
      <div className="mt-1.5 grid grid-cols-3 gap-2">
        {PRIMARIES.map((w) => {
          const on = picked.includes(w);
          const W = WEAPONS[w];
          return (
            <button key={w} onClick={() => choose(w)} className={`rounded-xl p-2 text-left transition active:scale-[0.98] ${on ? 'bg-white/20 ring-2 ring-white' : 'bg-white/[0.06]'}`}>
              <div className="font-mono text-[13px] text-white/85">{WICON[w]}</div>
              <div className="text-[12.5px] font-bold">{W.name}</div>
              <div className="mb-1 text-[10px] text-white/60">
                {W.cls} · {W.mag} rounds{W.zoom > 2 ? ` · ${W.zoom.toFixed(0)}× scope` : ''}
              </div>
              <Stat label="Damage" v={STATS[w][0]} />
              <Stat label="Fire rate" v={STATS[w][1]} />
              <Stat label="Range" v={STATS[w][2]} />
              <Stat label="Handling" v={STATS[w][3]} />
            </button>
          );
        })}
      </div>
      {!p.touch && <div className="mt-2 text-[10.5px] text-white/55">Keys: WASD · Shift sprint · Space jump · C crouch · Z prone · R reload · 1–3 · right click scope · G grenade · X wall · H medkit · F revive · V camera</div>}
      <div className="mt-3 flex gap-2">
        <button onClick={p.onSwitch} disabled={p.isReady} className="flex-1 rounded-full bg-white/10 py-2.5 text-[13.5px] font-semibold disabled:opacity-40">
          Switch to {TEAM_NAMES[(1 - M.fighters[me]!.team) as 0 | 1]}
        </button>
        <button onClick={p.onReady} disabled={p.isReady} className="flex-[2] rounded-full py-2.5 text-[14px] font-black uppercase tracking-wide text-black disabled:opacity-60" style={{ background: TEAM_COLORS[M.fighters[me]!.team] }}>
          {p.isReady ? 'Ready · waiting for squads' : 'Ready'}
        </button>
      </div>
    </div>
  );
}

function Scoreboard({ M, me, over, win, myTeam, onAgain }: { M: Match; me: number; over: boolean; win: number; myTeam: 0 | 1; onAgain: () => void }) {
  const best = mvp(M);
  return (
    <div className={`absolute inset-0 z-30 flex flex-col items-center justify-center p-3 ${over ? 'bg-black/80 backdrop-blur-md' : 'pointer-events-none bg-black/45'}`}>
      {over && (
        <div className="mb-2 text-center" style={{ animation: 'pop 500ms var(--ease-spring)' }}>
          <div className="text-[clamp(30px,8vw,58px)] font-black uppercase italic leading-none tracking-tight" style={{ color: win === -1 ? '#fff' : win === myTeam ? '#ffd23f' : '#ff6b6b', textShadow: '0 4px 24px rgba(0,0,0,0.6)' }}>
            {win === -1 ? 'Draw' : win === myTeam ? 'Victory' : 'Defeat'}
          </div>
          <div className="mt-1 text-[13px] text-white/75">
            {TEAM_NAMES[0]} {M.score[0]} – {M.score[1]} {TEAM_NAMES[1]} · MVP <b style={{ color: TEAM_COLORS[best.team] }}>{best.name}</b> ({best.kills} kills, {Math.round(best.dmg)} damage)
          </div>
        </div>
      )}
      <div className="w-full max-w-[560px] overflow-hidden rounded-2xl bg-black/60">
        <div className="grid grid-cols-[1fr_40px_44px_40px_60px] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-wider text-white/55">
          <span>Player</span>
          <span className="text-right">K</span>
          <span className="text-right">Knk</span>
          <span className="text-right">D</span>
          <span className="text-right">Damage</span>
        </div>
        {([0, 1] as const).map((t) =>
          M.fighters
            .filter((f) => f.team === t)
            .sort((a, b) => b.kills - a.kills || b.dmg - a.dmg)
            .map((f) => (
              <div key={f.i} className={`grid grid-cols-[1fr_40px_44px_40px_60px] items-center px-3 py-1 text-[12.5px] ${f.i === me ? 'bg-white/15' : ''}`} style={{ borderLeft: `3px solid ${TEAM_COLORS[t]}` }}>
                <span className={`truncate font-semibold ${f.alive || over ? '' : 'line-through opacity-50'}`}>
                  {f.name}
                  {f.bot && <span className="ml-1 text-[10px] text-white/45">CPU</span>}
                  {f.down && !over && <span className="ml-1 text-[10px] text-red-400">knocked</span>}
                  {over && f === best && <span className="ml-1 text-[10px] text-amber-300">★ MVP</span>}
                </span>
                <span className="text-right tabular-nums">{f.kills}</span>
                <span className="text-right tabular-nums">{f.knocks}</span>
                <span className="text-right tabular-nums">{f.deaths}</span>
                <span className="text-right tabular-nums">{Math.round(f.dmg)}</span>
              </div>
            )),
        )}
      </div>
      {over && (
        <button onClick={onAgain} className="mt-3 rounded-full bg-white px-6 py-2.5 text-[14px] font-bold text-black active:scale-95">
          Play again
        </button>
      )}
    </div>
  );
}
