import { io, type Socket } from 'socket.io-client';
import {
  ContentSchema,
  PREKEY_LOW_WATERMARK_DEFAULT,
  SOCKET_EVENTS,
  type AuthResult,
  type AuthTokens,
  type Content,
  type DeviceEvent,
  type DeviceInfo,
  type EmailCodePurpose,
  type EmailCodeResponse,
  type GroupEvent,
  type GroupInfo,
  type IncomingEnvelope,
  type Platform,
  type PreKeyBundle,
  type PublicUser,
  type SendResult,
} from '@connect/protocol';
import { SignalClient, type KV } from '@connect/signal';
import { Emitter } from './emitter';

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface Session extends AuthTokens {
  userId: string;
  deviceId: string;
  email?: string;
}

export interface ReceivedContent {
  /**
   * The conversation: the other party for 1:1 (equals the sender unless it is a
   * sync copy from our own device), or the group id for group messages.
   */
  peerUserId: string;
  groupId?: string;
  fromUserId: string;
  fromDeviceId: string;
  fromMe: boolean;
  content: Content;
  messageId: string;
  serverTimestamp: number;
  priority: 'normal' | 'emergency' | 'silent';
}

/**
 * Whether the recipient's phone should ring for this content. Things a person sent (a message, photo,
 * reaction, call, SOS, game challenge) notify; background traffic (edits, deletes, read/sync updates,
 * call set-up, live game moves, live SOS location) is 'silent' so it never causes a push.
 */
export function notifyPriority(content: Content): 'normal' | 'silent' {
  switch (content.t) {
    case 'text':
    case 'attachment':
    case 'contact':
    case 'reaction':
    case 'sos':
      return 'normal';
    case 'call':
      return content.action === 'offer' ? 'normal' : 'silent';
    case 'groupcall':
      return content.action === 'start' ? 'normal' : 'silent';
    case 'game':
      return content.action === 'invite' ? 'normal' : 'silent';
    default:
      return 'silent';
  }
}

export type OutboxStatus = 'pending' | 'sending' | 'sent' | 'failed';

export interface SendOptions {
  priority?: 'normal' | 'emergency' | 'silent';
  /** Deliver to the recipient(s) at this time (ms epoch). */
  deliverAt?: number;
  /** Drop if undelivered after this many seconds (call signalling). */
  ttlSec?: number;
  /** Delivery id, when it must differ from the content's own id (sending something again). */
  messageId?: string;
}

export interface OutboxItem {
  messageId: string;
  /** Recipient user, or the group id when groupId is set. */
  toUserId: string;
  groupId?: string;
  deliverAt?: number;
  ttlSec?: number;
  content: Content;
  priority: 'normal' | 'emergency' | 'silent';
  attempts: number;
  status: OutboxStatus;
  lastError?: string;
  createdAt: number;
}

export type ConnectionState = 'offline' | 'connecting' | 'online' | 'unauthorized';

type Events = {
  content: ReceivedContent;
  receipt: { messageIds: string[]; fromUserId: string; status: 'delivered' | 'read'; at: number };
  typing: { fromUserId: string; groupId?: string; typing: boolean };
  group: GroupEvent;
  presence: { userId: string; online: boolean; lastSeen: number | null };
  device: DeviceEvent;
  connection: ConnectionState;
  outbox: OutboxItem;
  decryptError: { fromUserId: string; fromDeviceId: string; error: string; messageId: string; priority: string };
  identityChanged: { userId: string };
  signedOut: { reason: string };
  /** Messages read on another of our own devices. */
  seen: { messageIds: string[] };
};

/** Attempts for errors that are not about the connection. Connection trouble never uses these up: it waits and retries. */
const MAX_SEND_ATTEMPTS = 8;
const SEND_TIMEOUT_MS = 10_000;
/** How often an open app checks its connection and asks for anything it missed. */
const HEARTBEAT_MS = 8_000;
const isTransient = (e: unknown) =>
  e instanceof Unreachable || (e instanceof ApiRequestError && (e.status === 0 || e.status === 401 || e.status === 408 || e.status === 429 || e.status >= 500));
const uuid = () => crypto.randomUUID();

/**
 * Platform-neutral CONNECT client: auth, key management, end-to-end encrypted
 * messaging with multi-device fan-out, offline outbox and delivery receipts.
 * Used by the web app and by integration tests; native apps wrap it with
 * platform secure storage via the KV interface.
 */
