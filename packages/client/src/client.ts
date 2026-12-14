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
  decryptError: { fromUserId: string; fromDeviceId: string; error: string };
  identityChanged: { userId: string };
  signedOut: { reason: string };
};

const MAX_SEND_ATTEMPTS = 8;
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
  private flushing = false;
  /** Last time we asked the server whether this account has other devices (for own-device sync). */
  private selfDevicesCheckedAt = 0;
  state: ConnectionState = 'offline';

  constructor(
    private baseUrl: string,
    private kv: KV,
    private opts: { socketUrl?: string; transports?: string[] } = {},
  ) {
    super();
    this.signal = new SignalClient(kv);
    this.signal.store.onIdentityChange = ({ address }) => this.emit('identityChanged', { userId: address.split('.')[0]! });
  }

  async restore() {
    this.session = (await this.kv.get<Session>('session')) ?? null;
    return this.session;
  }

  // ---------------- HTTP ----------------

  async api<T>(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
    const doFetch = () =>
      fetch(`${this.baseUrl}/api/v1${path}`, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        headers: {
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(init.auth !== false && this.session ? { Authorization: `Bearer ${this.session.accessToken}` } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    let res: Response;
    try {
      res = await doFetch();
    } catch {
      throw new ApiRequestError(0, 'network', 'Cannot reach CONNECT. Check your internet connection.');
    }
    if (res.status === 401 && init.auth !== false && this.session && (await this.refresh())) res = await doFetch();
    if (res.status === 204) return undefined as T;
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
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
    this.refreshing ??= (async () => {
      try {
        const tokens = await this.api<AuthTokens>('/auth/refresh', { body: { refreshToken: this.session!.refreshToken }, auth: false });
        await this.saveSession({ ...this.session!, ...tokens });
        return true;
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) await this.localSignOut('Your session has expired. Please sign in again.');
        return false;
      } finally {
        this.refreshing = undefined;
      }
    })();
    return this.refreshing;
  }

  private async saveSession(s: Session) {
    this.session = s;
    await this.kv.set('session', s);
    if (this.socket) this.socket.auth = { token: s.accessToken };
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

  connect() {
    if (!this.session || this.socket) return;
    this.setState('connecting');
    const socket = io(this.opts.socketUrl ?? this.baseUrl, {
      // A function, so every (re)connection attempt uses the current access token.
      auth: (cb) => cb({ token: this.session?.accessToken }),
      transports: this.opts.transports ?? ['websocket'],
      reconnectionDelayMax: 15_000,
    });
    this.socket = socket;
    socket.on('connect', () => {
      this.setState('online');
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
        else socket.disconnect();
      } else this.setState('offline');
    });
    socket.on(SOCKET_EVENTS.envelope, (env: IncomingEnvelope) => void this.handleEnvelope(env));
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

  /** Reconnects at once (skipping socket.io's back-off), e.g. when the app comes back to the foreground. */
  wake() {
    if (this.socket && !this.socket.connected) this.socket.connect();
  }

  disconnect() {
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
    if (!socket?.connected) return Promise.reject(new Error('offline'));
    return socket.timeout(timeoutMs).emitWithAck(event, payload) as Promise<T>;
  }

  sendTyping(toUserId: string, typing: boolean, groupId?: string) {
    this.socket?.volatile.emit(SOCKET_EVENTS.typing, { toUserId, typing, groupId });
  }

  /** Withdraws a scheduled message from the server before it is released. */
  async cancelScheduled(messageId: string) {
    const outbox = await this.outbox();
    if (outbox.some((i) => i.messageId === messageId)) {
      await this.kv.set('outbox', outbox.filter((i) => i.messageId !== messageId));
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
    if (!messageIds.length) return;
    await this.emitWithAck(SOCKET_EVENTS.receipt, { toUserId, messageIds, status }).catch(() => undefined);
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

  private async handleEnvelope(env: IncomingEnvelope) {
    const me = this.session;
    if (!me) return;
    try {
      const plaintext = await this.signal.decrypt({ userId: env.senderUserId, deviceId: env.senderDeviceId }, env.type, env.body);
      const parsed = ContentSchema.safeParse(JSON.parse(plaintext));
      if (!parsed.success) throw new Error('Unrecognised message content');
      const content = parsed.data;
      const fromMe = env.senderUserId === me.userId;
      const groupId = 'groupId' in content && typeof content.groupId === 'string' ? content.groupId : undefined;
      const peer = groupId ?? ((fromMe && 'conversationWith' in content ? content.conversationWith : undefined) || env.senderUserId);
      this.emit('content', {
        peerUserId: peer,
        groupId,
        fromUserId: env.senderUserId,
        fromDeviceId: env.senderDeviceId,
        fromMe,
        content,
        messageId: env.messageId,
        serverTimestamp: env.serverTimestamp,
        priority: env.priority,
      });
    } catch (e) {
      // Undecryptable envelopes are still acknowledged, otherwise they would be redelivered forever.
      this.emit('decryptError', { fromUserId: env.senderUserId, fromDeviceId: env.senderDeviceId, error: (e as Error).message });
    }
    await this.emitWithAck(SOCKET_EVENTS.ack, { ids: [env.id] }).catch(() => undefined);
  }

  // ---------------- Send ----------------

  /** Queues content for end-to-end encrypted delivery; survives restarts and reconnects. */
  async send(toUserId: string, content: Content, opts: SendOptions | 'normal' | 'emergency' | 'silent' = {}) {
    const o: SendOptions = typeof opts === 'string' ? { priority: opts } : opts;
    const item: OutboxItem = {
      messageId: content.id,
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
      messageId: content.id,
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
    const outbox = await this.outbox();
    outbox.push(item);
    await this.kv.set('outbox', outbox);
    this.emit('outbox', item);
    void this.flushOutbox();
  }

  async outbox() {
    return (await this.kv.get<OutboxItem[]>('outbox')) ?? [];
  }

  async retry(messageId: string) {
    const outbox = await this.outbox();
    const item = outbox.find((i) => i.messageId === messageId);
    if (item) {
      item.status = 'pending';
      item.attempts = 0;
      await this.kv.set('outbox', outbox);
      void this.flushOutbox();
    }
  }

  async flushOutbox() {
    if (this.flushing || !this.socket?.connected) return;
    this.flushing = true;
    try {
      for (;;) {
        const outbox = await this.outbox();
        // Emergency messages always go first.
        const next = outbox.filter((i) => i.status === 'pending').sort((a, b) => (a.priority === b.priority ? a.createdAt - b.createdAt : a.priority === 'emergency' ? -1 : 1))[0];
        if (!next || !this.socket?.connected) break;
        await this.update(next.messageId, { status: 'sending', attempts: next.attempts + 1 });
        try {
          await this.deliver(next);
          await this.update(next.messageId, { status: 'sent' }, true);
        } catch (e) {
          const msg = (e as Error).message;
          const permanent = e instanceof SendRejected;
          const failed = permanent || next.attempts + 1 >= MAX_SEND_ATTEMPTS;
          await this.update(next.messageId, { status: failed ? 'failed' : 'pending', lastError: msg });
          if (!failed) {
            if (msg === 'offline') break;
            await new Promise((r) => setTimeout(r, Math.min(30_000, 500 * 2 ** next.attempts)));
          }
        }
      }
    } finally {
      this.flushing = false;
    }
  }

  private async update(messageId: string, patch: Partial<OutboxItem>, remove = false) {
    const outbox = await this.outbox();
    const item = outbox.find((i) => i.messageId === messageId);
    if (!item) return;
    Object.assign(item, patch);
    await this.kv.set('outbox', remove ? outbox.filter((i) => i.messageId !== messageId) : outbox);
    this.emit('outbox', { ...item });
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
              const bundles = await this.api<PreKeyBundle[]>(`/keys/${me.userId}?deviceIds=${others.join(',')}`);
              for (const b of bundles) await this.signal.processBundle(b);
              await this.kv.set(`devices:${me.userId}`, bundles.map((b) => b.deviceId));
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
      const envelopes = await this.signal.encrypt(targets, plaintext);
      const result = await this.emitWithAck<SendResult>(SOCKET_EVENTS.send, {
        messageId: item.messageId,
        ...(item.groupId ? { groupId: item.groupId } : { recipientUserId: item.toUserId }),
        envelopes,
        priority: item.priority,
        deliverAt: item.deliverAt,
        ttlSec: item.ttlSec,
      });
      if (result.ok) return result;
      if (result.error !== 'mismatched_devices') {
        const message = 'message' in result && result.message ? result.message : result.error;
        if (result.error === 'rate_limited' || result.error === 'server_error') throw new Error(message);
        throw new SendRejected(message);
      }
      const r = result as Extract<SendResult, { error: 'mismatched_devices' }>;
      const extra = new Set(r.extraDevices);
      for (const t of targets) if (extra.has(t.deviceId)) await this.signal.forget(t);
      for (const u of users) {
        const kept = (await this.knownDevices(u)).filter((d) => !extra.has(d));
        await this.kv.set(`devices:${u}`, kept);
      }
      for (const [u, ids] of Object.entries(r.missingByUser ?? {})) {
        const bundles = await this.api<PreKeyBundle[]>(`/keys/${u}?deviceIds=${ids.join(',')}`);
        for (const b of bundles) await this.signal.processBundle(b);
        await this.kv.set(`devices:${u}`, [...new Set([...(await this.knownDevices(u)), ...bundles.map((b) => b.deviceId)])]);
        if (!users.includes(u)) users.push(u);
      }
    }
    throw new Error('Could not agree on recipient devices; will retry.');
  }

  private async establish(userId: string) {
    const bundles = await this.api<PreKeyBundle[]>(`/keys/${userId}`);
    for (const b of bundles) await this.signal.processBundle(b);
    await this.kv.set(
      `devices:${userId}`,
      bundles.map((b) => b.deviceId),
    );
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

class SendRejected extends Error {}
