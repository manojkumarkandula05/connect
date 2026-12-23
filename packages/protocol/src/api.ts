import { z } from 'zod';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

/** Normalises any user-entered number to E.164, or returns null when invalid. */
export function toE164(input: string, defaultCountry?: string): string | null {
  const parsed = parsePhoneNumberFromString(input, defaultCountry as never);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

const b64 = z
  .string()
  .min(1)
  .max(256 * 1024)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be base64');

export const PLATFORMS = ['web', 'windows', 'macos', 'android', 'ios'] as const;
export type Platform = (typeof PLATFORMS)[number];

// ---------- keys (Signal protocol public material only) ----------

export const SignedPreKeySchema = z.object({
  keyId: z.number().int().nonnegative(),
  publicKey: b64,
  signature: b64,
});

export const PreKeySchema = z.object({
  keyId: z.number().int().nonnegative(),
  publicKey: b64,
});

export const DeviceKeysSchema = z.object({
  identityKey: b64,
  registrationId: z.number().int().min(1).max(16380),
  signedPreKey: SignedPreKeySchema,
  preKeys: z.array(PreKeySchema).max(200),
});
export type DeviceKeys = z.infer<typeof DeviceKeysSchema>;

export const PreKeyBundleSchema = z.object({
  userId: z.string(),
  deviceId: z.string(),
  registrationId: z.number(),
  identityKey: z.string(),
  signedPreKey: SignedPreKeySchema,
  preKey: PreKeySchema.nullable(),
});
export type PreKeyBundle = z.infer<typeof PreKeyBundleSchema>;

// ---------- auth ----------

export const EMAIL_CODE_PURPOSES = ['signup', 'login', 'reset'] as const;
export type EmailCodePurpose = (typeof EMAIL_CODE_PURPOSES)[number];

/** Normalised email address (trimmed, lower-cased). */
export const EmailSchema = z.string().trim().toLowerCase().max(254).email();
/** New passwords: 8–128 characters. Strength beyond that is guided in the UI, not enforced by rules. */
export const PasswordSchema = z.string().min(8, 'Use at least 8 characters.').max(128);

const DeviceRegistrationSchema = z.object({
  name: z.string().min(1).max(64),
  platform: z.enum(PLATFORMS),
  keys: DeviceKeysSchema,
});

/** Emails a 6-digit code: to confirm a new account (with its password), to sign in, or to reset the password. */
export const EmailCodeRequestSchema = z
  .object({
    email: EmailSchema,
    purpose: z.enum(EMAIL_CODE_PURPOSES),
    password: PasswordSchema.optional(),
  })
  .refine((b) => b.purpose !== 'signup' || !!b.password, { message: 'A password is required to create an account.', path: ['password'] });
export type EmailCodeRequest = z.infer<typeof EmailCodeRequestSchema>;

export interface EmailCodeResponse {
  expiresInSec: number;
  /** "development": no mail provider is configured, so nothing was emailed. */
  delivery: 'email' | 'development';
  /** Development servers only: the code, so it can be shown on screen. */
  devCode?: string;
}

/** Confirms an emailed code and links this device (signup creates the account; reset sets a new password). */
export const EmailCodeVerifySchema = z
  .object({
    email: EmailSchema,
    purpose: z.enum(EMAIL_CODE_PURPOSES),
    code: z.string().regex(/^\d{6}$/),
    newPassword: PasswordSchema.optional(),
    device: DeviceRegistrationSchema,
  })
  .refine((b) => b.purpose !== 'reset' || !!b.newPassword, { message: 'Choose a new password.', path: ['newPassword'] });
export type EmailCodeVerifyRequest = z.infer<typeof EmailCodeVerifySchema>;

export const PasswordLoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(128),
  device: DeviceRegistrationSchema,
});
export type PasswordLoginRequest = z.infer<typeof PasswordLoginSchema>;

export const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: PasswordSchema,
});

export type DeviceRegistration = z.infer<typeof DeviceRegistrationSchema>;

export const RefreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
}

export interface AuthResult extends AuthTokens {
  user: PublicUser;
  deviceId: string;
  isNewUser: boolean;
}

// ---------- users / devices ----------

export const VISIBILITY = ['everyone', 'contacts', 'nobody'] as const;

export const PrivacySettingsSchema = z.object({
  lastSeen: z.enum(VISIBILITY),
  online: z.enum(VISIBILITY),
  profilePhoto: z.enum(VISIBILITY),
  readReceipts: z.boolean(),
  typingIndicators: z.boolean(),
  whoCanContact: z.enum(VISIBILITY),
  /** Who can see which game you are playing ("playing Stackfall…"). Unset behaves like "everyone". */
  activity: z.enum(VISIBILITY).optional(),
});
export type PrivacySettings = z.infer<typeof PrivacySettingsSchema>;

export const UpdateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
  about: z.string().max(140).optional(),
  /** Optional, self-declared (not verified) number so people can find you by it; null removes it. */
  phone: z.string().max(32).nullable().optional(),
  privacy: PrivacySettingsSchema.partial().optional(),
});

export interface PublicUser {
  id: string;
  /** Returned only to the account itself, or to someone who looked it up by this address. */
  email?: string;
  /** Self-declared, not verified. */
  phone?: string;
  displayName: string | null;
  about: string | null;
  /** When the profile photo last changed (ms), or null when there is none or it is hidden from you. */
  avatarAt?: number | null;
}

export interface DeviceInfo {
  id: string;
  name: string;
  platform: Platform;
  createdAt: string;
  lastSeenAt: string | null;
  current: boolean;
}

