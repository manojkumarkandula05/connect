import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { localPoint, opt, type BoardProps } from './net';
import { useResult } from './TableKit';
import { sfx } from './audio';
import { openLiveLink, type LiveLink, type LiveMsg, type LinkState } from '../lib/livelink';
import { buildMap, MAP_NAMES, type V3 } from './ridgeline/world';
import { CROUCH_EYE, EYE, HP, PRIMARIES, WEAPONS, fire, resolve, startHeal, startReload, stepFighter, swapTo, tickFighter, weaponOf, type Fighter, type Hit, type MoveInput, type WeaponId } from './ridgeline/combat';
import { alive, applyHit, botLoadout, checkRound, createMatch, hostStep, mvp, placeTeams, winnerOf, type Match, type MatchEvent, type Phase } from './ridgeline/match';
import { TEAM_COLORS, TEAM_NAMES, buildView, type View } from './ridgeline/render';

/**
 * Ridgeline: two squads, a walled outpost, last team standing. Pick two primaries (carbine, scoped rifle
 * or breaching shotgun) plus a sidearm; the first squad to win the set number of rounds takes the match.
 *
 * Multiplayer: every player runs their own soldier and reports where it is many times a second over a
 * direct WebRTC data channel (keys agreed inside the end-to-end encrypted chat). The shooter decides what
 * their bullets hit, and whoever was hit applies the damage. The first player still in (the host) runs
 * the round clock and the computer players who fill empty places.
 */
const SLOT_KEYS: Record<string, number> = { Digit1: 0, Digit2: 1, Digit3: 2 };
const r2 = (v: number) => Math.round(v * 100) / 100;
const FLAG = { alive: 1, crouch: 2, ads: 4, reload: 8, heal: 16 };
const WCODE: Record<WeaponId, string> = { rifle: 'r', sniper: 's', shotgun: 'g', pistol: 'p' };
const WFROM: Record<string, WeaponId> = { r: 'rifle', s: 'sniper', g: 'shotgun', p: 'pistol' };
const WICON: Record<WeaponId, string> = { rifle: '▬▬╦', sniper: '━━━╤═', shotgun: '▬▬▬╗', pistol: '╦═' };

interface Feed {
  k: number;
  by: number;
  to: number;
  w: WeaponId;
  head: boolean;
}
interface Hud {
  phase: Phase;
  t: number;
  round: number;
  score: [number, number];
  hp: number;
  alive: boolean;
  slot: number;
  slots: WeaponId[];
  mag: number;
  reserve: number;
  reloading: number;
  healing: number;
  medkits: number;
  zoom: number;
  ads: boolean;
  aliveA: number;
  aliveB: number;
  teamA: number;
  teamB: number;
  spread: number;
  spectating: string | null;
}

