import { create } from 'zustand';
import { onGameContent } from './gameplay';
import { gameName } from '../games/meta';
import { ApiRequestError, BackupError, ConnectClient, MediaError, decryptBackup, downloadMedia, encryptBackup, uploadMedia, type ConnectionState, type OutboxItem, type ReceivedContent, type SendOptions } from '@connect/client';
import type { Attachment, AuthResult, Platform, Content, EmailCodePurpose, GroupInfo, MediaLimits, Wallpaper } from '@connect/protocol';
import { handleCallSignal } from './calls';
import { prepareFile, type PreparedFile } from './media';
import { checkDb, db, idbKV, wipeLocalData, type Conversation, type LocalMessage, type MessageStatus } from './idb';
import { maySound, sound } from './alerts';
import { applySharedLock, getLock, sharedLock } from './applock';

const API_BASE = import.meta.env.VITE_API_URL || window.location.origin;

/** One job at a time per name across all open tabs (they share this device's keys and outbox). Never waits more than 5 s. */
async function exclusive<T>(name: string, job: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return job();
  let started = false;
  try {
    return await navigator.locks.request(`connect:${name}`, { signal: AbortSignal.timeout?.(5000) }, () => ((started = true), job()));
  } catch (e) {
    if (started) throw e;
    return job();
  }
}
export const client = new ConnectClient(API_BASE, idbKV, { transports: ['websocket', 'polling'], exclusive });

export interface Prefs {
  theme: 'system' | 'light' | 'dark';
  notifications: boolean;
  /** When false, notifications never include sender name or text. */
  notificationPreviews: boolean;
  shareBattery: boolean;
  dataSaver: boolean;
  sosTemplate: string;
  /** Re-encode large photos before sending. */
  compressImages: boolean;
  /** Auto-download images and voice notes up to this size (MB); never with data saver on. */
  autoDownloadMB: number;
  /** Short tone for incoming messages while CONNECT is open. */
  sounds: boolean;
  /** Language for on-device translation (BCP 47). */
  translateTo: string;
  /** Accent colour id from ACCENTS. */
  accent: string;
  /** Default chat wallpaper: a preset id from WALLPAPERS, or '' for none. */
  wallpaper: string;
}

/** Curated accent colours: [id, label, primary, secondary for gradients]. */
export const ACCENTS = [
  ['leaf', 'Leaf', '#4cbb4f', '#7bd477'],
  ['iris', 'Iris', '#5e5ce6', '#8e7cff'],
  ['ocean', 'Ocean', '#0a84ff', '#40c8e0'],
  ['jade', 'Jade', '#10a37f', '#34c759'],
  ['sunset', 'Sunset', '#ff6a3d', '#ff9f0a'],
  ['rose', 'Rose', '#e5457a', '#ff7aa8'],
  ['graphite', 'Graphite', '#3a3a3c', '#636366'],
] as const;

/** Preferences that follow the user to their other devices (via encrypted sync messages). */
const SYNCED_PREFS = ['theme', 'accent', 'wallpaper', 'notificationPreviews', 'compressImages', 'autoDownloadMB', 'sounds', 'translateTo', 'dataSaver'] as const;
const DEFAULT_PREFS: Prefs = {
  theme: 'system',
  notifications: true,
  notificationPreviews: false,
  shareBattery: false,
  dataSaver: false,
  sosTemplate: 'SOS — I need help. This is an emergency.',
  compressImages: true,
  autoDownloadMB: 5,
  sounds: true,
  translateTo: navigator.language?.split('-')[0] || 'en',
  accent: 'leaf',
  wallpaper: '',
};

type Presence = { online: boolean; lastSeen: number | null; /** Game they are playing right now. */ activity?: string | null };

interface State {
  ready: boolean;
  signedIn: boolean;
  needsProfile: boolean;
  me: { id: string; email?: string; phone?: string; displayName: string | null; about: string | null; privacy: Record<string, unknown> } | null;
  conversations: Conversation[];
  messages: LocalMessage[];
  activePeer: string | null;
  connection: ConnectionState;
  typing: Record<string, boolean>;
  presence: Record<string, Presence>;
  locked: boolean;
  hiddenUnlocked: boolean;
  outbox: OutboxItem[];
  lastSyncAt: number | null;
  /** Chats are being merged in from another of the user's devices. */
  historySyncing: boolean;
  prefs: Prefs;
  notice: { kind: 'info' | 'error'; text: string } | null;
  identityWarnings: Record<string, boolean>;
  /** Upload/download progress (0–1) keyed by message id. */
  transfers: Record<string, { dir: 'up' | 'down'; progress: number }>;
  /** SOS live location this device is sharing right now. */
  liveSos: { until: number; startedAt: number; lastSentAt: number; count: number; error?: string } | null;
  /** Profile photos (object URLs) by user id. */
  avatarUrls: Record<string, string>;
  /** Object URLs for decrypted media, keyed by message id. */
  mediaUrls: Record<string, string>;
  mediaLimits: MediaLimits | null;
  /** Object URLs for custom chat wallpapers, keyed by peer. */
  wallpaperUrls: Record<string, string>;
  dark: boolean;
}

export const useApp = create<State>(() => ({
  ready: false,
  signedIn: false,
  needsProfile: false,
  me: null,
  conversations: [],
  messages: [],
  activePeer: null,
  connection: 'offline',
  typing: {},
  presence: {},
  locked: false,
  hiddenUnlocked: false,
  outbox: [],
  lastSyncAt: null,
  historySyncing: false,
  prefs: DEFAULT_PREFS,
  notice: null,
  identityWarnings: {},
  transfers: {},
  liveSos: null,
  avatarUrls: {},
  mediaUrls: {},
  mediaLimits: null,
  wallpaperUrls: {},
  dark: false,
}));

const set = useApp.setState;
const get = useApp.getState;

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
export function notify(text: string, kind: 'info' | 'error' = 'info') {
  set({ notice: { kind, text } });
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => set({ notice: null }), 5000);
}

export function errorText(e: unknown) {
  if (e instanceof ApiRequestError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

// ---------------- persistence helpers ----------------

let loadingConversations: Promise<void> | null = null;
let nextLoad: Promise<void> | null = null;
/** Refreshes the chat list. Calls made while one refresh runs share the next one, so a burst of messages stays quick. */
function loadConversations(): Promise<void> {
  if (!loadingConversations) return (loadingConversations = readConversations().finally(() => (loadingConversations = null)));
  return (nextLoad ??= loadingConversations.catch(() => undefined).then(() => ((nextLoad = null), loadConversations())));
}
async function readConversations() {
  // A nickname replaces the contact's name everywhere in the app; the real name stays in realName.
  const all = (await (await db()).getAll('conversations')).map((c) => (c.nickname ? { ...c, realName: c.name, name: c.nickname } : c));
  set({ conversations: all.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.lastMessageAt - a.lastMessageAt) });
  watchPresence();
  showUnreadCount(all.reduce((n, c) => n + (c.muted || c.hidden || c.archived ? 0 : c.unread), 0));
}

/** Unread count on the app icon (installed apps) and in the browser tab. */
function showUnreadCount(n: number) {
  document.title = n ? `(${n}) CONNECT` : 'CONNECT';
  const nav = navigator as Navigator & { setAppBadge?(n: number): Promise<void>; clearAppBadge?(): Promise<void> };
  void (n ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => undefined);
}

/** Online dots and "playing…" for everyone in the chat list, not only the open chat. Subscriptions live on the socket, so they restart on reconnect. */
let presenceWatched = new Set<string>();
function watchPresence(reset = false) {
  if (reset) presenceWatched = new Set();
  if (get().connection !== 'online') return;
  const peers = get()
    .conversations.filter((c) => !c.isGroup && !c.hidden && !presenceWatched.has(c.peer))
    .map((c) => c.peer)
    .slice(0, 200);
  if (!peers.length) return;
  peers.forEach((p) => presenceWatched.add(p));
  void client
    .subscribePresence(peers)
    .then((p) => set({ presence: { ...get().presence, ...p } }))
    .catch(() => peers.forEach((p) => presenceWatched.delete(p)));
}

/** Changes made while a chat is being read from storage, so they are not lost when the result is shown. */
const loads = new Set<Map<string, LocalMessage | null>>();

async function loadMessages(peer: string) {
  const changes = new Map<string, LocalMessage | null>();
  loads.add(changes);
  try {
    const d = await db();
    const stored = await d.getAllFromIndex('messages', 'byPeer', IDBKeyRange.bound([peer, 0], [peer, Number.MAX_SAFE_INTEGER]));
    const media = stored.filter((m) => (m.attachment || m.pendingAttachment) && !get().mediaUrls[m.id]).reverse();
    const showMedia = async (list: LocalMessage[]) => {
      const blobs = await Promise.all(list.map((m) => d.get('blobs', m.id)));
      const urls = { ...get().mediaUrls };
      list.forEach((m, i) => blobs[i] && !urls[m.id] && (urls[m.id] = URL.createObjectURL(blobs[i]!)));
      set({ mediaUrls: urls });
    };
    // The newest photos come with the messages; older ones follow, so a chat full of media still opens at once.
    await showMedia(media.slice(0, 30));
    if (get().activePeer !== peer) return;
    const list = stored.filter((m) => !changes.has(m.id)).concat([...changes.values()].filter((m): m is LocalMessage => m?.peer === peer));
    set({ messages: list.sort((a, b) => a.sentAt - b.sentAt) });
    void (async () => {
      for (let i = 30; i < media.length && get().activePeer === peer; i += 30) await showMedia(media.slice(i, i + 30));
    })();
  } finally {
    loads.delete(changes);
  }
}

export async function putMessage(m: LocalMessage) {
  await (await db()).put('messages', m);
  showMessage(m);
}

/** Changes a stored message in one step, so two updates at the same moment (sent, then delivered) can't undo each other. */
async function patchMessage(id: string, fn: (m: LocalMessage) => LocalMessage | null | undefined) {
  return (await patchMessages([id], fn))[0];
}
/** The same for many messages at once: one write and one redraw, however many there are. Returns the ones that changed. */
async function patchMessages(ids: string[], fn: (m: LocalMessage) => LocalMessage | null | undefined) {
  const tx = (await db()).transaction('messages', 'readwrite');
  const changed: LocalMessage[] = [];
  for (const id of ids) {
    const m = await tx.store.get(id);
    const next = m && fn(m);
    if (!next) continue;
    void tx.store.put(next);
    changed.push(next);
  }
  await tx.done;
  if (changed.length) showMessages(changed);
  return changed;
}

/** Messages with something due later (disappearing or scheduled), so the clock below needn't read every message each second. */
const timed = new Map<string, number>();
function trackTimed(m: LocalMessage) {
  const due = Math.min(m.scheduledFor ?? Infinity, m.expiresAt ?? Infinity);
  if (due < Infinity) timed.set(m.id, due);
  else timed.delete(m.id);
}

const showMessage = (m: LocalMessage) => showMessages([m]);
function showMessages(changed: LocalMessage[], own = true) {
  if (own) for (const peer of new Set(changed.map((m) => m.peer))) tellTabs({ peer, ids: changed.filter((m) => m.peer === peer).map((m) => m.id) });
  for (const m of changed) {
    trackTimed(m);
    for (const l of loads) l.set(m.id, m);
  }
  const here = new Map(changed.filter((m) => m.peer === get().activePeer).map((m) => [m.id, m]));
  if (!here.size) return;
  // Known messages keep their place; new ones are added at the end, then everything is put in order of time.
  const list = get().messages.map((x) => {
    const next = here.get(x.id);
    if (next) here.delete(x.id);
    return next ?? x;
  });
  set({ messages: [...list, ...here.values()].sort((a, b) => a.sentAt - b.sentAt) });
}

async function removeMessage(m: LocalMessage) {
  await dropMedia(m);
  await (await db()).delete('messages', m.id);
  tellTabs({ peer: m.peer, ids: [m.id] });
  for (const l of loads) l.set(m.id, null);
  set({ messages: get().messages.filter((x) => x.id !== m.id) });
}

async function ensureGroup(groupId: string) {
  const c = get().conversations.find((x) => x.peer === groupId);
  if (c?.isGroup) return;
  try {
    const g = await client.api<GroupInfo>(`/groups/${groupId}`);
    await upsertConversation(groupId, { name: g.name, isGroup: true, members: g.members });
  } catch {
    /* not a member any more */
  }
}

/** Saves a call record into the conversation's history. */
export async function recordCall(peer: string, fromMe: boolean, call: NonNullable<LocalMessage['call']>, at = Date.now()) {
  const m: LocalMessage = { id: client.newId(), peer, fromMe, kind: 'call', body: '', sentAt: at, status: fromMe ? 'sent' : 'read', call };
  await putMessage(m);
  await upsertConversation(peer, (c) => ({ lastMessageAt: Math.max(c.lastMessageAt, at), lastPreview: preview(m), unread: !fromMe && call.outcome === 'missed' ? c.unread + 1 : c.unread }));
}

export function memberName(peer: string, userId?: string) {
  if (!userId) return '';
  if (userId === get().me?.id) return 'You';
  const conv = get().conversations.find((c) => c.peer === peer);
  const own = get().conversations.find((c) => c.peer === userId);
  return own?.nickname || (conv?.members?.find((m) => m.userId === userId)?.displayName ?? own?.name ?? 'Member');
}

export async function getMessage(id: string) {
  return (await db()).get('messages', id);
}

export async function upsertConversation(peer: string, patch: Partial<Conversation> | ((c: Conversation) => Partial<Conversation>)) {
  const d = await db();
  let c: Conversation | undefined;
  if (!(await d.get('conversations', peer))) {
    let name = 'Unknown';
    try {
      const u = await client.api<{ displayName: string | null }>(`/users/${peer}`);
      name = u.displayName ?? 'CONNECT user';
    } catch {
      try {
        const g = await client.api<GroupInfo>(`/groups/${peer}`);
        c = { peer, name: g.name, isGroup: true, members: g.members, lastMessageAt: 0, lastPreview: '', unread: 0 };
      } catch {
        /* keep placeholder */
      }
    }
    c ??= { peer, name, lastMessageAt: 0, lastPreview: '', unread: 0 };
  }
  // Read and written in one step: another change may have happened meanwhile.
  const tx = d.transaction('conversations', 'readwrite');
  const cur = (await tx.store.get(peer)) ?? c ?? { peer, name: 'Unknown', lastMessageAt: 0, lastPreview: '', unread: 0 };
  const next = { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) };
  await tx.store.put(next);
  await tx.done;
  tellTabs({});
  await loadConversations();
  return next;
}

