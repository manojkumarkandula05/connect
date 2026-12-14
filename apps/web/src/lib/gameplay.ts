import { create } from 'zustand';
import type { Content } from '@connect/protocol';
import type { ReceivedContent } from '@connect/client';
import { client, getMessage, notify, putMessage, upsertConversation, useApp } from './engine';
import { db, type LocalMessage } from './idb';
import { gameName } from '../games/meta';

/**
 * Games between friends. A challenge is an end-to-end encrypted chat message carrying the game and a
 * random seed, so both players get the same level or puzzle. After "join" and "start" both play at the
 * same time and send their score as it changes; the higher final score wins.
 */

type GameContent = Extract<Content, { t: 'game' }>;

export interface Race {
  session: string;
  peer: string;
  host: boolean;
  /** waiting: invite sent (host) or joined (guest); countdown → playing → done. */
  phase: 'waiting' | 'countdown' | 'playing' | 'done' | 'declined' | 'left';
  startsAt?: number;
  myScore: number;
  theirScore: number;
  myDone: boolean;
  theirDone: boolean;
  inviteId?: string;
}

interface GamesState {
  /** The game on screen, if any. */
  open: { id: string; seed: number; race?: Race } | null;
}

export const useGames = create<GamesState>(() => ({ open: null }));
const gs = () => useGames.getState();
const setRace = (patch: Partial<Race>) => {
  const o = gs().open;
  if (o?.race) useGames.setState({ open: { ...o, race: { ...o.race, ...patch } } });
};

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;

function send(peer: string, session: string, game: string, action: GameContent['action'], extra: { seed?: number; score?: number } = {}, id = client.newId()) {
  // Only the invite needs to wait for someone who is offline; race traffic is useless after a couple of minutes.
  return client.send(peer, { t: 'game', id, session, game, action, ...extra, sentAt: Date.now() }, action === 'invite' ? {} : { ttlSec: 120 });
}

async function inviteFor(peer: string, session: string) {
  const all = await (await db()).getAllFromIndex('messages', 'byPeer', IDBKeyRange.bound([peer, 0], [peer, Number.MAX_SAFE_INTEGER]));
  return all.find((m) => m.kind === 'game' && m.game?.session === session);
}

async function markInvite(peer: string, session: string, patch: Partial<NonNullable<LocalMessage['game']>>) {
  const m = await inviteFor(peer, session);
  if (m?.game) await putMessage({ ...m, game: { ...m.game, ...patch } });
}

export const games = {
  /** Plays alone. */
  playSolo(id: string, seed = randomSeed()) {
    useGames.setState({ open: { id, seed } });
  },

  /** Challenges a friend: the invite appears in your chat with them; the game opens and waits for them. */
  async challenge(peer: string, id: string) {
    const session = client.newId();
    const seed = randomSeed();
    const inviteId = client.newId();
    const now = Date.now();
    await putMessage({ id: inviteId, peer, fromMe: true, kind: 'game', body: '', sentAt: now, status: 'sending', game: { id, session, seed } });
    await upsertConversation(peer, { lastMessageAt: now, lastPreview: `🎮 ${gameName(id)} challenge`, archived: false });
    useGames.setState({ open: { id, seed, race: { session, peer, host: true, phase: 'waiting', myScore: 0, theirScore: 0, myDone: false, theirDone: false, inviteId } } });
    await send(peer, session, id, 'invite', { seed }, inviteId);
  },

  /** Accepts a challenge from the chat. */
  async join(m: LocalMessage) {
    if (!m.game) return;
    const { id, session, seed } = m.game;
    useGames.setState({ open: { id, seed, race: { session, peer: m.peer, host: false, phase: 'waiting', myScore: 0, theirScore: 0, myDone: false, theirDone: false, inviteId: m.id } } });
    await putMessage({ ...m, game: { ...m.game, status: 'joined' } });
    await send(m.peer, session, id, 'join');
  },

  async decline(m: LocalMessage) {
    if (!m.game) return;
    await putMessage({ ...m, game: { ...m.game, status: 'declined' } });
    await send(m.peer, m.game.session, m.game.id, 'decline');
  },

  /** Live score during a race (throttled by the caller). */
  score(score: number) {
    const o = gs().open;
    if (!o?.race || o.race.phase !== 'playing') return;
    setRace({ myScore: score });
    void send(o.race.peer, o.race.session, o.id, 'score', { score }).catch(() => undefined);
  },

  finish(score: number) {
    const o = gs().open;
    if (!o?.race || o.race.myDone) return;
    setRace({ myScore: score, myDone: true });
    const { peer, session } = o.race;
    void send(peer, session, o.id, 'finish', { score }).catch(() => undefined);
    // Make sure the friend gets the final score: repeat it a few times while we are still waiting on them.
    for (const wait of [4000, 10_000, 20_000])
      setTimeout(() => {
        const r = gs().open?.race;
        if (r?.session === session && r.phase === 'playing' && !r.theirDone) void send(peer, session, o.id, 'finish', { score }).catch(() => undefined);
      }, wait);
    const r = gs().open?.race;
    if (r?.theirDone) void settle();
  },

  /** Begins playing once the countdown ends. */
  started() {
    setRace({ phase: 'playing' });
  },

  /** Closes the game; a race in progress is forfeited and the friend is told. */
  close() {
    const o = gs().open;
    if (o?.race && !['done', 'declined', 'left'].includes(o.race.phase)) void send(o.race.peer, o.race.session, o.id, 'leave').catch(() => undefined);
    useGames.setState({ open: null });
  },
};

