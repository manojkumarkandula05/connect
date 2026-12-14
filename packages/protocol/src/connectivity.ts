/**
 * Connectivity layers and the capability matrix that every client and the
 * server enforce. This is the single source of truth for "what may travel
 * over which network".
 */

export const TRANSPORTS = ['internet', 'local'] as const;
export type Transport = (typeof TRANSPORTS)[number];

export const PAYLOAD_KINDS = [
  'text',
  'small_file',
  'file',
  'voice_note',
  'audio_call',
  'video_call',
  'group_call',
  'sos',
  'location',
  'receipt',
  'typing',
  'sync',
] as const;
export type PayloadKind = (typeof PAYLOAD_KINDS)[number];

/** Upper bound for a "small file" on constrained transports (bytes, after compression). */
export const SMALL_FILE_LIMITS: Record<Exclude<Transport, 'internet'>, number> = {
  local: 512 * 1024,
};

interface TransportRules {
  kinds: ReadonlySet<PayloadKind>;
  groupsAllowed: boolean;
}

export const CAPABILITIES: Record<Transport, TransportRules> = {
  internet: {
    kinds: new Set(PAYLOAD_KINDS),
    groupsAllowed: true,
  },
  local: {
    kinds: new Set<PayloadKind>(['text', 'small_file', 'sos', 'location', 'receipt', 'typing', 'sync']),
    groupsAllowed: true,
  },
};

export type CapabilityDecision = { allowed: true } | { allowed: false; reason: string };

export function checkCapability(
  transport: Transport,
  kind: PayloadKind,
  opts: { isGroup?: boolean; sizeBytes?: number } = {},
): CapabilityDecision {
  const rules = CAPABILITIES[transport];
  if (!rules.kinds.has(kind)) {
    return { allowed: false, reason: `${kind.replace('_', ' ')} is not available over ${transport}` };
  }
  if (opts.isGroup && !rules.groupsAllowed) {
    return { allowed: false, reason: `Group conversations are not available over ${transport}` };
  }
  if (kind === 'small_file' && transport !== 'internet') {
    const limit = SMALL_FILE_LIMITS[transport];
    if ((opts.sizeBytes ?? Infinity) > limit) {
      return { allowed: false, reason: `Files over ${Math.floor(limit / 1024)} KB cannot be sent over ${transport}` };
    }
  }
  return { allowed: true };
}

/** Emergency traffic is always dequeued first on every transport. */
export const PRIORITY: Record<PayloadKind, number> = {
  sos: 0,
  location: 1,
  receipt: 2,
  text: 3,
  small_file: 4,
  sync: 5,
  typing: 6,
  file: 7,
  voice_note: 7,
  audio_call: 7,
  video_call: 7,
  group_call: 7,
};

export type LayerStatus =
  | { state: 'active' }
  | { state: 'available' }
  | { state: 'unavailable'; reason: string }
  | { state: 'not_configured'; reason: string };

/** Clients upload more one-time prekeys when the server holds fewer than this. */
export const PREKEY_LOW_WATERMARK_DEFAULT = 20;