/** CONNECT open in several tabs: they share one storage, so each tells the others what it changed there. */
const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('connect');
function tellTabs(change: { peer?: string; ids?: string[] }) {
  tabs?.postMessage(change);
}
if (tabs)
  tabs.onmessage = async ({ data }: MessageEvent<{ peer?: string; ids?: string[] }>) => {
    if (!get().signedIn) return;
    if (!data.peer) return void loadConversations();
    if (data.peer !== get().activePeer || !data.ids) return;
    const found = await Promise.all(data.ids.map(getMessage));
    const gone = new Set(data.ids.filter((_, i) => !found[i]));
    if (gone.size) set({ messages: get().messages.filter((m) => !gone.has(m.id)) });
    const media = found.filter((m) => m?.attachment && !get().mediaUrls[m.id]) as LocalMessage[];
    for (const m of media) {
      const blob = await (await db()).get('blobs', m.id);
      if (blob) set({ mediaUrls: { ...get().mediaUrls, [m.id]: URL.createObjectURL(blob) } });
    }
    showMessages(found.filter((m): m is LocalMessage => !!m), false);
  };

const ATTACHMENT_LABEL: Record<string, string> = { image: '📷 Photo', video: '🎬 Video', audio: '🎵 Audio', voice: '🎤 Voice message', file: '📄 File' };
export const preview = (m: LocalMessage) => {
  if (m.deleted) return 'Message deleted';
  if (m.kind === 'sos') return '🆘 Emergency SOS';
  if (m.kind === 'contact') return `👤 ${m.contact?.name ?? 'Contact'}`;
  if (m.kind === 'call') return `${m.call?.video ? '📹' : '📞'} ${callLabel(m)}`;
  if (m.kind === 'game') return `🎮 ${gameName(m.game?.id ?? '')} challenge`;
  if (m.scheduledFor) return `🕒 Scheduled: ${m.body.slice(0, 60)}`;
  const a = m.attachment ?? m.pendingAttachment;
  if (a && m.viewOnce) return m.opened ? `${a.kind === 'video' ? '🎬 Video' : '📷 Photo'} · Opened` : `${a.kind === 'video' ? '🎬 Video' : '📷 Photo'} · View once`;
  if (a) return m.body ? `${ATTACHMENT_LABEL[a.kind]} · ${m.body.slice(0, 60)}` : a.kind === 'file' ? `📄 ${a.name}` : ATTACHMENT_LABEL[a.kind]!;
  return m.body.slice(0, 80);
};

export function callLabel(m: LocalMessage) {
  const kind = m.call?.video ? 'video call' : 'voice call';
  switch (m.call?.outcome) {
    case 'completed':
      return `${m.fromMe ? 'Outgoing' : 'Incoming'} ${kind} · ${formatSec(m.call.durationSec ?? 0)}`;
    case 'missed':
      return m.fromMe ? `No answer · ${kind}` : `Missed ${kind}`;
    case 'declined':
      return `Declined ${kind}`;
    case 'busy':
      return `Busy · ${kind}`;
    case 'failed':
      return `${kind[0]!.toUpperCase()}${kind.slice(1)} failed`;
    default:
      return `Cancelled ${kind}`;
  }
}
const formatSec = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Sends content to a 1:1 conversation or to every member of a group. */
async function sendTo(peer: string, content: Content, opts: SendOptions = {}) {
  const conv = get().conversations.find((c) => c.peer === peer);
  if (conv?.isGroup) {
    if (conv.left) throw new Error('You are no longer a member of this group.');
    const withGroup = ['text', 'attachment', 'contact', 'timer', 'groupcall'].includes(content.t) ? { ...content, groupId: peer } : content;
    return client.sendToGroup(peer, withGroup as Content, opts);
  }
  return client.send(peer, content, opts);
}

/** Who wrote a message: the group member, or the 1:1 peer. */
const authorOf = (m: LocalMessage) => (m.fromMe ? get().me?.id : (m.from ?? m.peer));

// One audio context for the app's sounds. Browsers keep audio muted until the person has tapped
// or typed on the page, so it is created (or woken) on the first interaction and reused.
let audio: AudioContext | null = null;
function unlockAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    /* audio unavailable */
  }
}
if (typeof window !== 'undefined') for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, unlockAudio, { capture: true, passive: true });

/** The message chime, played while CONNECT is open (when it is closed or hidden, the notification makes the sound). */
function playTone() {
  if (!get().prefs.sounds) return;
  try {
    unlockAudio();
    const ctx = audio!;
    const t0 = ctx.currentTime + 0.01;
    const g = ctx.createGain();
    g.connect(ctx.destination);
    g.gain.setValueAtTime(0.0001, t0);
    [988, 1319].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(g);
      const at = t0 + i * 0.13;
      g.gain.exponentialRampToValueAtTime(0.22, at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
      o.start(at);
      o.stop(at + 0.13);
    });
    navigator.vibrate?.(60);
  } catch {
    /* audio unavailable */
  }
}

function setTransfer(id: string, t: { dir: 'up' | 'down'; progress: number } | null) {
  const transfers = { ...get().transfers };
  if (t) transfers[id] = t;
  else delete transfers[id];
  set({ transfers });
}

async function attachBlob(messageId: string, blob: Blob) {
  await (await db()).put('blobs', blob, messageId);
  const old = get().mediaUrls[messageId];
  if (old) URL.revokeObjectURL(old);
  set({ mediaUrls: { ...get().mediaUrls, [messageId]: URL.createObjectURL(blob) } });
}

/** A view-once item after it was opened: media and key are deleted, only the "Opened" marker stays. */
async function markOpened(m: LocalMessage) {
  await dropMedia(m);
  const a = m.attachment ?? m.pendingAttachment;
  await putMessage({
    ...m,
    opened: true,
    attachment: undefined,
    pendingAttachment: a ? { name: '', mime: a.mime, kind: a.kind, size: a.size, width: a.width, height: a.height, durationMs: a.durationMs } : undefined,
  });
  await upsertConversation(m.peer, (c) => (c.lastPreview.includes('View once') ? { lastPreview: preview({ ...m, opened: true }) } : {}));
}

async function dropMedia(m: LocalMessage) {
  const d = await db();
  await d.delete('blobs', m.id);
  if (m.attachment) for (let i = 0; i < m.attachment.chunkCount; i++) await d.delete('chunks', `${m.attachment.mediaId}:${i}`);
  const url = get().mediaUrls[m.id];
  if (url) {
    URL.revokeObjectURL(url);
    const mediaUrls = { ...get().mediaUrls };
    delete mediaUrls[m.id];
    set({ mediaUrls });
  }
}

function shouldAutoDownload(a: Attachment) {
  const { prefs } = get();
  return !prefs.dataSaver && (a.kind === 'image' || a.kind === 'voice') && a.size <= prefs.autoDownloadMB * 1024 * 1024;
}

// ---------------- incoming ----------------

const STATUS_RANK: Record<MessageStatus, number> = { failed: 0, pending: 1, sending: 2, sent: 3, delivered: 4, read: 5 };

