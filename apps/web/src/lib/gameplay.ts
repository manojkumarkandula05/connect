import { create } from 'zustand';
import type { Content } from '@connect/protocol';
import type { ReceivedContent } from '@connect/client';
import { client, getMessage, memberName, notify, putMessage, upsertConversation, useApp } from './engine';
import { db, type LocalMessage } from './idb';
import { gameMeta, gameName } from '../games/meta';

/**
 * Games between friends, in a 1:1 chat or a group. A challenge is an end-to-end encrypted chat message
 * carrying the game and a random seed. Friends join; the host starts. Then:
 * - race games: everyone plays the same level at once and sends their score as it changes;
 * - turn games: one shared game. Every update carries the full list of moves so far, so a lost or late
 *   message can never leave a game stuck (updates are acknowledged and re-sent until they are).
 */

type GameContent = Extract<Content, { t: 'game' }>;

export interface Session {
  session: string;
  game: string;
  seed: number;
  /** The chat: the friend's user id, or the group id. */
  chat: string;
  group: boolean;
  host: string;
  me: string;
  phase: 'lobby' | 'countdown' | 'playing' | 'done' | 'cancelled';
  /** Why a game ended early (declined, full, host left). */
  reason?: string;
  /** In the lobby: who is in (host first). Fixed into `players` at the start. */
  joined: string[];
  declined: string[];
  players: string[];
  left: string[];
  startsAt?: number;
  /** Race: live scores and who has finished. */
  scores: Record<string, number>;
  done: Record<string, boolean>;
  /** Turn games: each player's moves, in order. */
  logs: Record<string, unknown[]>;
  /** How many moves each player has told us they know (for re-sending). */
  heard: Record<string, number>;
  /** The final standings line once finished. */
  result?: string;
  inviteId: string;
  /** Host's choice: computer players to fill empty seats when the game starts. */
  wantBots?: number;
  max: number;
  min: number;
  /** Options the host picked (board size…), fixed at the start. */
  opts?: Record<string, number>;
  /** Names players chose for this game (otherwise their chat names). */
  names?: Record<string, string>;
}

export interface Open {
  id: string;
  seed: number;
  s?: Session;
}

interface GamesState {
  open: Open | null;
}

export const useGames = create<GamesState>(() => ({ open: null }));
const gs = () => useGames.getState();
const setS = (patch: Partial<Session> | ((s: Session) => Partial<Session>)) => {
  const o = gs().open;
  if (!o?.s) return;
  const p = typeof patch === 'function' ? patch(o.s) : patch;
  useGames.setState({ open: { ...o, s: { ...o.s, ...p } } });
};

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;
const myId = () => useApp.getState().me?.id ?? '';
const total = (logs: Record<string, unknown[]>) => Object.values(logs).reduce((n, l) => n + l.length, 0);

/**
 * Computer players fill empty seats when friends don't. Their ids are `bot:<n>:<name>`; whoever is the
 * first human still playing runs them (so they keep going if the host leaves), and their moves and
 * scores travel like anyone else's. They play like people: they pause to think and sometimes slip up.
 */
export const isBot = (id: string) => id.startsWith('bot:');
const BOT_POOL = ['Aarav', 'Meera', 'Kabir', 'Zoya', 'Rohan', 'Isha', 'Vikram', 'Ananya', 'Dev', 'Tara', 'Arjun', 'Riya', 'Sam', 'Leah', 'Omar', 'Nina'];
/** Human-sounding names for computer players, different for every game. */
export function botNames(seed: number, n: number) {
  const pool = [...BOT_POOL];
  let x = seed >>> 0 || 1;
  const out: string[] = [];
  for (let i = 0; i < n && pool.length; i++) {
    x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    out.push(pool.splice(x % pool.length, 1)[0]!);
  }
  return out;
}
const botIds = (seed: number, from: number, n: number) => botNames(seed, n).map((name, i) => `bot:${from + i}:${name}`);
/** The player whose device runs the computer players. */
export const botDriver = (s: Pick<Session, 'players' | 'left'>) => s.players.find((p) => !isBot(p) && !s.left.includes(p));

export function playerName(s: Pick<Session, 'chat'> & { names?: Record<string, string> }, userId: string) {
  if (s.names?.[userId] && userId !== myId()) return s.names[userId]!;
  if (isBot(userId)) return userId.split(':')[2] ?? 'Player';
  return userId === myId() ? 'You' : memberName(s.chat, userId) || useApp.getState().conversations.find((c) => c.peer === userId)?.name || 'Friend';
}

