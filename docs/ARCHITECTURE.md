# Architecture

## Overview

```
 ┌──────────── clients ────────────┐        ┌───────────────── server ─────────────────┐
 │ web (React)   desktop (Tauri)*  │  TLS   │ nginx ─┬─ REST  /api/v1  (NestJS)          │
 │ mobile (React Native)*          │◀──────▶│        └─ WebSocket /socket.io (gateway)  │
 │   └─ @connect/client SDK        │        │ PostgreSQL: accounts, devices, public keys,│
 │       └─ @connect/signal (E2E)  │        │   ciphertext queue, audit log             │
 │       └─ local store (IDB/SQLite)│       │ Redis: presence, rate limits, socket fanout│
 └─────────────────────────────────┘        └───────────────────────────────────────────┘
        * planned, see ROADMAP.md
```

The server is a **blind relay**. It authenticates devices, publishes public keys, and stores and forwards opaque per-device ciphertext until each device acknowledges it. Everything users think of as message features (text, replies, edits, deletes, reactions, disappearing timers, SOS payloads, cross-device sync) is plaintext **inside** the Signal ciphertext, defined in `packages/protocol/src/content.ts`.

## Identity model

- **Account**: one per email address (lower-cased), with a password (scrypt) and a confirmed address. An optional, unverified phone number lets others find you by number.
- **Device**: every installation is a device with its **own** Signal identity key, signed prekey and one-time prekeys. Keys are never copied between devices. Up to 10 active devices per account.
- **Session**: a short-lived access JWT (15 min, HS256) plus a rotating opaque refresh token (60 days) per device. Refresh tokens are stored as SHA-256 hashes. Re-use of a rotated token revokes the whole token family and disconnects the device.

## Message flow

1. The sender's client knows the device list of the recipient and of its own other devices; it caches the list and learns it from `GET /keys/:userId`.
2. For each target device without a session, it fetches a prekey bundle (one one-time prekey consumed atomically) and runs X3DH.
3. It encrypts the same content once per device (Double Ratchet) and emits `message:send` with all envelopes.
4. The server checks that the envelope set covers **exactly** the recipient's active devices plus the sender's other active devices. If not, it replies `mismatched_devices` with the missing and extra lists, and the client fixes its sessions and retries. This is how newly linked and revoked devices are handled without trusting the client.
5. Envelopes are de-duplicated on `(senderDevice, messageId)`, stored, and pushed live to connected devices.
6. Each device decrypts and then acks; the server deletes the envelope and emits a `delivered` receipt to the sender. `read` receipts are sent by the client and respect the reader's privacy setting.
7. Offline devices receive their queue on reconnect, **emergency first**, then in order. Undelivered envelopes expire after `ENVELOPE_TTL_DAYS`.

Copies to the sender's other devices make every device show the full conversation history from the moment it was linked. Conversation state (archive, hide, pin, read position) syncs through encrypted `sync` content sent to the user's own devices.

## Connectivity layers

`packages/protocol/src/connectivity.ts` is the single source of truth for what may travel over each layer:

| Kind | Internet | Local (BLE/Wi-Fi Direct) |
|---|---|---|
| 1:1 text, SOS, location | ✓ | ✓ |
| Small file | ✓ | ≤ 512 KB |
| Large files | ✓ | ✗ |
| Voice notes, audio/video/group calls | ✓ | ✗ |
| Group conversations | ✓ | ✓ |

Clients enforce the matrix before queueing. Satellite messaging was removed in v0.4: it needs satellite-capable phone hardware plus a commercial provider, neither of which is available.

**Layer selection** (planned in native clients): prefer internet. If it is unavailable, try local peers for recipients known to be nearby. The outbox already provides the queue, priority ordering and retry/back-off that all layers share.

**Local layer design** (native only): transport adapters per platform, each implementing `discover()`, `send(bytes)` and `onReceive`:

- Android: Nearby Connections / Wi-Fi Aware / BLE GATT.
- iOS: MultipeerConnectivity / Core Bluetooth.
- Desktop: BLE via platform APIs, mDNS on local Wi-Fi.

Payloads are the **same Signal envelopes** used online, so relays cannot read them. Store-and-forward relaying uses message IDs, TTL hop counters, expiry and de-duplication. When internet returns, devices upload relayed envelopes to the server, which de-duplicates them by `messageId`.

## Server modules