export class ConnectClient extends Emitter<Events> {
  readonly signal: SignalClient;
  session: Session | null = null;
  private socket?: Socket;
  private refreshing?: Promise<boolean>;
  /** Conversations being sent right now: one message at a time within a chat, chats side by side. */
  private lanes = new Set<string>();
  /** Messages this app instance is sending. Anything else marked "sending" was cut off (app closed) and is sent again. */
  private inFlight = new Set<string>();
  /** Wakes lanes that are waiting before a retry (e.g. the connection is back). */
  private retryNow = new Set<() => void>();
  private outboxChain: Promise<unknown> = Promise.resolve();
  private deviceChain: Promise<unknown> = Promise.resolve();
  /** Envelopes handled (or being handled) here, so one the server delivers twice is not decrypted twice. */
  private handledQueue: Promise<unknown> = Promise.resolve();
  private inbox = new Map<string, Promise<void>>();
  private acks: string[] = [];
  private ackTimer?: ReturnType<typeof setTimeout>;
  private healing = new Map<string, { at: number; done: Promise<void> }>();
  private connectStartedAt = 0;
  private probing = false;
  private heartbeat?: ReturnType<typeof setInterval>;
  /** Envelopes received and not finished yet: a second copy of one is ignored. */
  private receiving = new Set<string>();
  /** How far this device's clock is off the server's. */
  private clockOffset = 0;
  private lookups = new Set<AbortController>();
  /** Last time we asked the server whether this account has other devices (for own-device sync). */
  private selfDevicesCheckedAt = 0;
  state: ConnectionState = 'offline';

  constructor(
    private baseUrl: string,
    private kv: KV,
    private opts: {
      socketUrl?: string;
      transports?: string[];
      /** Runs a job under a named lock shared by all tabs using the same storage. */
      exclusive?: <T>(name: string, job: () => Promise<T>) => Promise<T>;
    } = {},
  ) {
    super();
    this.signal = new SignalClient(kv, opts.exclusive);
    this.signal.store.onIdentityChange = ({ address }) => this.emit('identityChanged', { userId: address.split('.')[0]! });
  }

  async restore() {
    this.session = (await this.kv.get<Session>('session')) ?? null;
    return this.session;
  }

  // ---------------- HTTP ----------------