async function onContent(rc: ReceivedContent) {
  const c = rc.content;
  const me = get().me?.id;
  switch (c.t) {
    case 'text':
    case 'sos':
    case 'attachment':
    case 'contact': {
      if (await getMessage(c.id)) {
        // The scheduled copy on our own device: it has now been released to the recipient.
        return;
      }
      if (rc.groupId) await ensureGroup(rc.groupId);
      const visible = get().activePeer === rc.peerUserId && document.visibilityState === 'visible';
      const m: LocalMessage = {
        id: c.id,
        peer: rc.peerUserId,
        fromMe: rc.fromMe,
        kind: c.t,
        from: rc.groupId && !rc.fromMe ? rc.fromUserId : undefined,
        body: c.t === 'attachment' ? (c.caption ?? '') : c.t === 'contact' ? '' : c.body,
        sentAt: c.sentAt,
        status: rc.fromMe ? 'sent' : visible ? 'read' : 'delivered',
        ...(c.t === 'sos' ? { location: c.location, battery: c.battery, ...(c.liveUntil ? { liveUntil: Math.min(c.liveUntil, c.sentAt + LIVE_SOS_MS) } : {}) } : c.t === 'contact' ? { contact: c.contact } : { replyTo: c.replyTo, forwarded: c.forwarded, expiresIn: c.expiresIn }),
        ...(c.t === 'attachment' ? { attachment: c.attachment, ...(c.viewOnce ? { viewOnce: true } : {}) } : {}),
        // A scheduled message seen on the sender's own other device, before release.
        ...('scheduledFor' in c && c.scheduledFor && rc.fromMe && c.scheduledFor > Date.now() ? { scheduledFor: c.scheduledFor } : {}),
      };
      if (m.expiresIn && (rc.fromMe || visible)) m.expiresAt = Date.now() + m.expiresIn * 1000;
      await putMessage(m);
      await upsertConversation(rc.peerUserId, (conv) => ({
        lastMessageAt: Math.max(conv.lastMessageAt, m.sentAt),
        lastPreview: preview(m),
        unread: rc.fromMe || visible ? conv.unread : conv.unread + 1,
        archived: c.t === 'sos' ? false : conv.archived,
      }));
      if (m.attachment && !m.viewOnce && shouldAutoDownload(m.attachment)) void actions.download(m.id);
      if (!rc.fromMe) {
        if (visible) void announceRead(rc.peerUserId, [m]);
        else if (document.visibilityState === 'visible' && (c.t === 'sos' || !get().conversations.find((x) => x.peer === rc.peerUserId)?.muted)) void maySound(c.t === 'sos').then((loud) => loud && playTone());
        showNotification(rc.peerUserId, m);
      }
      return;
    }
    case 'edit':
    case 'delete': {
      const target = await getMessage(c.target);
      // Only the original author may edit or delete.
      if (!target || target.fromMe !== rc.fromMe || (!rc.fromMe && authorOf(target) !== rc.fromUserId)) return;
      if (c.t === 'delete') await dropMedia(target);
      await putMessage(c.t === 'edit' ? { ...target, body: c.body, edited: true } : { ...target, body: '', deleted: true, reactions: {}, attachment: undefined });
      return;
    }
    case 'opened': {
      const target = await getMessage(c.target);
      if (!target?.viewOnce || target.opened) return;
      // The recipient (or our own other device) opened it: forget the media everywhere.
      await markOpened(target);
      if (target.fromMe && target.viewOnceMediaId) void client.api(`/media/${target.viewOnceMediaId}`, { method: 'DELETE' }).catch(() => undefined);
      return;
    }
    case 'reaction': {
      const target = await getMessage(c.target);
      if (!target) return;
      const who = rc.fromUserId;
      await patchMessage(c.target, (m) => {
        const reactions = { ...m.reactions };
        if (c.remove) delete reactions[who];
        else reactions[who] = c.emoji;
        return { ...m, reactions };
      });
      return;
    }
    case 'timer':
      await upsertConversation(rc.peerUserId, { timer: c.expiresIn });
      return;
    case 'pin': {
      const target = await getMessage(c.target);
      // Anyone in the conversation may pin; the target must belong to the conversation the pin came from.
      if (target && (rc.fromMe || target.peer === rc.fromUserId || get().conversations.find((x) => x.peer === target.peer)?.members?.some((mm) => mm.userId === rc.fromUserId))) {
        await putMessage({ ...target, pinned: c.pinned });
      }
      return;
    }
    case 'unschedule': {
      if (c.resend) return void sendAgain(c.resend, rc.fromUserId).catch(() => undefined);
      if (rc.fromUserId !== me) return;
      const target = await getMessage(c.target);
      if (target) await removeMessage(target);
      return;
    }
    case 'call':
    case 'groupcall':
      handleCallSignal(rc);
      return;
    case 'sos_live': {
      const target = await getMessage(c.target);
      // Only the SOS author's updates count, and only newer ones (they can arrive out of order).
      if (!target || target.kind !== 'sos' || target.fromMe !== rc.fromMe || (!rc.fromMe && authorOf(target) !== rc.fromUserId)) return;
      if (target.liveUpdatedAt && target.liveUpdatedAt >= c.sentAt && !c.ended) return;
      await putMessage({
        ...target,
        ...(c.location ? { location: c.location } : {}),
        ...(c.battery !== undefined ? { battery: c.battery } : {}),
        liveUpdatedAt: Math.max(target.liveUpdatedAt ?? 0, c.sentAt),
        ...(c.ended ? { liveEnded: true } : {}),
      });
      return;
    }
    case 'game':
      void onGameContent(rc).catch((e) => console.error(e));
      return;
    case 'sos_ack': {
      const target = await getMessage(c.target);
      if (target) await putMessage({ ...target, sosAcknowledged: true });
      return;
    }
    case 'sync': {
      if (rc.fromUserId !== me) return; // sync is only accepted from our own devices
      if (c.conversation) {
        const { with: peer, wallpaper, nickname, ...flags } = c.conversation;
        if (Object.keys(flags).length) await upsertConversation(peer, flags);
        if (nickname !== undefined) await upsertConversation(peer, { nickname: nickname?.trim() || undefined });
        if (wallpaper !== undefined) void receiveWallpaper(peer, wallpaper);
      }
      if (c.prefs) {
        const patch: Record<string, unknown> = {};
        for (const k of SYNCED_PREFS) if (k in c.prefs) patch[k] = c.prefs[k];
        await actions.setPrefs(patch as Partial<Prefs>, false);
      }
      if (c.read) await readElsewhere({ peer: c.read.with, upTo: c.read.upTo });
      if (c.history && (!c.history.forDevice || c.history.forDevice === client.session?.deviceId)) {
        // Downloaded in the background: new messages must not wait for a long history. Kept until done, in case the app closes.
        await idbKV.set('history.incoming', c.history);
        void receiveHistory(c.history);
      }
      if (c.historyRequest && rc.fromDeviceId !== client.session?.deviceId) void sendHistory(rc.fromDeviceId).catch(() => undefined);
      if (c.appLock !== undefined) {
        await applySharedLock(c.appLock);
        if (!c.appLock) set({ locked: false, hiddenUnlocked: false });
      }
      return;
    }
  }
}

function showNotification(peer: string, m: LocalMessage) {
  const { prefs, conversations } = get();
  if (!prefs.notifications || document.visibilityState === 'visible' || !('Notification' in window) || Notification.permission !== 'granted') return;
  const conv = conversations.find((c) => c.peer === peer);
  if (conv?.muted && m.kind !== 'sos') return;
  // Hidden chats and "secure previews" never reveal sender or content.
  const secure = !prefs.notificationPreviews || conv?.hidden;
  const title = m.kind === 'sos' ? 'Emergency message' : secure ? 'CONNECT' : (conv?.name ?? 'New message');
  const body = m.kind === 'sos' && !conv?.hidden ? `${conv?.name ?? 'Someone'} sent an SOS` : secure ? 'New message' : preview(m).slice(0, 120);
  // Same tag as the service worker's push notification, so one replaces the other instead of doubling up;
  // `page` tells the service worker this message was already announced (with sound) by the open app.
  const opts = {
    body,
    tag: m.kind === 'sos' ? 'connect-sos' : 'connect',
    icon: '/pwa-192x192.png',
    badge: '/pwa-64x64.png',
    data: { peer, page: true, at: Date.now(), ids: [m.id] },
  } as NotificationOptions & { data: { ids: string[] } };
  // Android and installed apps only allow notifications through the service worker.
  void (async () => {
    Object.assign(opts, sound(await maySound(m.kind === 'sos'), m.kind === 'sos'));
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) {
      // Keeps the ids of the messages the replaced notification stood for: it goes away once all of them are read.
      const old = (await reg.getNotifications({ tag: opts.tag })).flatMap((n) => (n.data as { ids?: string[] } | null)?.ids ?? []);
      opts.data.ids = [...new Set([...old, m.id])];
      return reg.showNotification(title, opts);
    }
    try {
      pageNotifications.push({ ids: [m.id], n: new Notification(title, opts) });
    } catch {
      /* not allowed here */
    }
  })().catch(() => undefined);
}

const pageNotifications: { ids: string[]; n: Notification }[] = [];

/** Takes down notifications for messages that have been read (here or on another device). */
async function dismissNotifications(ids: string[]) {
  for (const p of pageNotifications.splice(0)) {
    if (p.ids.some((id) => ids.includes(id))) p.n.close();
    else pageNotifications.push(p);
  }
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  reg?.active?.postMessage({ type: 'read', ids, all: !get().conversations.some((c) => c.unread > 0) });
}

// ---------------- read state ----------------

type ReadNotice = { to?: string; ids: string[] };
let readChain: Promise<unknown> = Promise.resolve();
/** Read receipts (`to` = the author) and "seen" notices for our own devices; kept until the server has them. */
function sendReadNotices(add: ReadNotice[] = []) {
  const run = async () => {
    const queue = [...((await idbKV.get<ReadNotice[]>('read.queue')) ?? []), ...add];
    if (!queue.length) return;
    await idbKV.set('read.queue', queue.slice(-500));
    const left: ReadNotice[] = [];
    for (const n of queue) {
      const ok = n.to ? await client.sendReceipt(n.to, n.ids, 'read') : await client.sendSeen(n.ids).then(() => true, () => false);
      if (!ok) left.push(n);
    }
    await idbKV.set('read.queue', left.slice(-500));
  };
  return (readChain = readChain.then(run, run));
}

const readSyncs = new Map<string, number>();
/** Tells everyone concerned that these messages were just read here: their authors, and our own other devices. */
async function announceRead(peer: string, read: LocalMessage[]) {
  if (!read.length) return;
  const ids = read.map((m) => m.id);
  void dismissNotifications(ids);
  const byAuthor = new Map<string, string[]>();
  for (const m of read) byAuthor.set(m.from ?? peer, [...(byAuthor.get(m.from ?? peer) ?? []), m.id]);
  void sendReadNotices([{ ids }, ...[...byAuthor].map(([to, list]) => ({ to, ids: list }))]);
  // The encrypted note reaches devices that are offline now. One per burst is enough.
  const upTo = Math.max(...read.map((m) => m.sentAt));
  if (readSyncs.has(peer)) return void readSyncs.set(peer, Math.max(upTo, readSyncs.get(peer)!));
  readSyncs.set(peer, upTo);
  setTimeout(() => {
    const latest = readSyncs.get(peer)!;
    readSyncs.delete(peer);
    void syncToOwnDevices({ read: { with: peer, upTo: latest } });
  }, 300);
}

const unreadIn = async (peer: string) =>
  (await (await db()).getAllFromIndex('messages', 'byPeer', IDBKeyRange.bound([peer, 0], [peer, Number.MAX_SAFE_INTEGER]))).filter((m) => !m.fromMe && m.status !== 'read');