async function settle() {
  const o = gs().open;
  if (!o?.race) return;
  setRace({ phase: 'done' });
  await markInvite(o.race.peer, o.race.session, { result: { me: o.race.myScore, them: o.race.theirScore } });
}

/** Handles game messages from friends (and copies of our own from our other devices). */
export async function onGameContent(rc: ReceivedContent) {
  const c = rc.content as GameContent;
  const peer = rc.peerUserId;
  if (rc.groupId) return; // challenges are 1:1
  if (rc.fromMe) {
    // Our other device sent a challenge: keep the same chat history here.
    if (c.action === 'invite' && !(await getMessage(c.id))) await putMessage({ id: c.id, peer, fromMe: true, kind: 'game', body: '', sentAt: c.sentAt, status: 'sent', game: { id: c.game, session: c.session, seed: c.seed ?? 0 } });
    if (c.action === 'join' || c.action === 'decline') await markInvite(peer, c.session, { status: c.action === 'join' ? 'joined' : 'declined' });
    return;
  }
  const o = gs().open;
  const race = o?.race?.session === c.session && o.race.peer === peer ? o.race : undefined;
  switch (c.action) {
    case 'invite': {
      if (await getMessage(c.id)) return;
      const app = useApp.getState();
      const visible = app.activePeer === peer && document.visibilityState === 'visible';
      await putMessage({ id: c.id, peer, fromMe: false, kind: 'game', body: '', sentAt: c.sentAt, status: 'delivered', game: { id: c.game, session: c.session, seed: c.seed ?? 0 } });
      await upsertConversation(peer, (cv) => ({ lastMessageAt: c.sentAt, lastPreview: `🎮 ${gameName(c.game)} challenge`, unread: visible ? cv.unread : cv.unread + 1, archived: false }));
      const name = app.conversations.find((x) => x.peer === peer)?.name ?? 'A friend';
      if (!visible) notify(`🎮 ${name} challenged you to ${gameName(c.game)}`);
      return;
    }
    case 'join':
      await markInvite(peer, c.session, { status: 'joined' });
      if (race?.host && race.phase === 'waiting') {
        setRace({ phase: 'countdown', startsAt: Date.now() + 3000 });
        await send(peer, c.session, c.game, 'start');
      } else if (!race) await send(peer, c.session, c.game, 'leave'); // we are no longer in that game
      return;
    case 'decline':
      await markInvite(peer, c.session, { status: 'declined' });
      if (race) setRace({ phase: 'declined' });
      return;
    case 'start':
      if (race && !race.host && race.phase === 'waiting') setRace({ phase: 'countdown', startsAt: Date.now() + 3000 });
      return;
    case 'score':
      if (race && !race.theirDone) setRace({ theirScore: Math.max(race.theirScore, c.score ?? 0) });
      return;
    case 'finish':
      if (race && !race.theirDone) {
        setRace({ theirScore: c.score ?? race.theirScore, theirDone: true });
        if (race.myDone) await settle();
      }
      return;
    case 'leave':
      if (race && !['done', 'declined'].includes(race.phase)) {
        setRace({ phase: race.myDone ? 'done' : 'left', theirDone: true });
        if (race.myDone) await settle();
      }
      return;
  }
}