/** The name I last chose to play under (shared by every game). */
const savedName = () => (localStorage.getItem('games.name') ?? '').slice(0, 16);

/**
 * Live games (Ridgeline) talk over direct WebRTC data channels (see livelink.ts); 'signal' game messages
 * carry their offers and answers, and the game state itself when no direct channel can be opened. Signals
 * that arrive before the game has set up its link wait here for it.
 */
type SignalFn = (from: string, data: Record<string, unknown>) => void;
const liveHandlers = new Map<string, SignalFn>();
const earlySignals = new Map<string, { from: string; data: Record<string, unknown>; at: number }[]>();
export function onLiveSignal(session: string, fn: SignalFn) {
  liveHandlers.set(session, fn);
  const queued = earlySignals.get(session) ?? [];
  earlySignals.delete(session);
  for (const q of queued) if (Date.now() - q.at < 60_000) fn(q.from, q.data);
  return () => void (liveHandlers.get(session) === fn && liveHandlers.delete(session));
}
export function sendLiveSignal(data: Record<string, unknown>) {
  const s = gs().open?.s;
  if (!s) return;
  void send(s, 'signal', { data: JSON.stringify(data) });
}

let lastSent = 0;
function send(s: Pick<Session, 'chat' | 'group' | 'session' | 'game'>, action: GameContent['action'], extra: { seed?: number; score?: number; data?: string } = {}, id: string = client.newId()) {
  if (!s.chat) return Promise.resolve(undefined); // a race against computer players only: nothing to send
  const base = { t: 'game' as const, id, session: s.session, game: s.game, action, ...extra, sentAt: Date.now() };
  // Only the invite waits for someone who is offline; live game traffic is useless after a few minutes,
  // and a live signal after a few seconds.
  const opts = action === 'invite' ? {} : { ttlSec: action === 'signal' ? 60 : 600 };
  if (action === 'move') lastSent = Date.now();
  const p = s.group ? client.sendToGroup(s.chat, { ...base, groupId: s.chat }, opts) : client.send(s.chat, { ...base, conversationWith: s.chat }, opts);
  return p.catch(() => undefined);
}

async function inviteFor(peer: string, session: string) {
  const all = await (await db()).getAllFromIndex('messages', 'byPeer', IDBKeyRange.bound([peer, 0], [peer, Number.MAX_SAFE_INTEGER]));
  return all.find((m) => m.kind === 'game' && m.game?.session === session);
}

async function markInvite(peer: string, session: string, patch: Partial<NonNullable<LocalMessage['game']>>) {
  const m = await inviteFor(peer, session);
  if (m?.game) await putMessage({ ...m, game: { ...m.game, ...patch } });
}

function newSession(base: Pick<Session, 'session' | 'game' | 'seed' | 'chat' | 'group' | 'host' | 'inviteId'>): Session {
  const meta = gameMeta(base.game);
  const me = myId();
  return {
    ...base,
    me,
    phase: 'lobby',
    joined: base.host === me ? [me] : [base.host, me],
    declined: [],
    players: [],
    left: [],
    scores: {},
    done: {},
    logs: {},
    heard: {},
    max: meta?.players[1] ?? 2,
    min: meta?.players[0] ?? 2,
  };
}