const asRead = (m: LocalMessage): LocalMessage => ({ ...m, status: 'read', ...(m.expiresIn && !m.expiresAt ? { expiresAt: Date.now() + m.expiresIn * 1000 } : {}) });

/** Marks everything in a chat as read on this device and lets the others know. */
async function markChatRead(peer: string) {
  const unread = await unreadIn(peer);
  await patchMessages(unread.map((m) => m.id), asRead);
  const conv = get().conversations.find((c) => c.peer === peer);
  if (conv?.unread) await upsertConversation(peer, { unread: 0 });
  if (unread.length) await announceRead(peer, unread);
  else if (conv?.unread) void syncToOwnDevices({ read: { with: peer, upTo: client.now() } });
}

/** Another of our devices read messages: the same ones become read here, and their notifications go. */
async function readElsewhere(what: { ids: string[] } | { peer: string; upTo: number }) {
  const peers = new Set<string>();
  const candidates = 'ids' in what ? what.ids : (await unreadIn(what.peer)).filter((m) => m.sentAt <= what.upTo).map((m) => m.id);
  if ('peer' in what) peers.add(what.peer);
  for (const m of await patchMessages(candidates, (x) => (x.fromMe || x.status === 'read' ? null : asRead(x)))) peers.add(m.peer);
  for (const peer of peers) {
    if (!get().conversations.some((c) => c.peer === peer)) continue;
    const left = (await unreadIn(peer)).length;
    await upsertConversation(peer, (c) => ({ unread: Math.min(c.unread, left) }));
  }
  await dismissNotifications(candidates);
}
client.on('seen', ({ messageIds }) => void readElsewhere({ ids: messageIds }));

/** Rebuilds what was sent for a message, to send it again (same id, so nobody gets it twice). */
function contentOf(m: LocalMessage): Content | null {
  const base = { id: m.id, conversationWith: m.peer, sentAt: m.sentAt };
  const flags = { ...(m.replyTo ? { replyTo: m.replyTo } : {}), ...(m.forwarded ? { forwarded: true } : {}), ...(m.expiresIn ? { expiresIn: m.expiresIn } : {}) };
  if (m.kind === 'text') return { t: 'text', ...base, body: m.body, ...flags };
  if (m.kind === 'contact' && m.contact) return { t: 'contact', ...base, contact: m.contact };
  if (m.kind === 'attachment' && m.attachment) return { t: 'attachment', ...base, attachment: m.attachment, ...(m.body ? { caption: m.body } : {}), ...flags, ...(m.viewOnce ? { viewOnce: true } : {}) };
  return null;
}

const sentAgain = new Set<string>();
/** Someone in the chat (or one of our own devices) could not decrypt a message we sent: it goes out once more. */
async function sendAgain(id: string, askedBy: string) {
  const m = await getMessage(id);
  const content = m && m.fromMe && !m.deleted && !m.scheduledFor && client.now() - m.sentAt < 7 * 86_400_000 ? contentOf(m) : null;
  if (!content || sentAgain.has(`${id}:${askedBy}`)) return;
  const conv = get().conversations.find((c) => c.peer === m!.peer);
  if (askedBy !== get().me?.id && askedBy !== m!.peer && !conv?.members?.some((x) => x.userId === askedBy)) return;
  sentAgain.add(`${id}:${askedBy}`);
  // Under a new delivery id, as the server passes each id on only once. Devices that have the message ignore it.
  await sendTo(m!.peer, content, { priority: 'silent', messageId: client.newId() });
}

/** Messages shown as "sending" that are no longer in the outbox would wait for ever: send recent ones, and offer a retry on older ones. */
async function recoverStuck() {
  const queued = new Set((await client.outbox()).map((i) => i.messageId));
  for (const m of await (await db()).getAll('messages')) {
    trackTimed(m);
    if (!m.fromMe || (m.status !== 'pending' && m.status !== 'sending') || m.pendingAttachment || m.scheduledFor || m.deleted || queued.has(m.id)) continue;
    const content = Date.now() - m.sentAt < 24 * 3600_000 ? contentOf(m) : null;
    if (content) await sendTo(m.peer, content).catch(() => undefined);
    else await patchMessage(m.id, (x) => ({ ...x, status: 'failed', error: 'Not sent' }));
  }
}

// Coming back to the app (phone unlocked, tab focused, network back): reconnect at once instead of waiting
// for the back-off, so ticks and messages are current the moment you look.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    client.wake();
    await checkDb();
    // Whatever arrived in the open chat while the screen was off is being read now.
    const peer = get().activePeer;
    if (peer && !get().locked) void markChatRead(peer);
  });
  window.addEventListener('online', () => client.wake());
  window.addEventListener('focus', () => client.wake());
}

client.on('content', (rc) => onContent(rc).then(() => set({ lastSyncAt: Date.now() })));
client.on('receipt', async (r) => {
  await patchMessages(r.messageIds, (m) => {
    if (!m.fromMe) return null;
    let status: MessageStatus = r.status;
    let receipts = m.receipts;
    const conv = get().conversations.find((c) => c.peer === m.peer);
    if (conv?.isGroup) {
      // Group ticks: "delivered"/"read" once every other member's device has reported it.
      receipts = { ...m.receipts };
      if (receipts[r.fromUserId] !== 'read') receipts[r.fromUserId] = r.status;
      const others = (conv.members ?? []).filter((x) => x.userId !== get().me?.id).map((x) => x.userId);
      const all = (s: 'delivered' | 'read') => others.length > 0 && others.every((u) => receipts![u] === s || receipts![u] === 'read');
      status = all('read') ? 'read' : all('delivered') ? 'delivered' : m.status;
    }
    if (!conv?.isGroup && STATUS_RANK[status] <= STATUS_RANK[m.status]) return null;
    const next: LocalMessage = { ...m, receipts, status: STATUS_RANK[status] > STATUS_RANK[m.status] ? status : m.status };
    // Disappearing timer for outgoing messages starts when the recipient reads them.
    if (next.status === 'read' && m.expiresIn && !m.expiresAt) next.expiresAt = Date.now() + m.expiresIn * 1000;
    return next;
  });
});
client.on('outbox', async (item) => {
  set({ outbox: await client.outbox() });
  const status: MessageStatus = item.status === 'failed' ? 'failed' : item.status === 'sent' ? 'sent' : 'sending';
  await patchMessage(item.messageId, (m) => (STATUS_RANK[status] > STATUS_RANK[m.status] || (status === 'failed' && STATUS_RANK[m.status] < STATUS_RANK.sent) ? { ...m, status, error: status === 'failed' ? item.lastError : undefined } : null));
  if (item.status === 'sent') set({ lastSyncAt: Date.now() });
});
let lastStamp = 0;
/** The time now, but never the same twice: messages sent together (several photos, a forward) keep their order. */
const stamp = () => (lastStamp = Math.max(client.now(), lastStamp + 1));

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
client.on('typing', (t) => {
  const key = t.groupId ?? t.fromUserId;
  clearTimeout(typingTimers.get(key));
  set({ typing: { ...get().typing, [key]: t.typing } });
  if (t.typing) typingTimers.set(key, setTimeout(() => set({ typing: { ...get().typing, [key]: false } }), 6000));
});
client.on('group', async (e) => {
  if (e.kind === 'removed') {
    const c = get().conversations.find((x) => x.peer === e.group.id);
    if (c) await upsertConversation(e.group.id, { left: true });
    return;
  }
  const g = e.group as GroupInfo;
  const fresh = !get().conversations.some((x) => x.peer === g.id);
  await upsertConversation(g.id, (c) => ({ name: g.name, isGroup: true, members: g.members, left: false, lastMessageAt: c.lastMessageAt || e.at, lastPreview: c.lastPreview || (fresh ? 'Group created' : c.lastPreview) }));
});
client.on('presence', (p) => set({ presence: { ...get().presence, [p.userId]: { online: p.online, lastSeen: p.lastSeen, activity: (p as { activity?: string | null }).activity ?? null } } }));
client.on('connection', (s) => {
  set({ connection: s });
  if (s === 'online') {
    set({ lastSyncAt: Date.now() });
    watchPresence(true);
    void sendReadNotices();
    for (const id of [...waitingUploads]) void uploadAndSend(id);
    if (get().ready) void refreshMe();
  }
});

// The own profile is kept on the device, so the app opens at once, with or without a connection.
useApp.subscribe((s, prev) => void (s.me && s.me !== prev.me && s.signedIn && idbKV.set('me', s.me)));
let meCheckedAt = 0;
async function refreshMe(force = false) {
  if (!get().signedIn || (!force && get().me && Date.now() - meCheckedAt < 10 * 60_000)) return;
  try {
    const me = await client.me();
    meCheckedAt = Date.now();
    if (get().signedIn) set({ me, needsProfile: !me.displayName });
  } catch (e) {
    if (!(e instanceof ApiRequestError && (e.status === 0 || e.status === 401 || e.status >= 500))) notify(errorText(e), 'error');
  }
}
client.on('device', (d) => {
  // A newly signed-in device of ours gets this device's app lock, so every device asks for the same PIN.
  if (d.kind === 'linked') void sharedLock().then((l) => l && syncToOwnDevices({ appLock: l }));
});
client.on('device', (d) => notify(d.kind === 'linked' ? `New sign-in: ${d.device.name} (${d.device.platform}). If this wasn't you, remove it in Settings → Devices.` : `Device removed: ${d.device.name}`));
client.on('identityChanged', ({ userId }) => set({ identityWarnings: { ...get().identityWarnings, [userId]: true } }));
let historyAskedAt = 0;
client.on('decryptError', () => {
  // Another of our devices may well have the message: ask for its chats (missing ones are added here).
  if (Date.now() - historyAskedAt < 10 * 60_000) return;
  historyAskedAt = Date.now();
  void syncToOwnDevices({ historyRequest: true });
});
// Its sender is asked to send it again automatically; only if that does not work does the person need to know.
client.on('decryptError', ({ messageId, priority }) => {
  if (priority === 'silent') return;
  setTimeout(async () => {
    if (get().signedIn && !(await getMessage(messageId))) notify('A message could not be decrypted. Ask the sender to resend it.', 'error');
  }, 30_000);
});
client.on('signedOut', ({ reason }) => {
  stopWatching();
  void wipeLocalData();
  set({ signedIn: false, me: null, conversations: [], messages: [], activePeer: null });
  notify(reason);
});

// Disappearing messages: delete locally once their time is up.
setInterval(async () => {
  const now = Date.now();
  const due = [...timed].filter(([, at]) => at <= now).map(([id]) => id);
  if (!due.length) return;
  const d = await db();
  let changed = false;
  for (const id of due) {
    timed.delete(id);
    const m = await d.get('messages', id);
    if (!m) continue;
    if (m.scheduledFor && m.scheduledFor <= now) {
      const released = { ...m, scheduledFor: undefined };
      await putMessage(released);
      await upsertConversation(m.peer, (c) => (c.lastPreview.startsWith('🕒 Scheduled: ') ? { lastPreview: preview(released) } : {}));
      continue;
    }
    if (m.expiresAt && m.expiresAt <= now) {
      await dropMedia(m);
      await d.delete('messages', m.id);
      changed = true;
    }
  }
  if (changed && get().activePeer) set({ messages: get().messages.filter((m) => !m.expiresAt || m.expiresAt > now) });
}, 1000);