export default function Ridgeline({ net, touch, rotated }: BoardProps) {
  const firstTo = opt(net, 'rounds', 2);
  const mapId = opt(net, 'map', 1);
  const skill = opt(net, 'skill', 2);
  const map = useMemo(() => buildMap(mapId), [mapId]);
  const me = net.me;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<View | null>(null);
  const [failed, setFailed] = useState(false);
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

  // input
  const keys = useRef(new Set<string>());
  const look = useRef({ dx: 0, dy: 0 });
  const stick = useRef({ x: 0, y: 0, id: -1, ox: 0, oy: 0 });
  const lookPtr = useRef({ id: -1, x: 0, y: 0 });
  const trigger = useRef({ held: false, pressed: false });
  const adsToggle = useRef(false);
  const crouchToggle = useRef(false);
  const jumpPress = useRef(false);

  // ---------- events ----------
  const send = (msg: LiveMsg, reliable = false) => link.current?.send(msg, reliable);
  const broadcastPhase = () => {
    if (isHost) send({ t: 'ph', ph: M.phase, tl: r2(M.t), rd: M.round, sc: M.score, w: M.roundWinner, tm: M.fighters.map((f) => f.team), rdy: M.ready }, true);
  };

  const shotSound = (f: Fighter, w: WeaponId) => {
    const my = M.fighters[me]!;
    const d = Math.hypot(f.x - my.x, f.z - my.z);
    if (d < 45) sfx(WEAPONS[w].sound, Math.max(0.15, 1 - d / 55));
    else sfx('distant', Math.max(0.15, 1 - d / 140));
  };
  const hurtFrom = (by: number) => {
    const a = M.fighters[by]!;
    const my = M.fighters[me]!;
    const ang = Math.atan2(-(a.x - my.x), -(a.z - my.z)) - my.yaw;
    setHurt((x) => [...x.filter((h) => performance.now() - h.k < 1200), { k: performance.now(), ang }]);
    sfx('hit', 0.6);
    navigator.vibrate?.(30);
  };
  const addFeed = (by: number, to: number, w: WeaponId, head: boolean) => {
    const key = `${M.round}:${to}`;
    if (killed.current.has(key)) return;
    killed.current.add(key);
    setFeed((x) => [...x.slice(-4), { k: performance.now() + Math.random(), by, to, w, head }]);
    const dead = M.fighters[to]!;
    dead.alive = false;
    dead.hp = 0;
    if (by === me && to !== me) {
      sfx('power', 0.7);
      setHitMark({ k: performance.now(), head, kill: true });
    }
    if (to === me) sfx('lose', 0.5);
  };

  const onPhase = () => {
    const my = M.fighters[me]!;
    const k = performance.now();
    if (M.phase === 'count') {
      placeTeams(M);
      targets.current.clear();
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
        }
        if (e.hit.to === me) hurtFrom(e.by);
        if (!net.solo && !owns(e.hit.to)) send({ t: 'hit', by: e.by, to: e.hit.to, d: e.hit.dmg, h: e.hit.head ? 1 : 0, at: e.hit.at.map(r2) }, true);
        break;
      case 'kill':
        addFeed(e.by, e.to, e.w, e.head);
        if (!net.solo) send({ t: 'kill', by: e.by, to: e.to, w: WCODE[e.w], h: e.head ? 1 : 0, rd: M.round }, true);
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
      switch (m.t) {
        case 'st':
          for (const e of (m.f as unknown[][]) ?? []) {
            const [i, x, y, z, yaw, pitch, flags, slot, hp, sl] = e as [number, number, number, number, number, number, number, number, number, string];
            const f = M.fighters[i];
            if (!f || owns(i)) continue;
            // only a fighter's owner may move it: the host for computer players, a player for themself
            if (net.seats[i]!.bot ? from !== botOwner() : i !== from) continue;
            targets.current.set(i, { x, y, z, yaw, pitch });
            f.crouch = !!(flags & FLAG.crouch);
            f.ads = !!(flags & FLAG.ads);
            f.reloadT = flags & FLAG.reload ? 1 : 0;
            f.healT = flags & FLAG.heal ? 1 : 0;
            const was = f.alive;
            if (M.phase === 'fight' || M.phase === 'end') f.alive = !!(flags & FLAG.alive);
            f.hp = hp;
            if (typeof sl === 'string' && sl.length === 3) f.slots = [...sl].map((c) => WFROM[c] ?? 'pistol');
            f.slot = Math.max(0, Math.min(2, slot | 0));
            if (was !== f.alive && isHost) checkRound(M, onEvent);
          }
          break;
        case 'sh': {
          const f = M.fighters[m.i as number];
          if (!f) return;
          const w = WFROM[m.w as string] ?? 'rifle';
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
          if (!owns(to) || !M.fighters[by]) return;
          const h: Hit = { to, dmg: Math.min(250, Math.max(0, Number(m.d) || 0)), head: !!m.h, at: (m.at as V3) ?? [0, 0, 0] };
          view.current?.hit(h.at, h.head);
          if (to === me) hurtFrom(by);
          applyHit(M, by, h, onEvent);
          if (isHost) checkRound(M, onEvent);
          break;
        }
        case 'kill': {
          const by = m.by as number;
          const to = m.to as number;
          if (!M.fighters[by] || !M.fighters[to] || owns(to) || m.rd !== M.round) return;
          if (!killed.current.has(`${M.round}:${to}`)) {
            M.fighters[by]!.kills++;
            M.fighters[to]!.deaths++;
          }
          addFeed(by, to, WFROM[m.w as string] ?? 'rifle', !!m.h);
          if (isHost) checkRound(M, onEvent);
          break;
        }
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
          if (Array.isArray(m.sl)) M.fighters[from]!.slots = (m.sl as string[]).map((c) => WFROM[c] ?? 'pistol');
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
    let eyeH = EYE;
    let recoilDebt = 0;
    let orbit = 0;
    let lastStride = 0;
    let breath = 0;
    let phaseSentAt = 0;
    const my = M.fighters[me]!;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const fighting = M.phase === 'fight';
      const k = keys.current;
      const inp: MoveInput = {
        fwd: (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - stick.current.y,
        right: (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + stick.current.x,
        jump: k.has('Space') || jumpPress.current,
        crouch: k.has('ControlLeft') || k.has('KeyC') || crouchToggle.current,
        sprint: k.has('ShiftLeft') || -stick.current.y > 0.92,
      };
      jumpPress.current = false;
      const sens = 1 / Math.max(1, zoom * 0.8);
      my.yaw -= look.current.dx * 0.0024 * sens;
      my.pitch = Math.max(-1.45, Math.min(1.45, my.pitch - look.current.dy * 0.0024 * sens));
      look.current.dx = look.current.dy = 0;

      if (fighting && my.alive) {
        my.ads = (k.has('Mouse2') || adsToggle.current) && my.reloadT <= 0 && my.healT <= 0 && my.drawT <= 0;
        for (const ev of tickFighter(my, dt)) if (ev === 'shell') sfx('clack', 0.4);
        stepFighter(map, my, inp, dt);
        if (my.onGround && Math.floor(my.stride) !== lastStride) ((lastStride = Math.floor(my.stride)), sfx('step', 0.18));
        const w = weaponOf(my);
        const want = w.auto ? trigger.current.held || k.has('Mouse0') : trigger.current.pressed;
        trigger.current.pressed = false;
        if (want) {
          const a = my.ammo[my.slot]!;
          if (a.mag <= 0 && my.reloadT <= 0) {
            sfx('empty');
            if (a.reserve > 0 && startReload(my)) sfx('reload');
          } else {
            const shot = fire(my, rand);
            if (shot) {
              sfx(w.sound);
              if (w.id === 'sniper') setTimeout(() => sfx('bolt', 0.7), 450);
              const kick = w.recoil * (my.ads ? 0.65 : 1) * (my.crouch ? 0.75 : 1);
              my.pitch += kick;
              my.yaw += (rand() - 0.5) * kick * 0.6;
              recoilDebt += kick * 0.45;
              const res = resolve(map, M.fighters, shot);
              onEvent({ k: 'shot', shot, ends: res.ends, impacts: res.impacts });
              for (const h of res.hits) {
                onEvent({ k: 'hit', by: me, hit: h });
                if (owns(h.to)) applyHit(M, me, h, onEvent);
              }
              if (isHost) checkRound(M, onEvent);
              if (my.ammo[my.slot]!.mag === 0 && my.ammo[my.slot]!.reserve > 0) setTimeout(() => startReload(my) && sfx('reload'), w.id === 'sniper' ? 500 : 150);
            }
          }
        }
        // the gun settles back part of the way after the kick
        const back = Math.min(recoilDebt, dt * 0.35);
        my.pitch -= back;
        recoilDebt -= back;
        // a scope sways with your breathing (less when crouched)
        if (my.ads && w.id === 'sniper') {
          breath += dt;
          my.yaw += Math.sin(breath * 1.3) * dt * 0.006 * (my.crouch ? 0.4 : 1);
          my.pitch += Math.cos(breath * 2.1) * dt * 0.005 * (my.crouch ? 0.4 : 1);
        }
      } else my.ads = false;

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
        f.yaw += ((((tg.yaw - f.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * a);
        f.pitch += (tg.pitch - f.pitch) * a;
      }

      // tell the others where my fighters are, 15 times a second
      if (!net.solo && now - sendAt > 66) {
        sendAt = now;
        const list = M.fighters
          .filter((f) => owns(f.i))
          .map((f) => [f.i, r2(f.x), r2(f.y), r2(f.z), r2(f.yaw), r2(f.pitch), (f.alive ? FLAG.alive : 0) | (f.crouch ? FLAG.crouch : 0) | (f.ads ? FLAG.ads : 0) | (f.reloadT > 0 ? FLAG.reload : 0) | (f.healT > 0 ? FLAG.heal : 0), f.slot, Math.round(f.hp), f.slots.map((w) => WCODE[w]).join('')]);
        send({ t: 'st', f: list });
      }

      // camera: first person, a teammate's shoulder when out, a slow flyover between matches
      const w = weaponOf(my);
      zoom += ((my.ads && fighting ? w.zoom : 1) - zoom) * Math.min(1, dt * 14);
      eyeH += ((my.crouch ? CROUCH_EYE : EYE) - eyeH) * Math.min(1, dt * 12);
      let cam = { x: my.x, y: my.y + eyeH, z: my.z, yaw: my.yaw, pitch: my.pitch, zoom, thirdPerson: false };
      let spectating: string | null = null;
      if (M.phase === 'squad' || M.phase === 'over') {
        orbit += dt * 0.06;
        cam = { x: Math.sin(orbit) * 42, y: 22, z: Math.cos(orbit) * 30, yaw: orbit, pitch: -0.42, zoom: 1, thirdPerson: true };
      } else if (!my.alive) {
        const mate = M.fighters.find((f) => f.alive && f.team === my.team) ?? M.fighters.find((f) => f.alive);
        if (mate) {
          spectating = mate.name;
          cam = { x: mate.x + Math.sin(mate.yaw) * 3.4, y: mate.y + 2.4, z: mate.z + Math.cos(mate.yaw) * 3.4, yaw: mate.yaw, pitch: -0.18, zoom: 1, thirdPerson: true };
        }
      }
      const moving = Math.min(1, Math.hypot(my.vx, my.vz) / 5) * (my.onGround ? 1 : 0.2);
      v.frame(dt, my, M.fighters, cam, { reload: my.reloadT > 0 ? 1 - my.reloadT / Math.max(0.01, w.reload + 0.25) : 0, draw: my.drawT / Math.max(0.01, w.draw), recoil: 0, moving, heal: my.healT > 0 });

      // HUD, ten times a second
      if (now - hudAt > 100) {
        hudAt = now;
        const a = my.ammo[my.slot]!;
        setHud({
          phase: M.phase,
          t: Math.max(0, M.t),
          round: M.round,
          score: [M.score[0], M.score[1]],
          hp: Math.round(my.hp),
          alive: my.alive,
          slot: my.slot,
          slots: [...my.slots],
          mag: a.mag,
          reserve: a.reserve,
          reloading: my.reloadT > 0 ? 1 - my.reloadT / Math.max(0.01, w.reload + 0.25) : 0,
          healing: my.healT,
          medkits: my.medkits,
          zoom,
          ads: my.ads,
          aliveA: alive(M, 0),
          aliveB: alive(M, 1),
          teamA: M.fighters.filter((f) => f.team === 0).length,
          teamB: M.fighters.filter((f) => f.team === 1).length,
          spread: (my.ads ? w.adsSpread : w.spread) * (1 + Math.hypot(my.vx, my.vz) / 5) + my.bloom,
          spectating,
        });
      }
    };
    raf = requestAnimationFrame(loop);
    const vis = () => void (last = performance.now());
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', vis);
      v.dispose();
      view.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- keyboard and mouse ----------
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const my = M.fighters[me]!;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
      keys.current.add(e.code);
      if (e.repeat) return;
      if (e.code === 'KeyR' && startReload(my)) sfx('reload');
      if (e.code in SLOT_KEYS && swapTo(my, SLOT_KEYS[e.code]!)) sfx('clack', 0.5);
      if (e.code === 'KeyQ' && swapTo(my, my.slot === 0 ? 1 : 0)) sfx('clack', 0.5);
      if ((e.code === 'KeyH' || e.code === 'KeyF') && startHeal(my)) sfx('zap', 0.5);
      if (e.code === 'Tab') setBoard(true);
    };
    const up = (e: KeyboardEvent) => {
      keys.current.delete(e.code);
      if (e.code === 'Tab') setBoard(false);
    };
    const lockedNow = () => document.pointerLockElement === host.current;
    const mm = (e: MouseEvent) => {
      if (!lockedNow()) return;
      look.current.dx += e.movementX;
      look.current.dy += e.movementY;
    };
    const md = (e: MouseEvent) => {
      if (!lockedNow()) return;
      keys.current.add(`Mouse${e.button}`);
      if (e.button === 0) trigger.current.pressed = true;
    };
    const mu = (e: MouseEvent) => keys.current.delete(`Mouse${e.button}`);
    const wheel = (e: WheelEvent) => {
      if (!lockedNow()) return;
      const my = M.fighters[me]!;
      if (swapTo(my, (my.slot + (e.deltaY > 0 ? 1 : 2)) % 3)) sfx('clack', 0.5);
    };
    const lockChange = () => setLocked(lockedNow());
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('mousemove', mm);
    window.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    window.addEventListener('wheel', wheel, { passive: true });
    window.addEventListener('blur', blur);
    document.addEventListener('pointerlockchange', lockChange);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('mousemove', mm);
      window.removeEventListener('mousedown', md);
      window.removeEventListener('mouseup', mu);
      window.removeEventListener('wheel', wheel);
      window.removeEventListener('blur', blur);
      document.removeEventListener('pointerlockchange', lockChange);
      if (lockedNow()) document.exitPointerLock();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- touch: the left part moves (a stick appears where you press), the right part looks ----------
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') {
      if (M.phase === 'fight' || M.phase === 'count') void host.current?.requestPointerLock?.();
      return;
    }
    const p = localPoint(e.currentTarget, e.clientX, e.clientY, rotated);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (p.x < p.w * 0.42 && stick.current.id < 0) stick.current = { x: 0, y: 0, id: e.pointerId, ox: p.x, oy: p.y };
    else if (lookPtr.current.id < 0) lookPtr.current = { id: e.pointerId, x: p.x, y: p.y };
  };
  const dragLook = (el: Element, e: React.PointerEvent) => {
    const p = localPoint(el, e.clientX, e.clientY, rotated);
    look.current.dx += (p.x - lookPtr.current.x) * 2.1;
    look.current.dy += (p.y - lookPtr.current.y) * 2.1;
    lookPtr.current.x = p.x;
    lookPtr.current.y = p.y;
  };
  const onMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    if (e.pointerId === stick.current.id) {
      const p = localPoint(e.currentTarget, e.clientX, e.clientY, rotated);
      const R = 52;
      const dx = p.x - stick.current.ox;
      const dy = p.y - stick.current.oy;
      const L = Math.hypot(dx, dy);
      const k = L > R ? R / L : 1;
      stick.current.x = (dx * k) / R;
      stick.current.y = (dy * k) / R;
      force((x) => x + 1);
    } else if (e.pointerId === lookPtr.current.id) dragLook(e.currentTarget, e);
  };
  const onUp = (e: React.PointerEvent) => {
    if (e.pointerId === stick.current.id) ((stick.current = { x: 0, y: 0, id: -1, ox: 0, oy: 0 }), force((x) => x + 1));
    if (e.pointerId === lookPtr.current.id) lookPtr.current.id = -1;
  };
  // the fire button also aims: drag on it to steer while shooting
  const fireDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    trigger.current.held = true;
    trigger.current.pressed = true;
    const p = localPoint(host.current!, e.clientX, e.clientY, rotated);
    lookPtr.current = { id: e.pointerId, x: p.x, y: p.y };
  };
  const fireMove = (e: React.PointerEvent) => {
    if (e.pointerId === lookPtr.current.id) dragLook(host.current!, e);
  };
  const fireUp = (e: React.PointerEvent) => {
    trigger.current.held = false;
    if (e.pointerId === lookPtr.current.id) lookPtr.current.id = -1;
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

  const my = M.fighters[me]!;
  const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const scoped = !!hud && hud.slots[hud.slot] === 'sniper' && hud.zoom > 2.2;
  const b = banner.current && performance.now() - banner.current.k < 2600 ? banner.current : null;
  const relayed = Object.values(links).filter((s) => s === 'relay').length;
  const inRound = !!hud && hud.phase !== 'squad' && hud.phase !== 'over';

  return (
    <div className="absolute inset-0 select-none overflow-hidden bg-black text-white" style={{ touchAction: 'none' }}>
      <div ref={host} className="absolute inset-0" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onContextMenu={(e) => e.preventDefault()} />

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
      {hud && hud.alive && inRound && hud.hp < 40 && <div className="pointer-events-none absolute inset-0 animate-pulse" style={{ boxShadow: `inset 0 0 ${120 - hud.hp * 2}px rgba(200,0,0,${0.55 - hud.hp / 100})` }} />}
      {hud?.phase === 'fight' && hud.alive && !scoped && hud.healing <= 0 && (
        <div className="pointer-events-none absolute left-1/2 top-1/2">
          {[0, 90, 180, 270].map((r) => (
            <div key={r} className="absolute h-[2px] w-[9px] bg-white shadow-[0_0_2px_black]" style={{ transform: `rotate(${r}deg) translateX(${6 + Math.min(40, (hud.spread * 600) / hud.zoom)}px)`, transformOrigin: '0 50%', left: 0, top: -1 }} />
          ))}
          <div className="absolute -left-[1px] -top-[1px] h-[2px] w-[2px] bg-white" />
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
      <div className="pointer-events-none absolute right-2 top-12 flex flex-col items-end gap-1">
        {feed.slice(-5).map((f) => (
          <div key={f.k} className="animate-pop flex items-center gap-1.5 rounded-md bg-black/55 px-2 py-0.5 text-[11.5px] font-semibold backdrop-blur" style={{ outline: f.by === me || f.to === me ? '1px solid rgba(255,255,255,0.5)' : undefined }}>
            <span style={{ color: TEAM_COLORS[M.fighters[f.by]!.team] }}>{M.fighters[f.by]!.name}</span>
            <span className="font-mono text-[10px] text-white/80">{WICON[f.w]}</span>
            {f.head && <span title="Headshot">◎</span>}
            <span style={{ color: TEAM_COLORS[M.fighters[f.to]!.team] }}>{M.fighters[f.to]!.name}</span>
          </div>
        ))}
      </div>
      {inRound && <Minimap M={M} me={me} radar={radar.current} />}

      {inRound && hud?.alive && (
        <>
          <div className="pointer-events-none absolute bottom-2 left-2 w-[150px] rounded-xl bg-black/50 px-2.5 py-1.5 backdrop-blur">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span>HEALTH</span>
              <span className="tabular-nums">{hud.hp}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full transition-all duration-200" style={{ width: `${(hud.hp / HP) * 100}%`, background: hud.hp > 60 ? '#4ade80' : hud.hp > 30 ? '#facc15' : '#f87171' }} />
            </div>
            <div className="mt-1 text-[10.5px] text-white/65">{hud.healing > 0 ? <span className="text-green-300">Healing… {hud.healing.toFixed(1)}s</span> : `Medkits ${hud.medkits}`}</div>
          </div>
          <div className={`pointer-events-none absolute bottom-2 rounded-xl bg-black/50 px-3 py-1.5 text-right backdrop-blur ${touch ? 'left-[166px]' : 'right-2'}`}>
            <div className="text-[11px] font-semibold text-white/75">{WEAPONS[hud.slots[hud.slot]!].name}</div>
            <div className="text-[22px] font-black leading-none tabular-nums">
              <span className={hud.mag === 0 ? 'text-red-400' : ''}>{hud.mag}</span>
              <span className="text-[13px] text-white/60"> / {hud.reserve}</span>
            </div>
            {hud.reloading > 0 && (
              <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/15">
                <div className="h-full bg-white" style={{ width: `${hud.reloading * 100}%` }} />
              </div>
            )}
          </div>
        </>
      )}
      {hud?.spectating && hud.phase === 'fight' && !hud.alive && <div className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-[13px] font-semibold backdrop-blur">You’re out · watching {hud.spectating}</div>}
      {!net.solo && relayed > 0 && inRound && <div className="pointer-events-none absolute left-1/2 top-14 -translate-x-1/2 rounded-full bg-amber-500/80 px-3 py-0.5 text-[11px] font-semibold">No direct link to {relayed} player{relayed > 1 ? 's' : ''}: playing through the chat relay (slower)</div>}

      {touch && hud && (hud.phase === 'fight' || hud.phase === 'count') && hud.alive && (
        <TouchControls
          stick={stick.current}
          slots={hud.slots}
          slot={hud.slot}
          medkits={hud.medkits}
          ads={hud.ads}
          crouch={crouchToggle.current}
          onFireDown={fireDown}
          onFireMove={fireMove}
          onFireUp={fireUp}
          onAds={() => ((adsToggle.current = !adsToggle.current), sfx('tap', 0.4))}
          onJump={() => (jumpPress.current = true)}
          onCrouch={() => ((crouchToggle.current = !crouchToggle.current), force((x) => x + 1))}
          onReload={() => startReload(my) && sfx('reload')}
          onHeal={() => startHeal(my) && sfx('zap', 0.5)}
          onSlot={(i) => {
            if (swapTo(my, i)) ((adsToggle.current = false), sfx('clack', 0.5));
          }}
          onBoard={() => setBoard((x) => !x)}
        />
      )}
      {!touch && hud?.phase === 'fight' && !locked && hud.alive && (
        <div className="pointer-events-none absolute bottom-16 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/65 px-4 py-1.5 text-[12.5px]">Click to aim · WASD move · Shift sprint · R reload · 1–3 weapons · right click scope · H heal · Tab scores</div>
      )}

      {b && inRound && (
        <div key={b.k} className="pointer-events-none absolute inset-x-0 top-[30%] text-center" style={{ animation: 'pop 380ms var(--ease-spring)' }}>
          <div className="text-[clamp(28px,7vw,54px)] font-black uppercase italic tracking-tight drop-shadow-[0_4px_10px_rgba(0,0,0,0.7)]" style={{ color: b.color }}>
            {b.text}
          </div>
          {b.sub && <div className="text-[14px] font-semibold text-white/85 drop-shadow">{b.sub}</div>}
          {hud?.phase === 'count' && <div className="mt-1 text-[34px] font-black tabular-nums">{Math.max(1, Math.ceil(hud.t))}</div>}
        </div>
      )}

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
        />
      )}
    </div>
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
      if (b.kind === 'wall') continue;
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
      for (const f of M.fighters) {
        if (!f.alive || f.i === me) continue;
        const enemy = f.team !== my.team;
        if (enemy && now - (radar.get(f.i) ?? -1e9) > 1600) continue; // enemies show only when they fire
        g.fillStyle = TEAM_COLORS[f.team];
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

function TouchControls(p: {
  stick: { x: number; y: number; id: number; ox: number; oy: number };
  slots: WeaponId[];
  slot: number;
  medkits: number;
  ads: boolean;
  crouch: boolean;
  onFireDown: (e: React.PointerEvent) => void;
  onFireMove: (e: React.PointerEvent) => void;
  onFireUp: (e: React.PointerEvent) => void;
  onAds: () => void;
  onJump: () => void;
  onCrouch: () => void;
  onReload: () => void;
  onHeal: () => void;
  onSlot: (i: number) => void;
  onBoard: () => void;
}) {
  const btn = 'grid place-items-center rounded-full border border-white/25 bg-black/40 text-[13px] font-bold text-white backdrop-blur active:scale-95';
  const tap = (fn: () => void) => ({ onPointerDown: (e: React.PointerEvent) => (e.stopPropagation(), fn()) });
  return (
    <>
      {p.stick.id >= 0 ? (
        <div className="pointer-events-none absolute h-[104px] w-[104px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/30 bg-white/10" style={{ left: p.stick.ox, top: p.stick.oy }}>
          <div className="absolute left-1/2 top-1/2 h-11 w-11 rounded-full bg-white/60" style={{ transform: `translate(calc(-50% + ${p.stick.x * 52}px), calc(-50% + ${p.stick.y * 52}px))` }} />
        </div>
      ) : (
        <div className="pointer-events-none absolute bottom-[24%] left-[10%] grid h-[90px] w-[90px] place-items-center rounded-full border-2 border-dashed border-white/25 text-[10px] text-white/50">MOVE</div>
      )}
      <div className="absolute bottom-3 right-3 flex items-end gap-2.5">
        <div className="flex flex-col gap-2.5">
          <button className={`${btn} h-12 w-12`} aria-label="Reload" {...tap(p.onReload)}>
            ⟳
          </button>
          <button className={`${btn} h-12 w-12 ${p.crouch ? 'bg-white/40' : ''}`} aria-label="Crouch" {...tap(p.onCrouch)}>
            ▼
          </button>
        </div>
        <div className="flex flex-col items-center gap-2.5">
          <button className={`${btn} h-12 w-12 ${p.ads ? 'bg-amber-400/70' : ''}`} aria-label="Aim down sights" {...tap(p.onAds)}>
            ◎
          </button>
          <div className={`${btn} h-[84px] w-[84px] bg-red-500/45 text-[14px]`} onPointerDown={p.onFireDown} onPointerMove={p.onFireMove} onPointerUp={p.onFireUp} onPointerCancel={p.onFireUp}>
            FIRE
          </div>
        </div>
        <div className="flex flex-col gap-2.5">
          <button className={`${btn} h-12 w-12`} aria-label="Jump" {...tap(p.onJump)}>
            ▲
          </button>
          <button className={`${btn} h-12 w-12 text-[12px]`} aria-label="Heal" {...tap(p.onHeal)}>
            ✚{p.medkits}
          </button>
        </div>
      </div>
      <div className="absolute right-2 top-[112px] flex flex-col gap-1.5">
        {p.slots.map((w, i) => (
          <button key={i} {...tap(() => p.onSlot(i))} className={`rounded-lg px-2 py-1 text-left text-[10.5px] font-bold backdrop-blur ${i === p.slot ? 'bg-white/85 text-black' : 'bg-black/45 text-white'}`}>
            <span className="font-mono">{WICON[w]}</span> {WEAPONS[w].name.split(' ')[0]}
          </button>
        ))}
        <button {...tap(p.onBoard)} className="rounded-lg bg-black/45 px-2 py-1 text-[10.5px] font-bold backdrop-blur">
          Scores
        </button>
      </div>
    </>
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

function SquadScreen(p: { M: Match; me: number; mapName: string; firstTo: number; t: number; loadout: WeaponId[]; setLoadout: (l: WeaponId[]) => void; onSwitch: () => void; onReady: () => void; isReady: boolean; links: Record<string, LinkState>; ids: string[] }) {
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
        <div className="grid grid-cols-[1fr_44px_44px_60px] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-wider text-white/55">
          <span>Player</span>
          <span className="text-right">K</span>
          <span className="text-right">D</span>
          <span className="text-right">Damage</span>
        </div>
        {([0, 1] as const).map((t) =>
          M.fighters
            .filter((f) => f.team === t)
            .sort((a, b) => b.kills - a.kills || b.dmg - a.dmg)
            .map((f) => (
              <div key={f.i} className={`grid grid-cols-[1fr_44px_44px_60px] items-center px-3 py-1 text-[12.5px] ${f.i === me ? 'bg-white/15' : ''}`} style={{ borderLeft: `3px solid ${TEAM_COLORS[t]}` }}>
                <span className={`truncate font-semibold ${f.alive || over ? '' : 'line-through opacity-50'}`}>
                  {f.name}
                  {f.bot && <span className="ml-1 text-[10px] text-white/45">CPU</span>}
                  {over && f === best && <span className="ml-1 text-[10px] text-amber-300">★ MVP</span>}
                </span>
                <span className="text-right tabular-nums">{f.kills}</span>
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