export const games = {
  /** Plays alone (with computer players in table games). */
  playSolo(id: string, seed = randomSeed()) {
    useGames.setState({ open: { id, seed } });
  },

  /** Challenges a friend or a group: the invite appears in the chat; the game opens in its lobby. */
  async challenge(chat: string, id: string, opts?: Record<string, number>) {
    const conv = useApp.getState().conversations.find((c) => c.peer === chat);
    const group = !!conv?.isGroup;
    if (conv?.left) throw new Error('You are no longer a member of this group.');
    const s = { ...newSession({ session: client.newId(), game: id, seed: randomSeed(), chat, group, host: myId(), inviteId: client.newId() }), opts, names: savedName() ? { [myId()]: savedName() } : {} };
    const now = Date.now();
    await putMessage({ id: s.inviteId as LocalMessage['id'], peer: chat, fromMe: true, kind: 'game', body: '', sentAt: now, status: 'sending', game: { id, session: s.session, seed: s.seed, host: s.host } });
    await upsertConversation(chat, { lastMessageAt: now, lastPreview: `🎮 ${gameName(id)} challenge`, archived: false });
    useGames.setState({ open: { id, seed: s.seed, s } });
    await send(s, 'invite', { seed: s.seed }, s.inviteId);
  },

  /** Accepts a challenge from the chat. */
  async join(m: LocalMessage) {
    if (!m.game) return;
    const { id, session, seed } = m.game;
    const conv = useApp.getState().conversations.find((c) => c.peer === m.peer);
    const host = m.game.host ?? (m.fromMe ? myId() : (m.from ?? m.peer));
    const s = newSession({ session, game: id, seed, chat: m.peer, group: !!conv?.isGroup, host, inviteId: m.id });
    useGames.setState({ open: { id, seed, s } });
    await putMessage({ ...m, game: { ...m.game, status: 'joined' } });
    await send(s, 'join', savedName() ? { data: JSON.stringify({ name: savedName() }) } : {});
  },

  async decline(m: LocalMessage) {
    if (!m.game) return;
    const conv = useApp.getState().conversations.find((c) => c.peer === m.peer);
    await putMessage({ ...m, game: { ...m.game, status: 'declined' } });
    await send({ chat: m.peer, group: !!conv?.isGroup, session: m.game.session, game: m.game.id }, 'decline');
  },

  /** Host: starts with everyone who has joined, and `bots` computer players in the empty seats. */
  start(bots?: number) {
    const s = gs().open?.s;
    if (s && bots === undefined) bots = s.wantBots ?? 0;
    bots ??= 0;
    if (!s || s.host !== s.me || s.phase !== 'lobby') return;
    const humans = s.joined.slice(0, s.max);
    const players = [...humans, ...botIds(s.seed, humans.length, Math.max(0, Math.min(bots, s.max - humans.length)))];
    if (players.length < Math.max(2, s.min)) return;
    setS({ players, phase: 'countdown', startsAt: Date.now() + 3000 });
    void send(s, 'start', { data: JSON.stringify({ players, opts: s.opts ?? {}, names: s.names ?? {} }) });
  },

  /** Host: an option for this game (board size…), shared with everyone at the start. */
  setOpt(key: string, v: number) {
    setS((x) => ({ opts: { ...x.opts, [key]: v } }));
  },

  /** The name I want to be called in this game; the host collects everyone's and shares them at the start. */
  setName(name: string) {
    const s = gs().open?.s;
    if (!s) return;
    const clean = name.trim().slice(0, 16);
    localStorage.setItem('games.name', clean);
    setS((x) => ({ names: { ...x.names, [x.me]: clean } }));
    if (s.host !== s.me && s.phase === 'lobby') void send(s, 'join', { data: JSON.stringify({ name: clean }) });
  },

  /** Host: how many computer players to add at the start. */
  setBots(n: number) {
    setS({ wantBots: Math.max(0, n) });
  },

  /** Live score during a race (throttled by the caller). */
  score(score: number) {
    const s = gs().open?.s;
    if (!s || s.phase !== 'playing') return;
    setS((x) => ({ scores: { ...x.scores, [x.me]: score } }));
    void send(s, 'score', { score });
  },

  finish(score: number) {
    const s = gs().open?.s;
    if (!s || s.done[s.me]) return;
    setS((x) => ({ scores: { ...x.scores, [x.me]: score }, done: { ...x.done, [x.me]: true } }));
    void send(s, 'finish', { score });
    if (!s.chat) return void checkRaceDone();
    // Make sure friends get the final score: repeat it while anyone is still playing.
    for (const wait of [4000, 10_000, 20_000])
      setTimeout(() => {
        const x = gs().open?.s;
        if (x?.session === s.session && x.phase === 'playing') void send(x, 'finish', { score });
      }, wait);
    void checkRaceDone();
  },

  /** Turn games: plays my move (appended to my list) and sends everything to the others. */
  move(move: unknown) {
    const s = gs().open?.s;
    if (!s || s.phase !== 'playing') return;
    const logs = { ...s.logs, [s.me]: [...(s.logs[s.me] ?? []), move] };
    setS({ logs });
    void send(s, 'move', { data: JSON.stringify({ logs }) });
  },

  /** Turn games: plays a computer player's move (only on the device that runs them). */
  botMove(seatId: string, move: unknown) {
    const s = gs().open?.s;
    if (!s || s.phase !== 'playing' || !isBot(seatId) || botDriver(s) !== s.me) return;
    const logs = { ...s.logs, [seatId]: [...(s.logs[seatId] ?? []), move] };
    setS({ logs });
    void send(s, 'move', { data: JSON.stringify({ logs }) });
  },

  /** Races the computer players alone (no chat involved). */
  raceBots(id: string, bots: number) {
    const seed = randomSeed();
    const me = myId();
    const s: Session = { ...newSession({ session: client.newId(), game: id, seed, chat: '', group: false, host: me, inviteId: '' }), phase: 'countdown', startsAt: Date.now() + 3000 };
    s.players = [me, ...botIds(seed, 1, bots)];
    useGames.setState({ open: { id, seed, s } });
  },

  /** Turn games: the game is over (every device works this out from the same moves). */
  over(text: string) {
    const s = gs().open?.s;
    if (!s || s.phase === 'done') return;
    setS({ phase: 'done', result: text });
    void markInvite(s.chat, s.session, { text });
  },

  /** Begins playing once the countdown ends. */
  started() {
    setS({ phase: 'playing' });
    const s = gs().open?.s;
    if (s && gameMeta(s.game)?.mode === 'race' && botDriver(s) === s.me) runRaceBots(s);
  },

  /** Closes the game; a game in progress is forfeited and the others are told. */
  close() {
    stopRaceBots();
    const s = gs().open?.s;
    if (s && !['done', 'cancelled'].includes(s.phase)) void send(s, 'leave');
    useGames.setState({ open: null });
  },
};