type TranslatorApi = { availability(o: object): Promise<string>; create(o: object): Promise<{ translate(s: string): Promise<string> }> };
type DetectorApi = { create(): Promise<{ detect(s: string): Promise<{ detectedLanguage: string; confidence: number }[]> }> };
async function translateOnDevice(T: TranslatorApi, LD: DetectorApi, m: LocalMessage, target: string) {
  const [best] = await (await LD.create()).detect(m.body);
  const source = best?.detectedLanguage ?? 'en';
  if (source === target) throw new Error('This message is already in your language.');
  const availability = await T.availability({ sourceLanguage: source, targetLanguage: target });
  if (availability === 'unavailable') throw new Error(`On-device translation from "${source}" to "${target}" is not supported by this browser.`);
  const translator = await T.create({ sourceLanguage: source, targetLanguage: target });
  await putMessage({ ...m, translation: await translator.translate(m.body) });
}

// ---------------- actions ----------------

export const actions = {
  async init() {
    const prefs = { ...DEFAULT_PREFS, ...((await idbKV.get<Prefs>('prefs')) ?? {}) };
    const lock = await getLock();
    set({ prefs, locked: !!lock });
    applyTheme(prefs.theme);
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => get().prefs.theme === 'system' && applyTheme('system'));
    applyAccent(prefs.accent);
    const session = await client.restore();
    if (session) {
      const me = (await idbKV.get<NonNullable<State['me']>>('me')) ?? null;
      set({ signedIn: true, outbox: await client.outbox(), me, needsProfile: !!me && !me.displayName });
      // Asks the browser not to clear the chats when the device runs low on space (Firefox would show a prompt).
      if (!/Firefox/.test(navigator.userAgent)) void navigator.storage?.persist?.().catch(() => undefined);
      await loadConversations();
      client.connect();
      void recoverStuck();
      void idbKV.get<HistoryKey>('history.incoming').then((h) => h && receiveHistory(h));
      void client
        .api<MediaLimits>('/media/limits')
        .then((mediaLimits) => set({ mediaLimits }))
        .catch(() => undefined);
      void resumeUploads();
      void resumeLiveSos();
      void actions.loadGroups();
      // Only the very first start needs to wait for the server.
      if (me) void refreshMe(true);
      else await refreshMe(true);
      void syncHistoryOnce();
    }
    set({ ready: true });
  },

  async loginWithPassword(email: string, password: string) {
    await signedIn(await client.loginWithPassword(email, password, { name: deviceName(), platform: thisPlatform() }));
  },

  /** Confirms an emailed code: "signup" creates the account, "login" signs in, "reset" sets `newPassword`. */
  async confirmEmailCode(email: string, purpose: EmailCodePurpose, code: string, newPassword?: string) {
    await signedIn(await client.verifyEmailCode(email, purpose, code, { name: deviceName(), platform: thisPlatform() }, newPassword));
  },

  /** `phone`: E.164, null to remove it, or omitted to leave it unchanged. */
  async saveProfile(displayName: string, about: string, phone?: string | null) {
    const me = await client.updateProfile({ displayName, about, ...(phone !== undefined ? { phone } : {}) });
    set({ me: { ...get().me!, ...me }, needsProfile: false });
  },

  /** Sets your profile photo from a picked image (cropped to a square on this device). */
  async setProfilePhoto(file: Blob) {
    const blob = await squarePhoto(file);
    const image = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result as string);
      fr.onerror = () => reject(new Error('Could not read the photo.'));
      fr.readAsDataURL(blob);
    });
    const me = await client.api<{ avatarAt: number | null }>('/users/me/avatar', { method: 'PUT', body: { image } });
    set({ me: { ...get().me!, ...me } });
    await idbKV.set(`avatar:${get().me!.id}`, { at: me.avatarAt!, blob });
    showAvatar(get().me!.id, blob);
  },

  async removeProfilePhoto() {
    const me = await client.api<{ avatarAt: number | null }>('/users/me/avatar', { method: 'DELETE' });
    set({ me: { ...get().me!, ...me } });
    await idbKV.del(`avatar:${get().me!.id}`);
    showAvatar(get().me!.id, null);
  },

  async updatePrivacy(privacy: Record<string, unknown>) {
    const me = await client.updateProfile({ privacy });
    set({ me: { ...get().me!, ...me } });
  },

  async setPrefs(patch: Partial<Prefs>, sync = true) {
    const prefs = { ...get().prefs, ...patch };
    await idbKV.set('prefs', prefs);
    set({ prefs });
    if (patch.theme) applyTheme(patch.theme);
    if (patch.accent) applyAccent(patch.accent);
    const shared = Object.fromEntries(Object.entries(patch).filter(([k]) => (SYNCED_PREFS as readonly string[]).includes(k))) as Record<string, string | number | boolean>;
    if (sync && Object.keys(shared).length) void syncToOwnDevices({ prefs: shared });
  },

  /** Starts a chat with someone found by exact email address, or by a phone number they added. */
  async startChat(by: { email: string } | { phone: string }) {
    const user = 'email' in by ? await client.findByEmail(by.email) : await client.findByPhone(by.phone);
    if (user.id === get().me?.id) throw new Error('That’s you.');
    await upsertConversation(user.id, (c) => ({ name: user.displayName ?? user.email ?? user.phone ?? c.name, ...(user.phone ? { phone: user.phone } : {}) }));
    await actions.openChat(user.id);
  },

  async openChat(peer: string | null) {
    set({ activePeer: peer, messages: [] });
    if (!peer) return;
    void loadWallpaper(peer);
    await loadMessages(peer);
    await markChatRead(peer);
    const conv = get().conversations.find((c) => c.peer === peer);
    if (conv?.isGroup) return;
    client
      .subscribePresence([peer])
      .then((p) => set({ presence: { ...get().presence, ...p } }))
      .catch(() => undefined);
  },

  async sendText(peer: string, body: string, opts: { replyTo?: string; forwarded?: boolean; scheduleAt?: number } = {}) {
    const conv = get().conversations.find((c) => c.peer === peer);
    const { scheduleAt, ...flags } = opts;
    const content: Content = {
      t: 'text',
      id: client.newId(),
      conversationWith: peer,
      body,
      sentAt: scheduleAt ?? stamp(),
      ...flags,
      ...(conv?.timer ? { expiresIn: conv.timer } : {}),
      ...(scheduleAt ? { scheduledFor: scheduleAt } : {}),
    };
    const m: LocalMessage = {
      id: content.id,
      peer,
      fromMe: true,
      kind: 'text',
      body,
      sentAt: content.sentAt,
      status: 'pending',
      replyTo: flags.replyTo,
      forwarded: flags.forwarded,
      expiresIn: conv?.timer || undefined,
      scheduledFor: scheduleAt,
    };
    await putMessage(m);
    // The draft became this message: drop it here, and on our other devices if they were told about it.
    const unsent = draftTimers.get(peer);
    clearTimeout(unsent);
    draftTimers.delete(peer);
    const shared = draftShared.delete(peer) || (!!conv?.draft && !unsent);
    await upsertConversation(peer, { lastMessageAt: Math.max(conv?.lastMessageAt ?? 0, Date.now()), lastPreview: preview(m), draft: '' });
    if (shared) void syncToOwnDevices({ conversation: { with: peer, draft: '' } });
    await sendTo(peer, content, scheduleAt ? { deliverAt: scheduleAt } : {});
  },

  /** Withdraws a scheduled message, if the server has not released it yet. */
  async cancelScheduled(m: LocalMessage) {
    const r = await client.cancelScheduled(m.id);
    if (r.reachedServer && !r.cancelled) {
      await putMessage({ ...m, scheduledFor: undefined });
      throw new Error('Too late: this message has already been delivered.');
    }
    await removeMessage(m);
    const me = get().me?.id;
    if (me) await client.send(me, { t: 'unschedule', id: client.newId(), target: m.id, sentAt: Date.now() });
  },

  async pinMessage(m: LocalMessage, pinned: boolean) {
    await patchMessage(m.id, (x) => ({ ...x, pinned }));
    await sendTo(m.peer, { t: 'pin', id: client.newId(), target: m.id, pinned, sentAt: Date.now() });
  },

  async shareContact(peer: string, contact: { userId: string; name: string; phone?: string }) {
    const content: Content = { t: 'contact', id: client.newId(), conversationWith: peer, contact, sentAt: stamp() };
    const m: LocalMessage = { id: content.id, peer, fromMe: true, kind: 'contact', body: '', contact, sentAt: content.sentAt, status: 'pending' };
    await putMessage(m);
    await upsertConversation(peer, { lastMessageAt: m.sentAt, lastPreview: preview(m) });
    await sendTo(peer, content);
  },

  async openContact(userId: string, name: string) {
    if (userId === get().me?.id) return;
    await upsertConversation(userId, (c) => ({ name: c.name === 'Unknown' ? name : c.name }));
    await actions.openChat(userId);
  },

  /** Forwards a message. Attachments are re-sent with the same encrypted file and key: nothing is uploaded again. */
  async forward(m: LocalMessage, peers: string[]) {
    for (const peer of peers) {
      if (m.kind === 'text') await actions.sendText(peer, m.body, { forwarded: true });
      else if (m.kind === 'contact' && m.contact) await actions.shareContact(peer, m.contact);
      else if (m.kind === 'attachment' && m.attachment) {
        const content: Content = { t: 'attachment', id: client.newId(), conversationWith: peer, attachment: m.attachment, sentAt: stamp(), forwarded: true, ...(m.body ? { caption: m.body } : {}) };
        const copy: LocalMessage = { id: content.id, peer, fromMe: true, kind: 'attachment', body: m.body, attachment: m.attachment, forwarded: true, sentAt: content.sentAt, status: 'pending' };
        const blob = await (await db()).get('blobs', m.id);
        if (blob) await attachBlob(copy.id, blob);
        await putMessage(copy);
        await upsertConversation(peer, { lastMessageAt: copy.sentAt, lastPreview: preview(copy) });
        await sendTo(peer, content);
      }
    }
  },

  /** Translates a received message on this device (browser built-in Translator API); text never leaves the device. */
  async translate(m: LocalMessage) {
    const T = (globalThis as { Translator?: { availability(o: object): Promise<string>; create(o: object): Promise<{ translate(s: string): Promise<string> }> } }).Translator;
    const LD = (globalThis as { LanguageDetector?: { create(): Promise<{ detect(s: string): Promise<{ detectedLanguage: string; confidence: number }[]> }> } }).LanguageDetector;
    if (!T || !LD) throw new Error('On-device translation is not available in this browser. CONNECT never sends message text to a translation server.');
    const target = get().prefs.translateTo;
    try {
      await translateOnDevice(T, LD, m, target);
    } catch (e) {
      const msg = (e as Error).message;
      if (/model|download|not available|NotSupported/i.test(msg) || (e as DOMException).name === 'NotSupportedError') {
        throw new Error("This browser's on-device translation model isn't installed or isn't available for this language. CONNECT never sends message text to an online translator.");
      }
      throw e;
    }
  },


  // ---------- groups ----------

  async loadGroups() {
    try {
      const groups = await client.groups();
      const ids = new Set(groups.map((g) => g.id));
      for (const g of groups) await upsertConversation(g.id, (c) => ({ name: g.name, isGroup: true, members: g.members, left: false, lastMessageAt: c.lastMessageAt || new Date(g.createdAt).getTime() }));
      for (const c of get().conversations) if (c.isGroup && !ids.has(c.peer) && !c.left) await upsertConversation(c.peer, { left: true });
    } catch {
      /* offline: keep cached groups */
    }
  },

  async createGroup(name: string, memberIds: string[]) {
    const g = await client.createGroup(name, memberIds);
    await upsertConversation(g.id, { name: g.name, isGroup: true, members: g.members, lastMessageAt: Date.now(), lastPreview: 'Group created' });
    await actions.openChat(g.id);
    return g;
  },

  async renameGroup(id: string, name: string) {
    const g = await client.renameGroup(id, name);
    await upsertConversation(id, { name: g.name, members: g.members });
  },

  async addGroupMembers(id: string, userIds: string[]) {
    const g = await client.addGroupMembers(id, userIds);
    await upsertConversation(id, { members: g.members });
  },

  async removeGroupMember(id: string, userId: string) {
    await client.removeGroupMember(id, userId);
    if (userId === get().me?.id) await upsertConversation(id, { left: true });
    else await actions.loadGroups();
  },

  async makeGroupAdmin(id: string, userId: string) {
    const g = await client.makeGroupAdmin(id, userId);
    await upsertConversation(id, { members: g.members });
  },

  /** Sets (or with an empty string removes) a private nickname for a contact, on all of this user's devices. */
  async setNickname(peer: string, nickname: string) {
    const n = nickname.trim().slice(0, 64);
    await upsertConversation(peer, { nickname: n || undefined });
    await syncToOwnDevices({ conversation: { with: peer, nickname: n || null } });
  },

  async setCategory(peer: string, category: string) {
    await upsertConversation(peer, { category: category || undefined });
    await syncToOwnDevices({ conversation: { with: peer, category } });
  },

  // ---------- backups ----------

  /** Encrypts this device's history and settings with a passphrase and returns the backup file. */
  async exportBackup(passphrase: string, includeMedia: boolean) {
    const d = await db();
    const media: Record<string, { type: string; data: string }> = {};
    if (includeMedia) {
      for (const key of await d.getAllKeys('blobs')) {
        const b = (await d.get('blobs', key))!;
        if (b.size > 25 * 1024 * 1024) continue;
        const bytes = new Uint8Array(await b.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        media[key] = { type: b.type, data: btoa(bin) };
      }
    }
    const payload = { app: 'connect', version: 1, createdAt: Date.now(), userId: get().me?.id, prefs: get().prefs, conversations: await d.getAll('conversations'), messages: await d.getAll('messages'), media };
    const bytes = await encryptBackup(payload, passphrase);
    return new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  },

  /** Restores history from a backup file into this device (merging; existing messages are kept). */
  async importBackup(file: Blob, passphrase: string) {
    type Payload = { app: string; userId?: string; prefs: Prefs; conversations: Conversation[]; messages: LocalMessage[]; media: Record<string, { type: string; data: string }> };
    let data: Payload;
    try {
      data = await decryptBackup<Payload>(new Uint8Array(await file.arrayBuffer()), passphrase);
    } catch (e) {
      throw new Error(e instanceof BackupError ? e.message : 'Could not read this backup.');
    }
    if (data.app !== 'connect') throw new Error('This is not a CONNECT backup.');
    if (data.userId && data.userId !== get().me?.id) throw new Error('This backup belongs to a different account.');
    const added = await mergeHistory(data.conversations, data.messages);
    const d = await db();
    for (const [key, v] of Object.entries(data.media ?? {})) {
      if (await d.get('blobs', key)) continue;
      await d.put('blobs', new Blob([Uint8Array.from(atob(v.data), (ch) => ch.charCodeAt(0))], { type: v.type }), key);
    }
    await actions.setPrefs(data.prefs, false);
    await loadConversations();
    return added;
  },

  async edit(m: LocalMessage, body: string) {
    await patchMessage(m.id, (x) => ({ ...x, body, edited: true, translation: undefined }));
    await sendTo(m.peer, { t: 'edit', id: client.newId(), target: m.id, body, sentAt: Date.now() });
  },

  async deleteForEveryone(m: LocalMessage) {
    await dropMedia(m);
    await patchMessage(m.id, (x) => ({ ...x, body: '', deleted: true, reactions: {}, attachment: undefined, pendingAttachment: undefined }));
    await sendTo(m.peer, { t: 'delete', id: client.newId(), target: m.id, sentAt: Date.now() });
  },

  async deleteForMe(m: LocalMessage) {
    await removeMessage(m);
  },

  async react(m: LocalMessage, emoji: string) {
    const me = get().me!.id;
    const remove = m.reactions?.[me] === emoji;
    await patchMessage(m.id, (x) => {
      const reactions = { ...x.reactions };
      if (remove) delete reactions[me];
      else reactions[me] = emoji;
      return { ...x, reactions };
    });
    await sendTo(m.peer, { t: 'reaction', id: client.newId(), target: m.id, emoji, remove, sentAt: Date.now() });
  },

  async setTimer(peer: string, seconds: number) {
    await upsertConversation(peer, { timer: seconds });
    await sendTo(peer, { t: 'timer', id: client.newId(), conversationWith: peer, expiresIn: seconds, sentAt: Date.now() });
  },

  async setFlags(peer: string, flags: Partial<Pick<Conversation, 'archived' | 'hidden' | 'pinned' | 'emergencyContact'>>) {
    await upsertConversation(peer, flags);
    const { emergencyContact: _e, ...synced } = flags;
    if (Object.keys(synced).length) await syncToOwnDevices({ conversation: { with: peer, ...synced } });
  },

  /** Built-in preset (or 'none'), a dim change, or null to follow the default. Synced to own devices. */
  async setWallpaper(peer: string, wp: { preset: string; dim?: number } | { dim: number } | null) {
    const conv = get().conversations.find((c) => c.peer === peer);
    let next: Wallpaper | null;
    if (wp === null) next = null;
    else if ('preset' in wp) next = { preset: wp.preset, ...(wp.dim ? { dim: wp.dim } : {}) };
    else next = { ...(conv?.wallpaper ?? {}), dim: wp.dim };
    if (!next || next.preset) await setWallpaperBlob(peer, null);
    const { local, ...synced } = (next ?? {}) as Wallpaper & { local?: boolean };
    await upsertConversation(peer, { wallpaper: next ?? undefined });
    if (!local) await syncToOwnDevices({ conversation: { with: peer, wallpaper: next ? synced : null } });
  },

  /** Uses a photo from this device: shown here at once, then encrypted, uploaded and synced to own devices. */
  async setCustomWallpaper(peer: string, file: File) {
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') throw new Error('Choose a photo (JPEG, PNG, WebP or HEIC).');
    const prepared = await prepareFile(file, { compressImages: true });
    const dim = get().conversations.find((c) => c.peer === peer)?.wallpaper?.dim;
    await setWallpaperBlob(peer, prepared.blob);
    await upsertConversation(peer, { wallpaper: { local: true, ...(dim ? { dim } : {}) } });
    try {
      const key = await uploadMedia(client, prepared.blob, { maxBytes: get().mediaLimits?.maxBytes });
      const custom: Attachment = { ...prepared.meta, ...key };
      const wallpaper: Wallpaper = { custom, ...(dim ? { dim } : {}) };
      await upsertConversation(peer, { wallpaper });
      await syncToOwnDevices({ conversation: { with: peer, wallpaper } });
    } catch (e) {
      notify(`Wallpaper set on this device, but it couldn't sync to your other devices: ${errorText(e)}`, 'error');
    }
  },

  /** Local to this device. */
  async markUnread(peer: string) {
    await upsertConversation(peer, (c) => ({ unread: Math.max(1, c.unread) }));
    if (get().activePeer === peer) set({ activePeer: null, messages: [] });
  },

  /** Local to this device; SOS messages still alert. */
  async setMuted(peer: string, muted: boolean) {
    await upsertConversation(peer, { muted });
  },

  /** Removes the conversation and its messages and media from this device only. */
  async deleteChat(peer: string) {
    const d = await db();
    const msgs = await d.getAllFromIndex('messages', 'byPeer', IDBKeyRange.bound([peer, 0], [peer, Number.MAX_SAFE_INTEGER]));
    for (const m of msgs) {
      await dropMedia(m);
      await d.delete('messages', m.id);
    }
    await d.delete('conversations', peer);
    await setWallpaperBlob(peer, null);
    if (get().activePeer === peer) set({ activePeer: null, messages: [] });
    await loadConversations();
  },

  /** Finds messages by text or file name in all chats (hidden ones are left out). Runs only on this device. */
  async searchMessages(query: string, limit = 40) {
    const q = query.toLowerCase();
    const open = new Set(get().conversations.filter((c) => !c.hidden).map((c) => c.peer));
    const hits = (await (await db()).getAll('messages')).filter((m) => !m.deleted && open.has(m.peer) && (m.body.toLowerCase().includes(q) || (!m.viewOnce && (m.attachment ?? m.pendingAttachment)?.name.toLowerCase().includes(q))));
    return hits.sort((a, b) => b.sentAt - a.sentAt).slice(0, limit);
  },

  async saveDraft(peer: string, draft: string) {
    await upsertConversation(peer, { draft });
    clearTimeout(draftTimers.get(peer));
    draftTimers.set(
      peer,
      setTimeout(() => {
        draftTimers.delete(peer);
        if (draft) draftShared.add(peer);
        else draftShared.delete(peer);
        void syncToOwnDevices({ conversation: { with: peer, draft } });
      }, 1500),
    );
  },

  async retry(id: string) {
    if ((await client.outbox()).some((i) => i.messageId === id)) return client.retry(id);
    const m = await getMessage(id);
    const content = m && contentOf(m);
    if (!content) throw new Error('This message can’t be sent again. Please write it once more.');
    await patchMessage(id, (x) => ({ ...x, status: 'pending', error: undefined }));
    await sendTo(m.peer, content);
  },

  async sendSos(peers: string[], body: string, location?: { lat: number; lng: number; accuracy?: number }, battery?: number, live = false) {
    const now = Date.now();
    const liveUntil = live ? now + LIVE_SOS_MS : undefined;
    const targets: LiveShare['targets'] = [];
    for (const peer of peers) {
      const content: Content = { t: 'sos', id: client.newId(), conversationWith: peer, body, location, battery, sentAt: now, ...(liveUntil ? { liveUntil } : {}) };
      await putMessage({ id: content.id, peer, fromMe: true, kind: 'sos', body, sentAt: content.sentAt, status: 'pending', location, battery, ...(liveUntil ? { liveUntil, liveUpdatedAt: now } : {}) });
      await upsertConversation(peer, { lastMessageAt: content.sentAt, lastPreview: '🆘 Emergency SOS', archived: false });
      await sendTo(peer, content, { priority: 'emergency' });
      targets.push({ peer, sosId: content.id });
    }
    if (liveUntil) {
      // A new SOS replaces any live share still running.
      if (liveShare) await actions.stopLiveSos();
      await startLiveSos({ targets, until: liveUntil, startedAt: now }, location);
    }
  },

  /** Stops sharing live location now and tells the receivers. */
  async stopLiveSos() {
    const share = liveShare;
    stopWatching();
    await idbKV.del('liveSos');
    set({ liveSos: null });
    if (share) await sendLiveUpdate(share, undefined, true).catch(() => undefined);
  },

  async acknowledgeSos(m: LocalMessage) {
    await patchMessage(m.id, (x) => ({ ...x, sosAcknowledged: true }));
    await client.send(m.from ?? m.peer, { t: 'sos_ack', id: client.newId(), target: m.id, sentAt: Date.now() }, 'emergency');
  },

  /** Encrypts and uploads a file, then sends its key inside an E2E message. */
  async sendFile(peer: string, file: File | PreparedFile, caption = '', opts: { viewOnce?: boolean } = {}) {
    const prepared = 'meta' in file ? file : await prepareFile(file, { compressImages: get().prefs.compressImages });
    const viewOnce = !!opts.viewOnce && (prepared.meta.kind === 'image' || prepared.meta.kind === 'video');
    // No preview image travels with view-once media: nothing to see before it is opened.
    if (viewOnce) prepared.meta = { ...prepared.meta, thumbnail: undefined };
    const max = get().mediaLimits?.maxBytes;
    if (max && prepared.meta.size > max) throw new Error(`Files up to ${Math.round(max / 1024 / 1024)} MB can be sent.`);
    const conv = get().conversations.find((c) => c.peer === peer);
    const m: LocalMessage = {
      id: client.newId(),
      peer,
      fromMe: true,
      kind: 'attachment',
      body: caption,
      sentAt: Date.now(),
      status: 'pending',
      pendingAttachment: prepared.meta,
      expiresIn: conv?.timer || undefined,
      ...(viewOnce ? { viewOnce: true } : {}),
    };
    await attachBlob(m.id, prepared.blob);
    await putMessage(m);
    await upsertConversation(peer, { lastMessageAt: m.sentAt, lastPreview: preview(m) });
    await uploadAndSend(m.id);
  },

  /**
   * Opens a view-once photo or video: downloads and decrypts it into memory only (never saved),
   * marks it opened on every device and tells the sender. Returns an object URL that the viewer revokes on close.
   */
  async openViewOnce(id: string): Promise<{ url: string; kind: 'image' | 'video'; mime: string }> {
    const m = await getMessage(id);
    if (!m?.viewOnce || m.fromMe || m.opened || !m.attachment) throw new Error('This item can no longer be opened.');
    const a = m.attachment;
    setTransfer(id, { dir: 'down', progress: 0 });
    let plain: Uint8Array;
    try {
      plain = await downloadMedia(client, a, { onProgress: (r, t) => setTransfer(id, { dir: 'down', progress: t ? r / t : 1 }) });
    } catch (e) {
      throw new Error(e instanceof MediaError ? e.message : `Could not open: ${errorText(e)}`);
    } finally {
      setTransfer(id, null);
    }
    const url = URL.createObjectURL(new Blob([plain as BlobPart], { type: a.mime }));
    await markOpened(m);
    void client.sendReceipt(m.from ?? m.peer, [m.id], 'read');
    await sendTo(m.peer, { t: 'opened', id: client.newId(), target: m.id, sentAt: Date.now() });
    return { url, kind: a.kind === 'video' ? 'video' : 'image', mime: a.mime };
  },

  async retryUpload(id: string) {
    const m = await getMessage(id);
    if (m) await putMessage({ ...m, status: 'pending', error: undefined });
    await uploadAndSend(id);
  },

  /** Downloads, verifies and decrypts an attachment (resumable from cached chunks). */
  async download(id: string) {
    if (get().transfers[id]) return;
    const m = await getMessage(id);
    if (!m?.attachment) return;
    const a = m.attachment;
    const d = await db();
    setTransfer(id, { dir: 'down', progress: 0 });
    try {
      const plain = await downloadMedia(client, a, {
        cache: {
          get: async (i) => d.get('chunks', `${a.mediaId}:${i}`),
          set: async (i, data) => void (await d.put('chunks', data, `${a.mediaId}:${i}`)),
        },
        onProgress: (r, t) => setTransfer(id, { dir: 'down', progress: t ? r / t : 1 }),
      });
      await attachBlob(id, new Blob([plain as BlobPart], { type: a.mime }));
      for (let i = 0; i < a.chunkCount; i++) await d.delete('chunks', `${a.mediaId}:${i}`);
    } catch (e) {
      notify(e instanceof MediaError ? e.message : `Download failed: ${errorText(e)}`, 'error');
    } finally {
      setTransfer(id, null);
    }
  },

  async mediaUsage() {
    const d = await db();
    let bytes = 0;
    let count = 0;
    for (const b of await d.getAll('blobs')) {
      bytes += b.size;
      count++;
    }
    return { bytes, count };
  },

  /** Removes downloaded media from this device; it can be downloaded again while the server keeps it. */
  async clearDownloadedMedia() {
    const d = await db();
    const keep = new Set((await d.getAll('messages')).filter((m) => m.pendingAttachment && !m.attachment).map((m) => m.id));
    for (const key of await d.getAllKeys('blobs')) if (!keep.has(key) && !key.startsWith('wp:')) await d.delete('blobs', key);
    await d.clear('chunks');
    for (const url of Object.values(get().mediaUrls)) URL.revokeObjectURL(url);
    set({ mediaUrls: {} });
    if (get().activePeer) await loadMessages(get().activePeer!);
  },

  async logout() {
    await client.logout().catch(() => undefined);
  },
};