| Module | Responsibility |
|---|---|
| `auth` | Emailed codes (`EmailCodeService`, `MailProvider`), passwords (scrypt), device linking, tokens, revocation |
| `users` | Profile, privacy settings, lookup by email or phone, blocks, account deletion |
| `keys` | Public key directory: bundles, prekey replenishment, signed prekey rotation |
| `messaging` | Ciphertext relay, offline queue, receipts, typing, presence (`MessagingGateway`, `MessagingService`, `RealtimeBus`) |
| `connectivity` | Public reachability status |
| `common` | Validation pipe, rate limiter, ephemeral store (memory/Redis), audit log |

Planned modules (see ROADMAP): media (encrypted blobs on S3), calls (LiveKit tokens and TURN credentials), push (FCM/APNs), groups.

## Data model

See `apps/server/src/db/migrations/001_init.sql`. Migrations are plain SQL, applied in order at startup within transactions and tracked in `schema_migrations`.

## Scaling

The API is stateless apart from Socket.IO connections. With `REDIS_URL` set, presence, rate limits and Socket.IO room fan-out are shared across instances through `@socket.io/redis-adapter`, so the API scales horizontally behind a load balancer with WebSocket support. Postgres is the only durable store.

## Encrypted media (files, photos, video, voice notes)

```
sender device                                   server                         recipient device
file ─▶ optional photo compression, thumbnail,  
        waveform (all local)                     
     ─▶ secretstream encrypt (fresh key) ──chunks──▶ blob store (fs / S3)  ──chunks──▶ verify, decrypt,
     ─▶ Signal message { mediaId, key, header,                                        check SHA-256
         sha256, mime, name, thumbnail, … } ──── E2E envelope ────────────────────▶ (key only here)
```

- **Encryption:** libsodium `crypto_secretstream_xchacha20poly1305`, a fresh 256-bit key per file. Each 512 KiB plaintext chunk becomes one stored object of 512 KiB + 17 bytes. The final chunk carries the `FINAL` tag, so truncation, reordering, appended data and tampering are all detected. The plaintext SHA-256 is checked again after decryption.
- **Server:** the server sees only the ciphertext size and chunk count. It verifies each chunk's SHA-256 on upload (catching in-transit corruption), keeps chunks for `MEDIA_TTL_DAYS` (default 30), deletes incomplete uploads after 24 hours, and deletes a user's media when they delete their account.
- **Resumability:** uploads retry per chunk, and re-sending an identical chunk is idempotent. Downloaded ciphertext chunks are cached in IndexedDB, so an interrupted download continues from the last chunk even after a restart. An upload interrupted by closing the app restarts from the locally kept file.
- **Access:** chunk downloads require a signed-in account and the unguessable media id. Ciphertext alone is useless without the key, which exists only inside Signal messages.
- **Client-side processing:** large JPEG/WebP photos are resized to 2048 px (optional). Thumbnails (≤ 16 KB) and voice/audio waveforms are produced locally and travel inside the encrypted message. Video is sent as-is, because browsers cannot re-encode it without a large WASM encoder.

## Groups

The server keeps group membership (`groups`, `group_members`) and fans out exactly like 1:1. The client encrypts the content once per device of every member, plus its own other devices, and the server checks that the device set is complete (`mismatched_devices` returns `missingByUser`, so the client can fetch missing key bundles). Membership changes reach clients as `group:event`.

## Scheduled and short-lived messages

`deliverAt` stores the envelopes with a `deliver_at` time. Copies to the sender's own devices are released at once, so the message can be shown and cancelled there; the others are released by a one-second scheduler (`UPDATE … RETURNING`, so it is safe across replicas). `ttlSec` sets a short expiry, used for call signalling.

## Calls

```
1:1    caller ── Signal{offer SDP + ICE} ──▶ callee ── Signal{answer} ──▶ caller ══ DTLS-SRTP (P2P or via TURN) ══
group  caller ── Signal{groupcall start, 256-bit key} ──▶ members;  all ══ E2EE frames ══▶ LiveKit SFU ══▶ all
```

## Push, PWA and backups

- The service worker (`apps/web/src/sw.ts`) precaches the app shell and shows content-free notifications for Web Push wake-ups. The server pushes only to offline devices (`PushService.wake`).
- Encrypted backups (`packages/client/src/backup.ts`) are local files: history, settings and, optionally, media.

## Native shells

`apps/desktop` (Tauri 2) and `apps/mobile` (Capacitor 8) package the same web build. They are the path to Windows, macOS, Android and iOS installers; native capabilities (P2P radios, secure storage, FCM/APNs) are added as plugins.