async function checkRaceDone() {
  const s = gs().open?.s;
  if (!s || s.phase === 'done' || gameMeta(s.game)?.mode !== 'race') return;
  const active = s.players.filter((p) => !s.left.includes(p));
  if (!active.every((p) => s.done[p])) return;
  const ranked = [...s.players].sort((a, b) => (s.scores[b] ?? 0) - (s.scores[a] ?? 0));
  const top = ranked[0]!;
  const tie = ranked.length > 1 && (s.scores[ranked[1]!] ?? 0) === (s.scores[top] ?? 0);
  const text = tie ? `Tie · ${(s.scores[top] ?? 0).toLocaleString()}` : `${playerName(s, top) === 'You' ? 'You won' : `${playerName(s, top)} won`} · ${(s.scores[top] ?? 0).toLocaleString()}`;
  setS({ phase: 'done', result: text });
  if (s.chat && !s.group && s.players.length === 2) {
    const them = s.players.find((p) => p !== s.me)!;
    await markInvite(s.chat, s.session, { result: { me: s.scores[s.me] ?? 0, them: s.scores[them] ?? 0 } });
  } else if (s.chat) await markInvite(s.chat, s.session, { text });
}

/**
 * Race bots: each gets a final score drawn around what a typical player scores in that game and a time to
 * reach it, then posts scores as it goes, like someone playing. Some have a good run, some crash early.
 */
let raceTimers: ReturnType<typeof setTimeout>[] = [];
function stopRaceBots() {
  raceTimers.forEach(clearTimeout);
  raceTimers = [];
}
function runRaceBots(s: Session) {
  stopRaceBots();
  const meta = gameMeta(s.game);
  if (!meta?.typical) return;
  for (const id of s.players.filter(isBot)) {
    const luck = Math.random();
    const final = Math.max(1, Math.round(meta.typical * (luck < 0.15 ? 0.25 + Math.random() * 0.3 : 0.6 + Math.random() * 0.9)));
    const [lo, hi] = meta.typicalTime ?? [40, 150];
    const secs = (lo + Math.random() * (hi - lo)) * (luck < 0.15 ? 0.5 : 1);
    let t = 0;
    let shown = 0;
    // Puzzles only have a score at the end; arcade games count up as you play.
    while (t < secs && s.game !== 'sudoku') {
      t += 1.5 + Math.random() * 3.5;
      const k = Math.min(1, t / secs);
      const score = Math.min(final, Math.round(final * (k * 0.7 + k * k * 0.3) * (0.92 + Math.random() * 0.08)));
      if (score <= shown) continue;
      shown = score;
      raceTimers.push(setTimeout(() => botScore(s.session, id, score, false), t * 1000));
    }
    raceTimers.push(setTimeout(() => botScore(s.session, id, final, true), secs * 1000 + 800));
  }
}
function botScore(session: string, id: string, score: number, finished: boolean) {
  const s = gs().open?.s;
  if (!s || s.session !== session || s.phase !== 'playing' || s.done[id]) return;
  setS((x) => ({ scores: { ...x.scores, [id]: Math.max(x.scores[id] ?? 0, score) }, done: finished ? { ...x.done, [id]: true } : x.done }));
  void send(s, finished ? 'finish' : 'score', { score, data: JSON.stringify({ bot: id }) });
  if (finished) void checkRaceDone();
}