const uploading = new Set<string>();
const draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Chats whose draft our other devices know about. */
const draftShared = new Set<string>();
/** Uploads stopped by the connection; they go on by themselves when it is back. */
const waitingUploads = new Set<string>();

async function uploadAndSend(id: string) {
  if (uploading.has(id)) return;
  const m = await getMessage(id);
  const blob = await (await db()).get('blobs', id);
  if (!m || !m.pendingAttachment || !blob) return;
  uploading.add(id);
  waitingUploads.delete(id);
  setTransfer(id, { dir: 'up', progress: 0 });
  try {
    await patchMessage(id, (x) => ({ ...x, status: 'sending', error: undefined }));
    const key = await uploadMedia(client, blob, {
      maxBytes: get().mediaLimits?.maxBytes,
      onProgress: (s, t) => setTransfer(id, { dir: 'up', progress: t ? s / t : 1 }),
    });
    const attachment: Attachment = { ...m.pendingAttachment, ...key };
    const content: Content = {
      t: 'attachment',
      id,
      conversationWith: m.peer,
      attachment,
      sentAt: m.sentAt,
      ...(m.body ? { caption: m.body } : {}),
      ...(m.expiresIn ? { expiresIn: m.expiresIn } : {}),
      ...(m.viewOnce ? { viewOnce: true } : {}),
    };
    // Deleted while it was uploading: don't send it after all.
    const latest = await patchMessage(id, (x) => (x.deleted ? null : { ...x, attachment, pendingAttachment: undefined, status: 'pending' }));
    if (!latest) return;
    await sendTo(m.peer, content);
    if (m.viewOnce) {
      // The sender cannot reopen view-once media either: the local copy goes once it is sent.
      await dropMedia(m);
      await putMessage({ ...((await getMessage(id)) ?? latest), attachment: undefined, pendingAttachment: { ...m.pendingAttachment, name: '' }, viewOnceMediaId: attachment.mediaId });
    }
  } catch (e) {
    const connection = e instanceof ApiRequestError && (e.status === 0 || e.status === 429 || e.status >= 500);
    if (connection) {
      waitingUploads.add(id);
      setTimeout(() => waitingUploads.has(id) && void uploadAndSend(id), 30_000);
    }
    await patchMessage(id, (x) => (x.deleted ? null : { ...x, status: connection ? 'pending' : 'failed', error: connection ? undefined : e instanceof Error ? e.message : 'Upload failed' }));
  } finally {
    uploading.delete(id);
    setTransfer(id, null);
  }
}