// ---------- messaging ----------

/** Signal ciphertext types: 3 = PreKeyWhisperMessage, 1 = WhisperMessage. */
export const EnvelopeSchema = z.object({
  deviceId: z.string().uuid(),
  type: z.union([z.literal(1), z.literal(3)]),
  body: b64,
});

export const SendMessageSchema = z.object({
  /** Client-generated UUID; used for de-duplication and receipts. */
  messageId: z.string().uuid(),
  /** Exactly one of recipientUserId (1:1) or groupId (internet-only group). */
  recipientUserId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  /** One envelope per device of the recipient AND per other device of the sender. */
  envelopes: z.array(EnvelopeSchema).min(1).max(64),
  /** Hint only (for push): 'silent' never notifies (receipts, edits, game moves, call setup); content type is inside the ciphertext. */
  priority: z.enum(['normal', 'emergency', 'silent']).default('normal'),
  /** Scheduled delivery (ms epoch, up to 1 year ahead). Copies to the sender's own devices are delivered at once. */
  deliverAt: z.number().int().positive().optional(),
  /** Short-lived traffic (e.g. call signalling) is dropped if undelivered after this many seconds. */
  ttlSec: z.number().int().min(5).max(86_400).optional(),
}).refine((m) => !!m.recipientUserId !== !!m.groupId, { message: 'Provide exactly one of recipientUserId or groupId' });
export type SendMessageRequest = z.input<typeof SendMessageSchema>;

export interface IncomingEnvelope {
  id: string;
  messageId: string;
  senderUserId: string;
  senderDeviceId: string;
  type: 1 | 3;
  body: string;
  priority: 'normal' | 'emergency' | 'silent';
  serverTimestamp: number;
}

export type SendResult =
  | { ok: true; serverTimestamp: number; duplicate?: boolean }
  | {
      ok: false;
      error: 'mismatched_devices';
      missingDevices: string[];
      extraDevices: string[];
      /** Missing devices grouped by owner, so clients can fetch the right key bundles. */
      missingByUser: Record<string, string[]>;
    }
  | { ok: false; error: string; message?: string };

export const ReceiptSchema = z.object({
  messageIds: z.array(z.string().uuid()).min(1).max(500),
  toUserId: z.string().uuid(),
  status: z.enum(['delivered', 'read']),
});

export const TypingSchema = z.object({
  toUserId: z.string().uuid(),
  /** When set, toUserId is ignored and the indicator goes to every group member. */
  groupId: z.string().uuid().optional(),
  typing: z.boolean(),
});

export const SOCKET_EVENTS = {
  send: 'message:send',
  envelope: 'envelope',
  ack: 'envelope:ack',
  receipt: 'receipt',
  typing: 'typing',
  presence: 'presence',
  presenceSubscribe: 'presence:subscribe',
  deviceEvent: 'device:event',
  revoked: 'session:revoked',
  cancel: 'message:cancel',
  groupEvent: 'group:event',
  activity: 'activity',
  /** "I have read these": clears their notifications on the user's other devices (sent both ways). */
  seen: 'message:seen',
  /** "Anything still waiting for me?" Asked every few seconds: finds a dead connection and anything lost on the way. */
  pull: 'envelope:pull',
} as const;

export const SeenSchema = z.object({ messageIds: z.array(z.string().uuid()).min(1).max(500) });

/** What the user is doing right now, shown to people who can see them online: a game id, or null when they stop. */
export const ActivitySchema = z.object({ game: z.string().regex(/^[a-z0-9-]{1,32}$/).nullable() });

// ---------- groups ----------

export const MAX_GROUP_MEMBERS = 256;

export const CreateGroupSchema = z.object({
  name: z.string().trim().min(1).max(64),
  memberIds: z.array(z.string().uuid()).max(MAX_GROUP_MEMBERS - 1),
});
export const UpdateGroupSchema = z.object({ name: z.string().trim().min(1).max(64) });
export const AddMembersSchema = z.object({ userIds: z.array(z.string().uuid()).min(1).max(MAX_GROUP_MEMBERS) });

export interface GroupMember {
  userId: string;
  displayName: string | null;
  role: 'admin' | 'member';
}

export interface GroupInfo {
  id: string;
  name: string;
  createdAt: string;
  members: GroupMember[];
}

export interface GroupEvent {
  kind: 'created' | 'updated' | 'removed';
  group: GroupInfo | { id: string };
  at: number;
}

// ---------- calls ----------

export interface IceConfig {
  iceServers: { urls: string[]; username?: string; credential?: string }[];
  /** Group calls need an SFU; null when no LiveKit server is configured. */
  sfu: { url: string } | null;
}

export interface DeviceEvent {
  kind: 'linked' | 'revoked';
  device: Pick<DeviceInfo, 'id' | 'name' | 'platform'>;
  at: number;
}

// ---------- media ----------

/** Plaintext bytes per encrypted chunk. Each stored chunk is this + 17 bytes of AEAD overhead. */
export const MEDIA_CHUNK_SIZE = 512 * 1024;
export const MEDIA_CHUNK_OVERHEAD = 17;

export const CreateMediaSchema = z.object({
  /** Total ciphertext bytes across all chunks. */
  size: z.number().int().positive(),
  chunkCount: z.number().int().positive().max(100_000),
});

export interface MediaUpload {
  id: string;
  chunkCount: number;
  /** Indices already stored (for resuming). */
  received: number[];
  completed: boolean;
}

export interface MediaLimits {
  maxBytes: number;
  chunkSize: number;
}
