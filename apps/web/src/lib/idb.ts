import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { KV } from '@connect/signal';
import type { Attachment, GroupMember, Wallpaper } from '@connect/protocol';

export type MessageStatus = 'pending' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface LocalMessage {
  id: string;
  peer: string;
  fromMe: boolean;
  kind: 'text' | 'sos' | 'attachment' | 'contact' | 'call' | 'game';
  /** Game challenge: which game, the race session and its shared seed; status once answered. */
  game?: { id: string; session: string; seed: number; host?: string; status?: 'joined' | 'declined'; result?: { me: number; them: number }; text?: string };
  /** Sender user id (group messages from others). */
  from?: string;
  /** Scheduled delivery time, while the message is still waiting on the server. */
  scheduledFor?: number;
  pinned?: boolean;
  contact?: { userId: string; name: string; phone?: string };
  call?: { video: boolean; outcome: 'missed' | 'declined' | 'completed' | 'cancelled' | 'busy' | 'failed'; durationSec?: number };
  /** Per-member receipt state for group messages. */
  receipts?: Record<string, 'delivered' | 'read'>;
  /** On-device translation, never sent anywhere. */
  translation?: string;
  body: string;
  sentAt: number;
  status: MessageStatus;
  error?: string;
  replyTo?: string;
  forwarded?: boolean;
  edited?: boolean;
  deleted?: boolean;
  reactions?: Record<string, string>;
  /** Disappearing timer (seconds) and absolute deletion time once read/sent. */
  expiresIn?: number;
  expiresAt?: number;
  location?: { lat: number; lng: number; accuracy?: number };
  battery?: number;
  sosAcknowledged?: boolean;
  /** SOS live location: shared until this time, last update time, or stopped early. */
  liveUntil?: number;
  liveUpdatedAt?: number;
  liveEnded?: boolean;
  /** View-once photo or video; `opened` once it has been viewed (then the media is gone everywhere). */
  viewOnce?: boolean;
  opened?: boolean;
  /** Sender side: the uploaded file's id, removed from the server once the recipient opens it. */
  viewOnceMediaId?: string;
  attachment?: Attachment;
  /** Outgoing attachment before upload finishes: metadata without key material. */
  pendingAttachment?: Pick<Attachment, 'name' | 'mime' | 'kind' | 'size' | 'width' | 'height' | 'durationMs' | 'waveform' | 'thumbnail'>;
}

export interface Conversation {
  peer: string;
  name: string;
  phone?: string;
  lastMessageAt: number;
  lastPreview: string;
  unread: number;
  archived?: boolean;
  hidden?: boolean;
  pinned?: boolean;
  draft?: string;
  timer?: number;
  emergencyContact?: boolean;
  isGroup?: boolean;
  members?: GroupMember[];
  /** We were removed from (or left) this group. */
  left?: boolean;
  /** Private nickname, seen only by this user (synced to their own devices). Shown instead of `name`. */
  nickname?: string;
  /** In memory only: the contact's own name when a nickname is shown in `name`. */
  realName?: string;
  /** User-chosen category for filtering. */
  category?: string;
  /** No sound or notification on this device (SOS still alerts). */
  muted?: boolean;
  /** Chat wallpaper (synced to own devices). `local` = custom image not yet synced. Unset = the default from Settings. */
  wallpaper?: Wallpaper & { local?: boolean };
}

interface Schema extends DBSchema {
  kv: { key: string; value: unknown };
  messages: { key: string; value: LocalMessage; indexes: { byPeer: [string, number] } };
  conversations: { key: string; value: Conversation };
  /** Decrypted media (and outgoing files awaiting upload), keyed by message id. */
  blobs: { key: string; value: Blob };
  /** Downloaded ciphertext chunks, keyed "<mediaId>:<index>", so downloads resume after restarts. */
  chunks: { key: string; value: Uint8Array };
}

let dbp: Promise<IDBPDatabase<Schema>> | undefined;

/**
 * Local device storage. On the web this is IndexedDB (not hardware-backed;
 * see docs/SECURITY.md). Native apps use SQLite/SQLCipher with keys in
 * Keychain / Keystore / DPAPI behind the same interfaces.
 */
export function db() {
  dbp ??= openDB<Schema>('connect', 2, {
    // Phones may close the database while the app is in the background; it is simply opened again on next use.
    terminated: () => (dbp = undefined),
    blocking: (_from, _to, e) => ((e.target as IDBDatabase).close(), (dbp = undefined)),
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('kv');
        d.createObjectStore('messages', { keyPath: 'id' }).createIndex('byPeer', ['peer', 'sentAt']);
        d.createObjectStore('conversations', { keyPath: 'peer' });
      }
      if (oldVersion < 2) {
        d.createObjectStore('blobs');
        d.createObjectStore('chunks');
      }
    },
  }).catch((e) => {
    dbp = undefined; // so the next use tries again
    throw e;
  });
  return dbp;
}

/** iPhones can break the connection to the database without saying so: checks it, so it is reopened if needed. */
export async function checkDb() {
  try {
    await (await db()).get('kv', 'session');
  } catch {
    dbp = undefined;
  }
}

export const idbKV: KV = {
  async get<T>(key: string) {
    return (await (await db()).get('kv', key)) as T | undefined;
  },
  async set(key, value) {
    await (await db()).put('kv', value, key);
  },
  async del(key) {
    await (await db()).delete('kv', key);
  },
  async setMany(entries) {
    const tx = (await db()).transaction('kv', 'readwrite');
    for (const [key, value] of entries) void (value === undefined ? tx.store.delete(key) : tx.store.put(value, key));
    await tx.done;
  },
};

export async function wipeLocalData() {
  const d = await db();
  await Promise.all([d.clear('kv'), d.clear('messages'), d.clear('conversations'), d.clear('blobs'), d.clear('chunks')]);
}