/** After a restart, uploads interrupted mid-way start again from the locally kept file. */
async function resumeUploads() {
  const pending = (await (await db()).getAll('messages')).filter((m) => m.fromMe && m.pendingAttachment && !m.attachment && m.status !== 'failed');
  for (const m of pending) void uploadAndSend(m.id);
}

// ---------------- profile photos ----------------
//
// Photos are cached on the device (IndexedDB) by version, and checked against the server at most
// every 10 minutes per person, so lists of chats don't refetch them.

const avatarChecks = new Map<string, number>();

function showAvatar(userId: string, blob: Blob | null) {
  const urls = { ...get().avatarUrls };
  if (urls[userId]) URL.revokeObjectURL(urls[userId]);
  if (blob) urls[userId] = URL.createObjectURL(blob);
  else delete urls[userId];
  set({ avatarUrls: urls });
}

async function refreshAvatar(userId: string, known?: number | null) {
  const cached = await idbKV.get<{ at: number; blob: Blob }>(`avatar:${userId}`);
  if (cached && !get().avatarUrls[userId]) showAvatar(userId, cached.blob);
  let at = known;
  if (at === undefined) {
    try {
      at = (await client.api<{ avatarAt?: number | null }>(userId === get().me?.id ? '/users/me' : `/users/${userId}`)).avatarAt ?? null;
    } catch {
      return;
    }
  }
  if (!at) {
    if (cached) await idbKV.del(`avatar:${userId}`);
    if (get().avatarUrls[userId]) showAvatar(userId, null);
    return;
  }
  if (cached?.at === at) return;
  try {
    const res = await client.fetchBinary(`/users/${userId}/avatar?v=${at}`);
    if (!res.ok) return;
    const blob = await res.blob();
    await idbKV.set(`avatar:${userId}`, { at, blob });
    showAvatar(userId, blob);
  } catch {
    /* offline: keep the cached photo */
  }
}

/** Makes sure a person's photo is loaded (cheap to call from every avatar). */
export function ensureAvatar(userId: string) {
  const last = avatarChecks.get(userId);
  if (last && Date.now() - last < 10 * 60_000) return;
  avatarChecks.set(userId, Date.now());
  void refreshAvatar(userId);
}

/** Crops the middle square of a photo to 384×384 JPEG on the device. */
async function squarePhoto(file: Blob) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = 384;
  c.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 384, 384);
  bmp.close();
  for (const q of [0.86, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= 280 * 1024) return blob;
  }
  throw new Error('That photo could not be made small enough.');
}

// ---------------- SOS live location ----------------
//
// After an SOS with live location, the position is sent again whenever it changes noticeably
// (or at least every minute) for up to 7 hours, end-to-end encrypted to the same people.
// Browsers only provide location while CONNECT is open, so sharing pauses while it is closed
// and resumes on reopening until the 7 hours are up.