  async api<T>(path: string, init: { method?: string; body?: unknown; auth?: boolean; signal?: AbortSignal } = {}): Promise<T> {
    const doFetch = () =>
      fetch(`${this.baseUrl}/api/v1${path}`, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        headers: {
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(init.auth !== false && this.session ? { Authorization: `Bearer ${this.session.accessToken}` } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        // A request on a connection that silently died would otherwise hang for good.
        signal: init.signal ?? AbortSignal.timeout?.(60_000),
      });
    const unreachable = () => {
      throw new ApiRequestError(0, 'network', 'Cannot reach CONNECT. Check your internet connection.');
    };
    let res = await doFetch().catch(unreachable);
    if (res.status === 401 && init.auth !== false && this.session && (await this.refresh())) res = await doFetch().catch(unreachable);
    if (res.status === 204) return undefined as T;
    // The connection may also drop halfway through the answer.
    const raw = await res.text().catch(unreachable);
    let body: Record<string, unknown> = {};
    try {
      if (raw) body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      /* not JSON, e.g. an error page while the server restarts */
    }
    if (!res.ok) {
      throw new ApiRequestError(res.status, String(body.error ?? 'error'), String(body.message ?? `Request failed (${res.status})`), body);
    }
    return body as T;
  }

  /** Authenticated binary request (media chunks). Refreshes the token once on 401. */
  async fetchBinary(path: string, init: { method?: string; body?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Response> {
    const doFetch = () =>
      fetch(`${this.baseUrl}/api/v1${path}`, {
        method: init.method ?? 'GET',
        headers: {
          ...(init.body ? { 'Content-Type': 'application/octet-stream' } : {}),
          ...(this.session ? { Authorization: `Bearer ${this.session.accessToken}` } : {}),
          ...init.headers,
        },
        body: init.body as BodyInit | undefined,
        signal: init.signal,
      });
    let res: Response;
    try {
      res = await doFetch();
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new ApiRequestError(0, 'network', 'Cannot reach CONNECT. Check your internet connection.');
    }
    if (res.status === 401 && this.session && (await this.refresh())) res = await doFetch();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiRequestError(res.status, String(body.error ?? 'error'), String(body.message ?? `Request failed (${res.status})`), body);
    }
    return res;
  }

  private refresh(): Promise<boolean> {
    if (!this.session) return Promise.resolve(false);
    const attempt = async (): Promise<boolean | 'no answer'> => {
      // Another tab may have renewed it already. A refresh token works once: using it again would look like theft and sign us out.
      const stored = await this.kv.get<Session>('session');
      if (stored && this.session && stored.deviceId === this.session.deviceId && stored.refreshToken !== this.session.refreshToken) {
        this.session = stored;
        if (stored.accessExpiresAt > Date.now() + 10_000) return true;
      }
      if (!this.session) return false;
      const abort = new AbortController();
      const t = setTimeout(() => abort.abort(), 12_000);
      try {
        const tokens = await this.api<AuthTokens>('/auth/refresh', { body: { refreshToken: this.session.refreshToken }, auth: false, signal: abort.signal });
        await this.saveSession({ ...this.session, ...tokens });
        return true;
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) await this.localSignOut('Your session has expired. Please sign in again.');
        return abort.signal.aborted || (e instanceof ApiRequestError && e.status === 0) ? 'no answer' : false;
      } finally {
        clearTimeout(t);
      }
    };
    // Without an answer the server may have renewed it all the same. It accepts the old token once more for a minute, so ask again soon.
    const job = async () => {
      for (let tries = 1; ; tries++) {
        const r = await attempt();
        if (r !== 'no answer') return r;
        if (tries === 3) return false;
        await new Promise((r) => setTimeout(r, 700 * tries));
      }
    };
    this.refreshing ??= (this.opts.exclusive ? this.opts.exclusive('refresh', job) : job()).finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async saveSession(s: Session) {
    this.session = s;
    await this.kv.set('session', s);
  }

  // ---------------- Auth ----------------

  /** Emails a 6-digit code: "signup" (with the chosen password), "login" (passwordless) or "reset". */
  requestEmailCode(email: string, purpose: EmailCodePurpose, password?: string) {
    return this.api<EmailCodeResponse>('/auth/email/code', { body: { email, purpose, ...(password ? { password } : {}) }, auth: false });
  }

  /** Confirms an emailed code and links this device (creating the account for "signup"). */
  async verifyEmailCode(email: string, purpose: EmailCodePurpose, code: string, device: { name: string; platform: Platform }, newPassword?: string) {
    // A fresh identity per sign-in: each device has its own keys, never shared or copied.
    const keys = await this.signal.initialise();
    const r = await this.api<AuthResult>('/auth/email/verify', { body: { email, purpose, code, ...(newPassword ? { newPassword } : {}), device: { ...device, keys } }, auth: false });
    await this.startSession(r);
    return r;
  }

  async loginWithPassword(email: string, password: string, device: { name: string; platform: Platform }) {
    const keys = await this.signal.initialise();
    const r = await this.api<AuthResult>('/auth/login', { body: { email, password, device: { ...device, keys } }, auth: false });
    await this.startSession(r);
    return r;
  }

  changePassword(currentPassword: string, newPassword: string) {
    return this.api<void>('/auth/password', { body: { currentPassword, newPassword } });
  }

  private async startSession(r: AuthResult) {
    await this.saveSession({ accessToken: r.accessToken, refreshToken: r.refreshToken, accessExpiresAt: r.accessExpiresAt, userId: r.user.id, deviceId: r.deviceId, email: r.user.email });
  }

  async logout() {
    try {
      await this.api('/auth/logout', { method: 'POST' });
    } finally {
      await this.localSignOut('Signed out');
    }
  }

  private async localSignOut(reason: string) {
    this.disconnect();
    this.session = null;
    await this.kv.del('session');
    this.setState('unauthorized');
    this.emit('signedOut', { reason });
  }

  me() {
    return this.api<PublicUser & { privacy: Record<string, unknown> }>('/users/me');
  }
  updateProfile(body: Record<string, unknown>) {
    return this.api<PublicUser>('/users/me', { method: 'PATCH', body });
  }
  findByEmail(email: string) {
    return this.api<PublicUser>(`/users/by-email/${encodeURIComponent(email.trim().toLowerCase())}`);
  }
  findByPhone(phone: string) {
    return this.api<PublicUser>(`/users/by-phone/${encodeURIComponent(phone)}`);
  }
  devices() {
    return this.api<DeviceInfo[]>('/devices');
  }
  revokeDevice(id: string) {
    return this.api<void>(`/devices/${id}`, { method: 'DELETE' });
  }

  // ---------------- Realtime ----------------

  /** Another real-time channel (a Socket.IO namespace such as '/pen'), signed in the same way as the main one. */
  openNamespace(nsp: string): Socket {
    const socket = io(`${this.opts.socketUrl ?? this.baseUrl}${nsp}`, {
      auth: (cb) => cb({ token: this.session?.accessToken }),
      transports: this.opts.transports ?? ['websocket'],
      // Its own connection, so that replacing a dead main connection never has to wait for this one.
      forceNew: true,
      reconnectionDelayMax: 10_000,
    });
    socket.on('connect_error', async (err) => {
      if (err.message !== 'unauthorized') return;
      if (await this.refresh()) socket.connect();
      else socket.disconnect();
    });
    return socket;
  }

  connect() {
    if (!this.session || this.socket) return;
    this.setState('connecting');
    this.connectStartedAt = Date.now();
    const socket = io(this.opts.socketUrl ?? this.baseUrl, {
      // A function, so every (re)connection attempt uses the current access token, renewed first if it has
      // run out (instead of being turned away and connecting a second time).
      auth: (cb) =>
        void (async () => {
          if (this.session && this.session.accessExpiresAt < Date.now() + 10_000) await this.refresh();
          cb({ token: this.session?.accessToken });
        })(),
      transports: this.opts.transports ?? ['websocket'],
      reconnectionDelay: 500,
      reconnectionDelayMax: 5_000,
      timeout: 10_000,
    });
    this.socket = socket;
    clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => socket.connected && this.wake(), HEARTBEAT_MS);
    (this.heartbeat as { unref?: () => void }).unref?.();
    socket.on('connect', () => {
      this.setState('online');
      this.wake();
      this.flushAcks();
      for (const go of [...this.retryNow]) go();
      if (this.activityNow) socket.emit(SOCKET_EVENTS.activity, { game: this.activityNow });
      void this.flushOutbox();
      void this.replenishPreKeys();
      void this.rotateSignedPreKeyIfDue();
    });
    socket.on('disconnect', () => this.setState('offline'));
    socket.on('connect_error', async (err) => {
      if (err.message === 'unauthorized') {
        // Access token expired: refresh, then let socket.io retry with the new token.
        // Socket.IO does not retry after a middleware rejection, so reconnect explicitly.
        if (await this.refresh()) socket.connect();
        // Signed out: stop. Could not reach the server to renew: try again shortly.
        else if (this.session) setTimeout(() => this.socket === socket && !socket.connected && socket.connect(), 3000);
        else socket.disconnect();
      } else this.setState('offline');
    });
    socket.on(SOCKET_EVENTS.seen, (s: { messageIds: string[] }) => this.emit('seen', s));
    socket.on(SOCKET_EVENTS.envelope, (env: IncomingEnvelope) => this.receive(env));
    socket.on(SOCKET_EVENTS.receipt, (r) => this.emit('receipt', r));
    socket.on(SOCKET_EVENTS.typing, (t) => this.emit('typing', t));
    socket.on(SOCKET_EVENTS.presence, (p) => this.emit('presence', p));
    socket.on(SOCKET_EVENTS.groupEvent, (g: GroupEvent) => this.emit('group', g));
    socket.on(SOCKET_EVENTS.deviceEvent, (d: DeviceEvent) => {
      if (d.kind === 'revoked') void this.kv.del(`devices:${this.session?.userId}`);
      if (d.kind === 'linked') this.selfDevicesCheckedAt = 0;
      this.emit('device', d);
    });
    socket.on(SOCKET_EVENTS.revoked, ({ reason }: { reason: string }) => void this.localSignOut(reason));
  }

  /**
   * Makes sure the connection is live right now, e.g. when the app comes back to the foreground. A phone
   * that slept often holds a connection that looks open but is dead, so an open one is tested too.
   */
  wake() {
    const socket = this.socket;
    if (!socket) return;
    if (!socket.connected) {
      // An attempt that only just started is left alone; one that is waiting or stuck is replaced.
      if (Date.now() - this.connectStartedAt > 4000) this.reconnect();
      return;
    }
    if (this.probing) return;
    this.probing = true;
    const asked = Date.now();
    // Asks for anything that got lost, too. No answer means the connection is dead.
    this.emitWithAck<{ now?: number }>(SOCKET_EVENTS.pull, {}, 5000)
      .then((r) => {
        const took = Date.now() - asked;
        if (r.now && took < 2000) this.clockOffset = Math.round(r.now - asked - took / 2);
      })
      .catch(() => this.socket === socket && this.reconnect())
      .finally(() => (this.probing = false));
  }

  /**
   * Key lookups happen in the middle of sending. If the connection died, a lookup on it would hang long after
   * the new connection is up, so replacing the connection also abandons them (the send is then retried).
   */
  private async fetchKeys(path: string) {
    const abort = new AbortController();
    this.lookups.add(abort);
    const t = setTimeout(() => abort.abort(), 10_000);
    try {
      return await this.api<PreKeyBundle[]>(path, { signal: abort.signal });
    } finally {
      clearTimeout(t);
      this.lookups.delete(abort);
    }
  }

  /** Drops the connection and opens a new one immediately. (`connect()` alone does nothing while socket.io waits to retry.) */
  private reconnect() {
    const socket = this.socket;
    if (!socket) return;
    this.connectStartedAt = Date.now();
    for (const l of this.lookups) l.abort();
    socket.disconnect();
    socket.connect();
  }

  /** The time by the server's clock: devices whose clocks differ would otherwise put messages in a different order. */
  now() {
    return Date.now() + (Math.abs(this.clockOffset) > 500 ? this.clockOffset : 0);
  }

  disconnect() {
    clearInterval(this.heartbeat);
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = undefined;
    if (this.state !== 'unauthorized') this.setState('offline');
  }

  private setState(s: ConnectionState) {
    if (this.state === s) return;
    this.state = s;
    this.emit('connection', s);
  }

  private emitWithAck<T>(event: string, payload: unknown, timeoutMs = 15_000): Promise<T> {
    const socket = this.socket;
    if (!socket?.connected) return Promise.reject(new Unreachable('offline'));
    return socket
      .timeout(timeoutMs)
      .emitWithAck(event, payload)
      .catch(() => {
        throw new Unreachable('No answer from CONNECT');
      }) as Promise<T>;
  }

  sendTyping(toUserId: string, typing: boolean, groupId?: string) {
    this.socket?.volatile.emit(SOCKET_EVENTS.typing, { toUserId, typing, groupId });
  }

  /** Withdraws a scheduled message from the server before it is released. */
  async cancelScheduled(messageId: string) {
    if (await this.changeOutbox((list) => ({ list: list.filter((i) => i.messageId !== messageId), result: list.some((i) => i.messageId === messageId) }))) {
      return { cancelled: true, reachedServer: false };
    }
    const r = await this.emitWithAck<{ ok: boolean; cancelled: number }>(SOCKET_EVENTS.cancel, { messageId });
    return { cancelled: r.cancelled > 0, reachedServer: true };
  }

  // ---------------- Groups ----------------

  groups() {
    return this.api<GroupInfo[]>('/groups');
  }
  createGroup(name: string, memberIds: string[]) {
    return this.api<GroupInfo>('/groups', { body: { name, memberIds } });
  }
  renameGroup(id: string, name: string) {
    return this.api<GroupInfo>(`/groups/${id}`, { method: 'PATCH', body: { name } });
  }
  addGroupMembers(id: string, userIds: string[]) {
    return this.api<GroupInfo>(`/groups/${id}/members`, { body: { userIds } });
  }
  makeGroupAdmin(id: string, userId: string) {
    return this.api<GroupInfo>(`/groups/${id}/admins/${userId}`, { method: 'POST' });
  }
  removeGroupMember(id: string, userId: string) {
    return this.api<void>(`/groups/${id}/members/${userId}`, { method: 'DELETE' });
  }

  async sendReceipt(toUserId: string, messageIds: string[], status: 'read' | 'delivered' = 'read') {
    if (!messageIds.length) return true;
    return this.emitWithAck(SOCKET_EVENTS.receipt, { toUserId, messageIds, status }).then(
      () => true,
      () => false,
    );
  }

  async subscribePresence(userIds: string[]) {
    const r = await this.emitWithAck<{ ok: boolean; presence: Record<string, { online: boolean; lastSeen: number | null; activity?: string | null }> }>(SOCKET_EVENTS.presenceSubscribe, { userIds });
    return r.presence;
  }

  /** Tells people who can see you online which game you are playing (null when you stop). Re-sent after reconnecting. */
  setActivity(game: string | null) {
    this.activityNow = game;
    if (this.socket?.connected) this.socket.emit(SOCKET_EVENTS.activity, { game });
  }
  private activityNow: string | null = null;

  // ---------------- Receive ----------------

  private receive(env: IncomingEnvelope) {
    if (this.receiving.has(env.id)) return;
    this.receiving.add(env.id);
    // In order per sending device; different senders never wait for each other.
    const prev = this.inbox.get(env.senderDeviceId) ?? Promise.resolve();
    const next = prev.then(() => this.handleEnvelope(env)).catch((e) => console.error('Envelope failed', e)).finally(() => this.receiving.delete(env.id));
    this.inbox.set(env.senderDeviceId, next);
    void next.then(() => this.inbox.get(env.senderDeviceId) === next && this.inbox.delete(env.senderDeviceId));
  }

  /** Confirms envelopes in small batches; what could not be confirmed is confirmed after reconnecting. */
  private ack(id: string) {
    this.acks.push(id);
    this.ackTimer ??= setTimeout(() => this.flushAcks(), 25);
  }
  private flushAcks() {
    clearTimeout(this.ackTimer);
    this.ackTimer = undefined;
    if (!this.socket?.connected) return;
    while (this.acks.length) {
      const ids = this.acks.splice(0, 500);
      this.emitWithAck<{ ok: boolean }>(SOCKET_EVENTS.ack, { ids }).catch(() => void this.acks.push(...ids));
    }
  }

  /** One tab at a time per sending device: with the app open in several tabs, each of them receives every message. */
  private handleEnvelope(env: IncomingEnvelope) {
    const job = () => this.handleInTurn(env);
    return this.opts.exclusive ? this.opts.exclusive(`inbox:${env.senderDeviceId}`, job) : job();
  }

  private async handleInTurn(env: IncomingEnvelope) {
    const me = this.session;
    if (!me) return;
    const isHandled = async () => ((await this.kv.get<string[]>('handledEnvelopes')) ?? []).includes(env.id);
    // Delivered again because our confirmation was lost: it is already saved, only confirm it.
    if (await isHandled()) return this.ack(env.id);
    // The decrypted text waits here until it is saved as a message: it cannot be decrypted a second time.
    const kept = `incoming:${env.id}`;
    try {
      const plaintext = (await this.kv.get<string>(kept)) ?? (await this.signal.decrypt({ userId: env.senderUserId, deviceId: env.senderDeviceId }, env.type, env.body, kept));
      const parsed = ContentSchema.safeParse(JSON.parse(plaintext));
      if (!parsed.success) throw new Error('Unrecognised message content');
      const content = parsed.data;
      const fromMe = env.senderUserId === me.userId;
      const groupId = 'groupId' in content && typeof content.groupId === 'string' ? content.groupId : undefined;
      const peer = groupId ?? ((fromMe && 'conversationWith' in content ? content.conversationWith : undefined) || env.senderUserId);
      const received: ReceivedContent = {
        peerUserId: peer,
        groupId,
        fromUserId: env.senderUserId,
        fromDeviceId: env.senderDeviceId,
        fromMe,
        content,
        messageId: env.messageId,
        serverTimestamp: env.serverTimestamp,
        priority: env.priority,
      };
      // Saved before it is confirmed: the server's copy is deleted on confirmation.
      for (let tries = 1; !(await this.emitAsync('content', received)); tries++) {
        // Storage trouble (a full or closed database): not confirmed, so it is delivered again a few seconds later.
        if (tries === 3) return;
        await new Promise((r) => setTimeout(r, 500 * tries));
      }
    } catch (e) {
      // Undecryptable envelopes are still acknowledged, otherwise they would be redelivered forever.
      void this.heal(env);
      this.emit('decryptError', { fromUserId: env.senderUserId, fromDeviceId: env.senderDeviceId, error: (e as Error).message, messageId: env.messageId, priority: env.priority });
    }
    await this.markHandled(env.id);
    await this.kv.del(kept);
    this.ack(env.id);
  }

  /** Remembers the last 1000 finished envelopes, one change at a time: messages from different senders finish together. */
  private markHandled(id: string) {
    const job = async () => {
      const list = ((await this.kv.get<string[]>('handledEnvelopes')) ?? []).filter((x) => x !== id);
      await this.kv.set('handledEnvelopes', [...list, id].slice(-1000));
    };
    const run = () => (this.opts.exclusive ? this.opts.exclusive('handled', job) : job());
    const next = this.handledQueue.then(run, run);
    this.handledQueue = next.catch(() => undefined);
    return next;
  }

  /** A device's messages no longer decrypt: start a fresh session with it, which it adopts with our next message. */
  private async heal(env: IncomingEnvelope) {
    const { senderUserId: userId, senderDeviceId: deviceId } = env;
    // Several failures in a row wait for the one repair that is under way.
    const recent = this.healing.get(deviceId);
    const fresh = !recent || Date.now() - recent.at > 60_000;
    const repair = fresh
      ? this.fetchKeys(`/keys/${userId}?deviceIds=${deviceId}`).then(async (list) => {
          for (const b of list) await this.signal.processBundle(b);
        })
      : recent.done;
    if (fresh) this.healing.set(deviceId, { at: Date.now(), done: repair });
    try {
      await repair;
    } catch {
      if (this.healing.get(deviceId)?.done === repair) this.healing.delete(deviceId); // tried again on the next failure
      return;
    }
    // The other device keeps using the broken session until it hears from us in the new one. The same note asks for the
    // message again. For silent traffic only the first failure does this, so two devices can never answer each other for ever.
    if (!fresh && env.priority === 'silent') return;
    await this.send(userId, { t: 'unschedule', id: uuid(), target: uuid(), sentAt: this.now(), resend: env.messageId }, 'silent');
  }

  /** Tells our own other devices (and the server, which clears their notifications) that these were read here. */
  async sendSeen(messageIds: string[]) {
    for (let i = 0; i < messageIds.length; i += 500) await this.emitWithAck(SOCKET_EVENTS.seen, { messageIds: messageIds.slice(i, i + 500) });
  }

  // ---------------- Send ----------------

  /** Queues content for end-to-end encrypted delivery; survives restarts and reconnects. */
  async send(toUserId: string, content: Content, opts: SendOptions | 'normal' | 'emergency' | 'silent' = {}) {
    const o: SendOptions = typeof opts === 'string' ? { priority: opts } : opts;
    const item: OutboxItem = {
      messageId: o.messageId ?? content.id,
      toUserId,
      content,
      priority: o.priority ?? notifyPriority(content),
      deliverAt: o.deliverAt,
      ttlSec: o.ttlSec,
      attempts: 0,
      status: 'pending',
      createdAt: Date.now(),
    };
    await this.enqueue(item);
    return item;
  }

  /** Queues content for every member of a group (each device gets its own Signal ciphertext). */
  async sendToGroup(groupId: string, content: Content, opts: SendOptions = {}) {
    const item: OutboxItem = {
      messageId: opts.messageId ?? content.id,
      toUserId: groupId,
      groupId,
      content,
      priority: opts.priority ?? notifyPriority(content),
      deliverAt: opts.deliverAt,
      ttlSec: opts.ttlSec,
      attempts: 0,
      status: 'pending',
      createdAt: Date.now(),
    };
    await this.enqueue(item);
    return item;
  }

  private async enqueue(item: OutboxItem) {
    await this.changeOutbox((list) => ({ list: [...list, item] }));
    this.emit('outbox', item);
    void this.flushOutbox();
  }

  async outbox() {
    return (await this.kv.get<OutboxItem[]>('outbox')) ?? [];
  }

  /** Every change to the outbox goes through here, one at a time, so two messages can never overwrite each other. */
  private changeOutbox<R = undefined>(fn: (list: OutboxItem[]) => { list: OutboxItem[]; result?: R }): Promise<R | undefined> {
    const job = async () => {
      const { list, result } = fn(await this.outbox());
      await this.kv.set('outbox', list);
      return result;
    };
    const run = () => (this.opts.exclusive ? this.opts.exclusive('outbox', job) : job());
    const next = this.outboxChain.then(run, run);
    this.outboxChain = next.catch(() => undefined);
    return next;
  }

  async retry(messageId: string) {
    await this.update(messageId, { status: 'pending', attempts: 0, lastError: undefined });
    void this.flushOutbox();
  }

  /** Sends everything waiting. Chats go side by side, so one slow or failing message holds up only its own chat. */
  async flushOutbox() {
    if (!this.socket?.connected) return;
    const waiting = (await this.outbox()).filter((i) => i.status !== 'failed' && !this.inFlight.has(i.messageId));
    for (const lane of new Set(waiting.map((i) => i.toUserId))) if (!this.lanes.has(lane)) void this.runLane(lane);
  }

  private async runLane(lane: string) {
    this.lanes.add(lane);
    try {
      let waits = 0;
      for (;;) {
        // Emergency messages always go first.
        const next = (await this.outbox())
          .filter((i) => i.toUserId === lane && (i.status === 'pending' || i.status === 'sending'))
          .sort((a, b) => (a.priority === b.priority ? a.createdAt - b.createdAt : a.priority === 'emergency' ? -1 : 1))[0];
        if (!next || !this.socket?.connected) break;
        this.inFlight.add(next.messageId);
        try {
          await this.update(next.messageId, { status: 'sending' });
          await this.deliver(next);
          await this.update(next.messageId, { status: 'sent' }, true);
          waits = 0;
        } catch (e) {
          const msg = (e as Error).message;
          const transient = isTransient(e);
          const attempts = next.attempts + (transient ? 0 : 1);
          const failed = e instanceof SendRejected || attempts >= MAX_SEND_ATTEMPTS;
          // Expired call signalling is of no use to anyone: it is dropped rather than kept as "failed".
          await this.update(next.messageId, { status: failed ? 'failed' : 'pending', attempts, lastError: msg }, failed && !!next.ttlSec);
          if (failed) continue;
          // No answer on an "open" connection: it is probably dead, so replace it instead of waiting.
          if (e instanceof Unreachable && this.socket?.connected) this.wake();
          if (!this.socket?.connected) break; // carries on when the connection is back
          await this.pause(Math.min(10_000, 400 * 2 ** waits++));
        } finally {
          this.inFlight.delete(next.messageId);
        }
      }
    } finally {
      this.lanes.delete(lane);
    }
    // Something queued (or reconnected) in the moment this lane was finishing.
    if (this.socket?.connected && (await this.outbox()).some((i) => i.toUserId === lane && i.status !== 'failed' && !this.inFlight.has(i.messageId)) && !this.lanes.has(lane)) void this.runLane(lane);
  }

  /** Waits before a retry, or less if the connection comes back first. */
  private pause(ms: number) {
    return new Promise<void>((resolve) => {
      const go = () => {
        clearTimeout(t);
        this.retryNow.delete(go);
        resolve();
      };
      const t = setTimeout(go, ms);
      this.retryNow.add(go);
    });
  }

  private async update(messageId: string, patch: Partial<OutboxItem>, remove = false) {
    const item = await this.changeOutbox<OutboxItem>((list) => {
      const found = list.find((i) => i.messageId === messageId);
      if (!found) return { list };
      const next = { ...found, ...patch };
      return { list: remove ? list.filter((i) => i !== found) : list.map((i) => (i === found ? next : i)), result: next };
    });
    if (item) this.emit('outbox', item);
  }

  /**
   * Encrypts the content once per recipient device (all devices of every
   * recipient, plus our own other devices) and hands the envelopes to the
   * server. When the server reports a different device set (someone linked or
   * removed a device, or group membership changed) we fetch the missing key
   * bundles, drop stale sessions and try again.
   */
  private async deliver(item: OutboxItem) {
    const me = this.session!;
    const plaintext = JSON.stringify(item.content);
    if (item.ttlSec && Date.now() - item.createdAt > item.ttlSec * 1000) throw new SendRejected('Expired before it could be sent.');
    const users = item.groupId
      ? [...new Set([...(await this.api<GroupInfo>(`/groups/${item.groupId}`)).members.map((m) => m.userId), me.userId])]
      : [...new Set([item.toUserId, me.userId])];
    for (const u of users) if ((await this.kv.get<string[]>(`devices:${u}`)) === undefined) await this.establish(u);

    for (let attempt = 0; attempt < 4; attempt++) {
      const targets: { userId: string; deviceId: string }[] = [];
      for (const u of users) for (const d of await this.knownDevices(u)) targets.push({ userId: u, deviceId: d });
      if (!targets.length) {
        if (!item.groupId && item.toUserId === me.userId) {
          // Own-device sync with no other device known: ask the server (cheaply, at most once a minute
          // or right after a device is linked) whether one was added since, instead of silently skipping it.
          if (attempt === 0 && Date.now() - this.selfDevicesCheckedAt > 60_000) {
            this.selfDevicesCheckedAt = Date.now();
            const others = (await this.devices()).filter((d) => !d.current).map((d) => d.id);
            if (others.length) {
              const bundles = await this.fetchKeys(`/keys/${me.userId}?deviceIds=${others.join(',')}`);
              for (const b of bundles) await this.signal.processBundle(b);
              await this.changeDevices(me.userId, () => bundles.map((b) => b.deviceId));
              continue;
            }
          }
          // No other device is linked: syncing to our own devices is a no-op, not a failure.
          return { ok: true, serverTimestamp: Date.now() };
        }
        if (attempt === 0) {
          for (const u of users) await this.establish(u);
          continue;
        }
        if (item.groupId) return { ok: true, serverTimestamp: Date.now() }; // a group where nobody else has a device
        throw new SendRejected('This user has no active devices.');
      }
      let envelopes;
      try {
        envelopes = await this.signal.encrypt(targets, plaintext);
      } catch (e) {
        // A missing or damaged session with one of the devices: set the sessions up again and retry.
        if (attempt >= 2) throw e;
        for (const u of users) await this.establish(u);
        continue;
      }
      const result = await this.emitWithAck<SendResult>(SOCKET_EVENTS.send, {
        messageId: item.messageId,
        ...(item.groupId ? { groupId: item.groupId } : { recipientUserId: item.toUserId }),
        envelopes,
        priority: item.priority,
        deliverAt: item.deliverAt,
        ttlSec: item.ttlSec,
      }, SEND_TIMEOUT_MS);
      if (result.ok) return result;
      if (result.error !== 'mismatched_devices') {
        const message = 'message' in result && result.message ? result.message : result.error;
        if (result.error === 'rate_limited' || result.error === 'server_error') throw new Unreachable(message);
        throw new SendRejected(message);
      }
      const r = result as Extract<SendResult, { error: 'mismatched_devices' }>;
      const extra = new Set(r.extraDevices);
      for (const t of targets) if (extra.has(t.deviceId)) await this.signal.forget(t);
      for (const u of users) {
        await this.changeDevices(u, (known) => known.filter((d) => !extra.has(d)));
      }
      for (const [u, ids] of Object.entries(r.missingByUser ?? {})) {
        const bundles = await this.fetchKeys(`/keys/${u}?deviceIds=${ids.join(',')}`);
        for (const b of bundles) await this.signal.processBundle(b);
        await this.changeDevices(u, (known) => [...new Set([...known, ...bundles.map((b) => b.deviceId)])]);
        if (!users.includes(u)) users.push(u);
      }
    }
    throw new Error('Could not agree on recipient devices; will retry.');
  }

  private async establish(userId: string) {
    const bundles = await this.fetchKeys(`/keys/${userId}`);
    for (const b of bundles) await this.signal.processBundle(b);
    await this.changeDevices(userId, () => bundles.map((b) => b.deviceId));
  }

  /** Changes a person's known devices, one change at a time (several chats may be sending at once). */
  private changeDevices(userId: string, fn: (known: string[]) => string[]) {
    const run = async () => this.kv.set(`devices:${userId}`, fn(await this.knownDevices(userId)));
    const next = this.deviceChain.then(run, run);
    this.deviceChain = next.catch(() => undefined);
    return next;
  }

  private async knownDevices(userId: string) {
    return (await this.kv.get<string[]>(`devices:${userId}`)) ?? [];
  }

  /** Rotates the signed prekey weekly (Signal recommends periodic rotation; old sessions are unaffected). */
  async rotateSignedPreKeyIfDue(maxAgeMs = 7 * 86_400_000) {
    try {
      const last = (await this.kv.get<number>('spkRotatedAt')) ?? 0;
      if (!last) return void (await this.kv.set('spkRotatedAt', Date.now()));
      if (Date.now() - last < maxAgeMs) return;
      const signedPreKey = await this.signal.rotateSignedPreKey();
      await this.api('/keys/me/signed', { method: 'PUT', body: { signedPreKey } });
      await this.kv.set('spkRotatedAt', Date.now());
    } catch {
      /* retried on next connect */
    }
  }

  private async replenishPreKeys() {
    try {
      const { remaining } = await this.api<{ remaining: number }>('/keys/me/count');
      if (remaining < PREKEY_LOW_WATERMARK_DEFAULT) {
        const preKeys = await this.signal.generatePreKeys(100);
        await this.api('/keys/me/prekeys', { body: { preKeys } });
      }
    } catch {
      /* retried on next connect */
    }
  }

  newId() {
    return uuid();
  }
}

/** Refused for good: retrying would not help. */
class SendRejected extends Error {}
/** The server could not be reached, did not answer or was busy: keeps being retried. */
class Unreachable extends Error {}
