import { z } from 'zod';

export const ATTACHMENT_KINDS = ['image', 'video', 'audio', 'voice', 'file'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/**
 * Everything needed to fetch and decrypt an attachment. Lives only inside the
 * Signal ciphertext: the server stores the encrypted chunks but never the key.
 */
export const AttachmentSchema = z.object({
  mediaId: z.string().uuid(),
  /** libsodium secretstream key (base64). */
  key: z.string().max(64),
  /** libsodium secretstream header (base64). */
  header: z.string().max(64),
  /** SHA-256 of the plaintext (hex), verified after decryption. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().nonnegative(),
  chunkSize: z.number().int().positive(),
  chunkCount: z.number().int().positive(),
  mime: z.string().max(128),
  name: z.string().max(255),
  kind: z.enum(ATTACHMENT_KINDS),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  /** Voice notes: 0–255 amplitude bars for the waveform. */
  waveform: z.array(z.number().int().min(0).max(255)).max(128).optional(),
  /** Tiny preview (data URL, <= 12 KB) shown before download. */
  thumbnail: z.string().max(16_384).optional(),
  /** Speech-to-text transcript produced on the sender's device (optional). */
  transcript: z.string().max(10_000).optional(),
});

export const WallpaperSchema = z.object({
  preset: z.string().max(32).optional(),
  custom: AttachmentSchema.optional(),
  /** 0 to 0.8: darkens the wallpaper for readability. */
  dim: z.number().min(0).max(0.8).optional(),
});
export type Wallpaper = z.infer<typeof WallpaperSchema>;

export type Attachment = z.infer<typeof AttachmentSchema>;

/**
 * Plaintext content that lives INSIDE the Signal ciphertext. The server never
 * sees any of this. Everything users perceive as "message features" (replies,
 * edits, reactions, disappearing timers, contact cards) is encoded here.
 */
export const ContentSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('text'),
    id: z.string().uuid(),
    conversationWith: z.string().uuid(),
    /** Set for group messages; conversationWith then equals groupId. */
    groupId: z.string().uuid().optional(),
    /** Set when the sender scheduled this message. */
    scheduledFor: z.number().optional(),
    body: z.string().max(64 * 1024),
    sentAt: z.number(),
    replyTo: z.string().uuid().optional(),
    forwarded: z.boolean().optional(),
    /** Seconds until deletion after being read; 0/undefined = off. */
    expiresIn: z.number().int().nonnegative().optional(),
  }),
  z.object({
    t: z.literal('attachment'),
    id: z.string().uuid(),
    conversationWith: z.string().uuid(),
    groupId: z.string().uuid().optional(),
    scheduledFor: z.number().optional(),
    attachment: AttachmentSchema,
    caption: z.string().max(4096).optional(),
    sentAt: z.number(),
    replyTo: z.string().uuid().optional(),
    forwarded: z.boolean().optional(),
    expiresIn: z.number().int().nonnegative().optional(),
    /** View once: the recipient can open the photo or video one time; it is then deleted on every device and on the server. */
    viewOnce: z.boolean().optional(),
  }),
  /** Tells the sender (and the recipient's own devices) that a view-once photo or video was opened. */
  z.object({ t: z.literal('opened'), id: z.string().uuid(), target: z.string().uuid(), sentAt: z.number() }),
  z.object({ t: z.literal('edit'), id: z.string().uuid(), target: z.string().uuid(), body: z.string().max(64 * 1024), sentAt: z.number() }),
  z.object({ t: z.literal('delete'), id: z.string().uuid(), target: z.string().uuid(), sentAt: z.number() }),
  z.object({ t: z.literal('reaction'), id: z.string().uuid(), target: z.string().uuid(), emoji: z.string().max(16), remove: z.boolean().optional(), sentAt: z.number() }),
  z.object({ t: z.literal('timer'), id: z.string().uuid(), conversationWith: z.string().uuid(), groupId: z.string().uuid().optional(), expiresIn: z.number().int().nonnegative(), sentAt: z.number() }),
  z.object({
    t: z.literal('sos'),
    id: z.string().uuid(),
    conversationWith: z.string().uuid(),
    body: z.string().max(1000),
    location: z.object({ lat: z.number(), lng: z.number(), accuracy: z.number().optional() }).optional(),
    battery: z.number().min(0).max(1).optional(),
    sentAt: z.number(),
    /** Live location: updates follow as `sos_live` until this time (at most 7 hours). */
    liveUntil: z.number().optional(),
  }),
  /** A live-location update for an SOS (end-to-end encrypted like everything else). `ended` stops sharing early. */
  z.object({
    t: z.literal('sos_live'),
    id: z.string().uuid(),
    target: z.string().uuid(),
    location: z.object({ lat: z.number(), lng: z.number(), accuracy: z.number().optional() }).optional(),
    battery: z.number().min(0).max(1).optional(),
    ended: z.boolean().optional(),
    sentAt: z.number(),
  }),
  z.object({
    t: z.literal('contact'),
    id: z.string().uuid(),
    conversationWith: z.string().uuid(),
    groupId: z.string().uuid().optional(),
    contact: z.object({ userId: z.string().uuid(), name: z.string().max(64), phone: z.string().max(32).optional() }),
    sentAt: z.number(),
  }),
  /** Pins/unpins a message for everyone in the conversation. */
  z.object({ t: z.literal('pin'), id: z.string().uuid(), target: z.string().uuid(), pinned: z.boolean(), sentAt: z.number() }),
  /** Withdraws a scheduled message that may already have reached a device. */
  // `resend`: a message its receiver could not decrypt; whoever sent it sends it again. (It travels with a
  // content type that older versions ignore for an unknown target.)
  z.object({ t: z.literal('unschedule'), id: z.string().uuid(), target: z.string().uuid(), sentAt: z.number(), resend: z.string().uuid().optional() }),
  /**
   * 1:1 WebRTC call signalling. SDP and ICE travel inside Signal ciphertext, so
   * the DTLS fingerprints are authenticated end to end and the server never sees them.
   */
  z.object({
    t: z.literal('call'),
    id: z.string().uuid(),
    conversationWith: z.string().uuid(),
    callId: z.string().uuid(),
    action: z.enum(['offer', 'answer', 'ice', 'hangup', 'reject', 'busy', 'renegotiate']),
    video: z.boolean().optional(),
    sdp: z.string().max(64_000).optional(),
    candidate: z.unknown().optional(),
    sentAt: z.number(),
  }),
  /** Group call invitation carrying the room's shared E2EE media key. */
  z.object({
    t: z.literal('groupcall'),
    id: z.string().uuid(),
    conversationWith: z.string().uuid(),
    groupId: z.string().uuid(),
    callId: z.string().uuid(),
    action: z.enum(['start', 'end']),
    key: z.string().max(128).optional(),
    video: z.boolean().optional(),
    sentAt: z.number(),
  }),
  /**
   * Games: a challenge to a friend and the live race that follows. Both players get the same seed, so
   * they play the same level or puzzle; scores are exchanged as they play. Only the invite is kept in the chat.
   */
  z.object({
    t: z.literal('game'),
    id: z.string().uuid(),
    session: z.string().uuid(),
    game: z.string().regex(/^[a-z0-9-]{1,32}$/),
    action: z.enum(['invite', 'join', 'decline', 'start', 'score', 'finish', 'leave', 'move', 'signal']),
    seed: z.number().int().nonnegative().optional(),
    score: z.number().int().nonnegative().max(1e9).optional(),
    /** Set when the game is played in a group chat. */
    groupId: z.string().uuid().optional(),
    /** The 1:1 chat it belongs to (so the sender's other devices file it correctly). */
    conversationWith: z.string().uuid().optional(),
    /**
     * Game-specific JSON: the player list on 'start', the moves played on 'move'. 'signal' carries a live
     * game's WebRTC offer/answer between two players (so the data channel's keys are agreed end to end),
     * or, while a direct channel can't be opened, the live game state itself.
     */
    data: z.string().max(48_000).optional(),
    sentAt: z.number(),
  }),
  z.object({ t: z.literal('sos_ack'), id: z.string().uuid(), target: z.string().uuid(), sentAt: z.number() }),
  /** Sent only to the sender's own other devices: keeps state in sync (drafts, archive, hidden, read). */
  z.object({
    t: z.literal('sync'),
    id: z.string().uuid(),
    sentAt: z.number(),
    sent: z.object({ to: z.string().uuid(), content: z.unknown() }).optional(),
    conversation: z
      .object({
        with: z.string().uuid(),
        archived: z.boolean().optional(),
        hidden: z.boolean().optional(),
        pinned: z.boolean().optional(),
        draft: z.string().max(64 * 1024).optional(),
        category: z.string().max(32).optional(),
        /** A private nickname for this contact, seen only by the user (null removes it). */
        nickname: z.string().max(64).nullable().optional(),
        /** Per-chat wallpaper: a built-in preset id, or an encrypted image uploaded like any attachment. null resets to the default. */
        wallpaper: WallpaperSchema.nullable().optional(),
      })
      .optional(),
    read: z.object({ with: z.string().uuid(), upTo: z.number() }).optional(),
    /**
     * Chat history shared between the user's own devices, so every device shows the same chats.
     * The history is encrypted and uploaded like an attachment; only its key travels here, inside Signal.
     * forDevice limits it to the device that asked; without it every other own device merges it.
     */
    history: AttachmentSchema.pick({ mediaId: true, key: true, header: true, sha256: true, size: true, chunkSize: true, chunkCount: true })
      .extend({ forDevice: z.string().uuid().optional() })
      .optional(),
    /** Asks the user's other devices to send their chat history back (answered with `history`). */
    historyRequest: z.boolean().optional(),
    /** Device-independent preferences (theme, notification and media settings). */
    prefs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    /**
     * App lock shared with the user's own devices: the PBKDF2 salt and hash of the PIN (never the PIN itself),
     * end-to-end encrypted like all sync. null turns the lock off. Biometric unlock stays per device.
     */
    appLock: z
      .object({ salt: z.string().max(64), hash: z.string().max(128), timeoutSec: z.number().int().min(0).max(86_400) })
      .nullable()
      .optional(),
  }),
]);
export type Content = z.infer<typeof ContentSchema>;