export const LIVE_SOS_MS = 7 * 3600_000;
type LiveShare = { targets: { peer: string; sosId: string }[]; until: number; startedAt: number };
let liveShare: LiveShare | null = null;
let liveWatchId: number | null = null;
let liveTimer: ReturnType<typeof setInterval> | null = null;
let lastFix: { lat: number; lng: number; accuracy?: number } | undefined;
let lastSent: { at: number; lat: number; lng: number } | null = null;

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function batteryLevel() {
  if (!get().prefs.shareBattery) return undefined;
  return (navigator as { getBattery?: () => Promise<{ level: number }> }).getBattery?.().then((b) => b.level).catch(() => undefined);
}

async function sendLiveUpdate(share: LiveShare, location: typeof lastFix, ended = false) {
  const sentAt = stamp();
  const battery = ended ? undefined : await batteryLevel();
  for (const t of share.targets) {
    // Updates expire on the server after an hour: a stale position is not worth delivering later.
    await client.send(t.peer, { t: 'sos_live', id: client.newId(), target: t.sosId, location, battery, sentAt, ...(ended ? { ended: true } : {}) }, ended ? { priority: 'emergency' } : { ttlSec: 3600 });
    const mine = await getMessage(t.sosId);
    if (mine) await putMessage({ ...mine, ...(location ? { location } : {}), ...(battery !== undefined ? { battery } : {}), liveUpdatedAt: sentAt, ...(ended ? { liveEnded: true } : {}) });
  }
  if (location) lastSent = { at: sentAt, lat: location.lat, lng: location.lng };
  const cur = get().liveSos;
  if (cur && !ended) set({ liveSos: { ...cur, lastSentAt: sentAt, count: cur.count + 1, error: undefined } });
}

function stopWatching() {
  if (liveWatchId !== null) navigator.geolocation?.clearWatch(liveWatchId);
  if (liveTimer) clearInterval(liveTimer);
  liveWatchId = null;
  liveTimer = null;
  liveShare = null;
  lastSent = null;
}

async function startLiveSos(share: LiveShare, first?: typeof lastFix) {
  stopWatching();
  liveShare = share;
  lastFix = first;
  if (first) lastSent = { at: Date.now(), lat: first.lat, lng: first.lng };
  await idbKV.set('liveSos', share);
  set({ liveSos: { until: share.until, startedAt: share.startedAt, lastSentAt: first ? Date.now() : 0, count: 0 } });
  if (!('geolocation' in navigator)) return set({ liveSos: { ...get().liveSos!, error: 'This device cannot share its location.' } });
  liveWatchId = navigator.geolocation.watchPosition(
    (p) => {
      lastFix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
      // Send when moved 25 m or more, but not more than every 15 seconds.
      if (liveShare && (!lastSent || (Date.now() - lastSent.at >= 15_000 && metres(lastSent, lastFix) >= 25))) void sendLiveUpdate(liveShare, lastFix).catch(() => undefined);
    },
    (e) => {
      const cur = get().liveSos;
      if (cur) set({ liveSos: { ...cur, error: e.code === e.PERMISSION_DENIED ? 'Location permission is off. Allow it to keep sharing.' : 'Location is unavailable right now.' } });
    },
    { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
  );
  liveTimer = setInterval(() => {
    if (!liveShare) return;
    if (Date.now() >= liveShare.until) return void actions.stopLiveSos();
    // A heartbeat at least once a minute, so receivers see it is still live even when standing still.
    if (lastFix && (!lastSent || Date.now() - lastSent.at >= 60_000)) void sendLiveUpdate(liveShare, lastFix).catch(() => undefined);
  }, 5_000);
}

/** After a restart, carry on sharing if the 7 hours are not over yet. */
async function resumeLiveSos() {
  const share = await idbKV.get<LiveShare>('liveSos');
  if (!share) return;
  if (share.until <= Date.now()) {
    await idbKV.del('liveSos');
    liveShare = share;
    return actions.stopLiveSos();
  }
  await startLiveSos(share);
}

/** Shares the current app lock (or its removal) with the user's other devices. */
export async function syncAppLock() {
  await syncToOwnDevices({ appLock: await sharedLock() });
}

/**
 * Merges chats from another of the user's devices (or a backup) into this one. Messages this device
 * already has are kept as they are; new ones are added, and each chat's last message is brought up to date.
 */
async function mergeHistory(conversations: Conversation[], messages: LocalMessage[]) {
  const d = await db();
  let added = 0;
  for (const m of messages) {
    if (!m?.id || (await d.get('messages', m.id))) continue;
    // Scheduled/pending state from the other device is not meaningful here.
    const copy: LocalMessage = { ...m, pendingAttachment: undefined, scheduledFor: undefined, status: m.status === 'pending' || m.status === 'sending' || m.status === 'failed' ? 'failed' : m.status };
    await d.put('messages', copy);
    trackTimed(copy);
    added++;
  }
  for (const c of conversations) {
    if (!c?.peer) continue;
    const mine = await d.get('conversations', c.peer);
    if (!mine) await d.put('conversations', { ...c, unread: 0 });
    else {
      const next = { ...mine };
      if ((c.lastMessageAt ?? 0) > (mine.lastMessageAt ?? 0)) Object.assign(next, { lastMessageAt: c.lastMessageAt, lastPreview: c.lastPreview });
      if (c.nickname && !mine.nickname) next.nickname = c.nickname;
      await d.put('conversations', next);
    }
  }
  await loadConversations();
  if (added && get().activePeer) await loadMessages(get().activePeer!);
  return added;
}

type HistoryKey = NonNullable<Extract<Content, { t: 'sync' }>['history']>;

/** This device's chats, compressed, encrypted and uploaded; returns the key for the other devices. */
async function uploadHistory(): Promise<HistoryKey | null> {
  const d = await db();
  const conversations = await d.getAll('conversations');
  const messages = (await d.getAll('messages')).filter((m) => !m.scheduledFor).map((m) => ({ ...m, pendingAttachment: undefined }));
  if (!messages.length && !conversations.length) return null;
  const json = new Blob([JSON.stringify({ v: 1, conversations, messages })]);
  const gz = new Uint8Array(await new Response(json.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const k = await uploadMedia(client, gz);
  return { mediaId: k.mediaId, key: k.key, header: k.header, sha256: k.sha256, size: k.size, chunkSize: k.chunkSize, chunkCount: k.chunkCount };
}

/** Answers another own device's request with this device's chats. */
async function sendHistory(forDevice: string) {
  const h = await uploadHistory();
  if (h) await syncToOwnDevices({ history: { ...h, forDevice } });
}

async function receiveHistory(h: HistoryKey) {
  try {
    set({ historySyncing: true });
    const gz = await downloadMedia(client, h);
    const json = await new Response(new Blob([gz as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    const data = JSON.parse(json) as { v: number; conversations?: Conversation[]; messages?: LocalMessage[] };
    const added = await mergeHistory(data.conversations ?? [], data.messages ?? []);
    await idbKV.del('history.incoming');
    if (added) notify(`Chats synced from your other device (${added} ${added === 1 ? 'message' : 'messages'}).`);
  } catch (e) {
    // Connection trouble: tried again at the next start. Anything else will not get better.
    if (!(e instanceof ApiRequestError && (e.status === 0 || e.status >= 500))) await idbKV.del('history.incoming');
    notify(`Could not sync chats from your other device: ${errorText(e)}`, 'error');
  } finally {
    set({ historySyncing: false });
  }
}

/**
 * Makes every device of this account show the same chats: sends this device's chats to the others
 * and asks them for theirs. Runs once on each device automatically, and from Settings on demand.
 */
export async function syncHistoryWithOwnDevices() {
  const others = (await client.devices()).filter((dv) => !dv.current);
  if (!others.length) return false;
  const h = await uploadHistory();
  await syncToOwnDevices({ historyRequest: true, ...(h ? { history: h } : {}) });
  await idbKV.set('historySynced', Date.now());
  return true;
}

async function syncHistoryOnce() {
  if (await idbKV.get('historySynced')) return;
  await syncHistoryWithOwnDevices().catch(() => undefined);
}

async function syncToOwnDevices(payload: Omit<Extract<Content, { t: 'sync' }>, 't' | 'id' | 'sentAt'>) {
  const me = get().me?.id;
  if (!me) return;
  await client.send(me, { t: 'sync', id: client.newId(), sentAt: Date.now(), ...payload });
}

async function signedIn(r: AuthResult) {
  try {
    localStorage.setItem('connect.email', r.user.email ?? '');
  } catch {
    /* private mode */
  }
  set({ signedIn: true, me: { ...r.user, privacy: {} }, needsProfile: !r.user.displayName });
  client.connect();
  const me = await client.me();
  set({ me });
  void syncHistoryOnce();
}

/** Which app this is, for the linked-devices list: the Windows/macOS desktop app, the Android/iOS app, or a browser. */
function thisPlatform(): Platform {
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown; Capacitor?: { getPlatform?: () => string } };
  const native = w.Capacitor?.getPlatform?.();
  if (native === 'android' || native === 'ios') return native;
  if (w.__TAURI_INTERNALS__) return /Mac OS/.test(navigator.userAgent) ? 'macos' : 'windows';
  return 'web';
}

function deviceName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` on ${os}` : ''}`;
}

/** Only ids from ACCENTS are applied, so a synced value can never inject arbitrary CSS. */
function applyAccent(id: string) {
  const a = ACCENTS.find((x) => x[0] === id) ?? ACCENTS[0];
  const root = document.documentElement.style;
  root.setProperty('--accent', a[2]);
  root.setProperty('--accent-2', a[3]);
}

function applyTheme(theme: Prefs['theme']) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  set({ dark });
}

const WALLPAPER_KEY = (peer: string) => `wp:${peer}`;

async function setWallpaperBlob(peer: string, blob: Blob | null) {
  const d = await db();
  if (blob) await d.put('blobs', blob, WALLPAPER_KEY(peer));
  else await d.delete('blobs', WALLPAPER_KEY(peer));
  const urls = { ...get().wallpaperUrls };
  if (urls[peer]) URL.revokeObjectURL(urls[peer]);
  if (blob) urls[peer] = URL.createObjectURL(blob);
  else delete urls[peer];
  set({ wallpaperUrls: urls });
}

async function loadWallpaper(peer: string) {
  if (get().wallpaperUrls[peer]) return;
  const blob = await (await db()).get('blobs', WALLPAPER_KEY(peer));
  if (blob) set({ wallpaperUrls: { ...get().wallpaperUrls, [peer]: URL.createObjectURL(blob) } });
}

/** Applies a wallpaper that arrived from one of our own devices (downloading a custom image first). */
async function receiveWallpaper(peer: string, wp: Wallpaper | null) {
  if (wp?.custom) {
    const a = wp.custom;
    try {
      const plain = await downloadMedia(client, a, {});
      await setWallpaperBlob(peer, new Blob([plain as BlobPart], { type: a.mime }));
    } catch {
      return; // expired or unavailable: keep the current wallpaper
    }
  } else {
    await setWallpaperBlob(peer, null);
  }
  await upsertConversation(peer, { wallpaper: wp ?? undefined });
}