// Turn games: re-send the moves to anyone who hasn't confirmed them yet.
setInterval(() => {
  const s = gs().open?.s;
  if (!s || (s.phase !== 'playing' && s.phase !== 'done') || gameMeta(s.game)?.mode !== 'turn') return;
  const n = total(s.logs);
  if (!n || Date.now() - lastSent < 3500) return;
  const behind = s.players.some((p) => p !== s.me && !isBot(p) && !s.left.includes(p) && (s.heard[p] ?? 0) < n);
  if (behind) void send(s, 'move', { data: JSON.stringify({ logs: s.logs }) });
}, 1500);

/** Handles game messages from friends (and copies of our own from our other devices). */
export async function onGameContent(rc: ReceivedContent) {
  const c = rc.content as GameContent;
  const chat = rc.peerUserId;
  const from = rc.fromUserId;
  if (rc.fromMe) {
    // Our other device sent a challenge: keep the same chat history here.
    if (c.action === 'invite' && !(await getMessage(c.id))) await putMessage({ id: c.id, peer: chat, fromMe: true, kind: 'game', body: '', sentAt: c.sentAt, status: 'sent', game: { id: c.game, session: c.session, seed: c.seed ?? 0, host: from } });
    if (c.action === 'join' || c.action === 'decline') await markInvite(chat, c.session, { status: c.action === 'join' ? 'joined' : 'declined' });
    return;
  }
  const o = gs().open;
  const s = o?.s?.session === c.session && o.s.chat === chat ? o.s : undefined;
  let data: Record<string, unknown> = {};
  try {
    data = c.data ? (JSON.parse(c.data) as Record<string, unknown>) : {};
  } catch {
    /* ignore bad data */
  }

  if (c.action === 'signal') {
    if (!s) return;
    const fn = liveHandlers.get(c.session);
    if (fn) fn(from, data);
    else {
      const q = earlySignals.get(c.session) ?? [];
      q.push({ from, data, at: Date.now() });
      earlySignals.set(c.session, q.slice(-40));
    }
    return;
  }
  switch (c.action) {
    case 'invite': {
      if (await getMessage(c.id)) return;
      const app = useApp.getState();
      const visible = app.activePeer === chat && document.visibilityState === 'visible';
      await putMessage({ id: c.id, peer: chat, fromMe: false, from: rc.groupId ? from : undefined, kind: 'game', body: '', sentAt: c.sentAt, status: 'delivered', game: { id: c.game, session: c.session, seed: c.seed ?? 0, host: from } });
      await upsertConversation(chat, (cv) => ({ lastMessageAt: c.sentAt, lastPreview: `🎮 ${gameName(c.game)} challenge`, unread: visible ? cv.unread : cv.unread + 1, archived: false }));
      const name = memberName(chat, from) || app.conversations.find((x) => x.peer === from)?.name || 'A friend';
      if (!visible) notify(`🎮 ${name} challenged you to ${gameName(c.game)}`);
      return;
    }
    case 'join': {
      if (!rc.groupId) await markInvite(chat, c.session, { status: 'joined' });
      if (s && s.host === s.me && s.phase === 'lobby') {
        const name = typeof data.name === 'string' ? data.name.trim().slice(0, 16) : '';
        if (name) setS((x) => ({ names: { ...x.names, [from]: name } }));
        if (s.joined.includes(from) || s.joined.length >= s.max) return;
        const joined = [...s.joined, from];
        setS({ joined });
        // A 1:1 game starts as soon as the friend is in; a group game when it's full (or the host taps Start).
        if (!s.group || joined.length >= s.max) games.start();
      } else if (s && s.host === s.me && s.phase !== 'lobby' && !s.players.includes(from)) {
        // Joined after the game began (maybe with computer players): tell them, so they aren't left waiting.
        await send(s, 'start', { data: JSON.stringify({ players: s.players }) });
      } else if (!s && !rc.groupId) {
        const inv = await inviteFor(chat, c.session);
        if (inv?.fromMe) await send({ chat, group: false, session: c.session, game: c.game }, 'leave'); // we are no longer in that game
      }
      return;
    }
    case 'decline':
      if (!rc.groupId) await markInvite(chat, c.session, { status: 'declined' });
      if (s && s.phase === 'lobby') {
        if (!s.group) setS({ phase: 'cancelled', reason: 'declined' });
        else setS((x) => ({ declined: [...new Set([...x.declined, from])] }));
      }
      return;
    case 'start': {
      if (!s || from !== s.host || s.phase !== 'lobby') return;
      const players = Array.isArray(data.players) ? (data.players as string[]).filter((p) => typeof p === 'string') : [s.host, s.me];
      if (!players.includes(s.me)) return setS({ phase: 'cancelled', reason: 'full', players });
      const opts = data.opts && typeof data.opts === 'object' ? Object.fromEntries(Object.entries(data.opts as Record<string, unknown>).filter(([, v]) => typeof v === 'number')) as Record<string, number> : undefined;
      const names = data.names && typeof data.names === 'object' ? Object.fromEntries(Object.entries(data.names as Record<string, unknown>).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, (v as string).slice(0, 16)])) : undefined;
      setS({ players, phase: 'countdown', startsAt: Date.now() + 3000, opts, names });
      return;
    }
    case 'score':
    case 'finish': {
      const bot = typeof data.bot === 'string' && isBot(data.bot) && s?.players.includes(data.bot) && from === botDriver(s) ? data.bot : null;
      if (!bot) break;
      if (!s || s.done[bot]) return;
      setS((x) => ({ scores: { ...x.scores, [bot]: Math.max(x.scores[bot] ?? 0, c.score ?? 0) }, done: c.action === 'finish' ? { ...x.done, [bot]: true } : x.done }));
      if (c.action === 'finish') await checkRaceDone();
      return;
    }
  }
  switch (c.action) {
    case 'score':
      if (s && !s.done[from]) setS((x) => ({ scores: { ...x.scores, [from]: Math.max(x.scores[from] ?? 0, c.score ?? 0) } }));
      return;
    case 'finish':
      if (s && !s.done[from]) {
        setS((x) => ({ scores: { ...x.scores, [from]: c.score ?? x.scores[from] ?? 0 }, done: { ...x.done, [from]: true } }));
        await checkRaceDone();
      }
      return;
    case 'move': {
      if (!s) return;
      if (typeof data.ack === 'number') return setS((x) => ({ heard: { ...x.heard, [from]: Math.max(x.heard[from] ?? 0, data.ack as number) } }));
      const incoming = (data.logs ?? {}) as Record<string, unknown[]>;
      let changed = false;
      const logs = { ...s.logs };
      for (const [p, list] of Object.entries(incoming)) {
        if (!Array.isArray(list) || !s.players.includes(p)) continue;
        // A player's own list only ever grows; never let someone else rewrite my moves.
        if (p === s.me) continue;
        if (list.length > (logs[p]?.length ?? 0)) {
          logs[p] = list;
          changed = true;
        }
      }
      setS((x) => ({ logs, heard: { ...x.heard, [from]: Math.max(x.heard[from] ?? 0, total(incoming)) } }));
      if (changed || total(incoming) < total(logs)) void send(s, 'move', { data: JSON.stringify(total(incoming) < total(logs) ? { logs } : { ack: total(logs) }) });
      return;
    }
    case 'leave':
      if (!s) return;
      if (s.phase === 'lobby') {
        if (from === s.host) setS({ phase: 'cancelled', reason: 'host-left' });
        else setS((x) => ({ joined: x.joined.filter((p) => p !== from) }));
        return;
      }
      if (s.phase === 'done' || s.left.includes(from)) return;
      const wasDriver = botDriver(s) === from;
      setS((x) => ({ left: [...x.left, from], done: { ...x.done } }));
      if (gameMeta(s.game)?.mode === 'race') {
        // Their computer players stop where they were.
        if (wasDriver) setS((x) => ({ done: { ...x.done, ...Object.fromEntries(x.players.filter(isBot).map((b) => [b, true])) } }));
        await checkRaceDone();
      }
      return;
  }
}
