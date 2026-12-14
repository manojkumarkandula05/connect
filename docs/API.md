# API (v1)

Base path: `/api/v1`. JSON in and out. Authenticated routes need `Authorization: Bearer <accessToken>`.
Request schemas live in `packages/protocol/src/api.ts` (zod). Errors have the form `{ "error": "<code>", "message": "<human text>", ... }`.

## Auth

| Method & path | Body | Result |
|---|---|---|
| `POST /auth/email/code` | `{ email, purpose: 'signup' \| 'login' \| 'reset', password? }` (password required for `signup`, min 8) | `202 { expiresInSec, delivery }`. Same answer whether or not the account exists. Errors: `validation_failed`, `rate_limited` (with `retryAfterSec`), `mail_failed` |
| `POST /auth/email/verify` | `{ email, purpose, code, newPassword?, device: { name, platform, keys: DeviceKeys } }` (`newPassword` required for `reset`) | `AuthResult` = `{ accessToken, refreshToken, accessExpiresAt, user, deviceId, isNewUser }`. Errors: `invalid_code`, `too_many_attempts`, `email_taken`, `too_many_devices` |
| `POST /auth/login` | `{ email, password, device }` | `AuthResult`. `401 invalid_credentials` (same for unknown email and wrong password), `429 rate_limited` |
| `POST /auth/password` | `{ currentPassword, newPassword }` (signed in) | `204`. `401 invalid_credentials` |
| `POST /auth/refresh` | `{ refreshToken }` | New token pair. `401 invalid_refresh` on expiry, revocation or reuse |
| `POST /auth/logout` | — | `204`. Revokes this device |

`DeviceKeys` = `{ identityKey, registrationId, signedPreKey: { keyId, publicKey, signature }, preKeys: [{ keyId, publicKey }] }` (base64; public keys only).

## Users

| Method & path | Notes |
|---|---|
| `GET /users/me` | Profile, email, optional phone and privacy settings |
| `PATCH /users/me` | `{ displayName?, about?, phone?: string \| null, privacy?: Partial<PrivacySettings> }`. `phone` is self-declared (not verified), one account per number: `409 phone_taken`, `400 invalid_phone` |
| `DELETE /users/me` | Deletes the account and everything linked to it; all devices are disconnected |
| `GET /users/by-email/:email` | Exact lookup (rate limited 120/h, shared with phone lookup). `404 not_on_connect` if absent or the user hides themselves |
| `GET /users/by-phone/:phone` | Lookup by a number the user added. Same limits; never returns the email |
| `GET /users/:id` | Public profile |
| `GET /users/me/blocks` · `PUT /users/me/blocks/:id` · `DELETE /users/me/blocks/:id` | Block list |

## Devices

| `GET /devices` | Active devices (`current: true` marks the caller) |
|---|---|
| `DELETE /devices/:id` | Remote sign-out. Tokens, keys and queued messages are destroyed immediately |

## Keys

| `GET /keys/:userId[?deviceIds=a,b]` | One prekey bundle per active device (excluding the caller's own); consumes one one-time prekey each |
|---|---|
| `GET /keys/me/count` | `{ remaining }` one-time prekeys |
| `POST /keys/me/prekeys` | `{ preKeys }` replenish (max 500 stored) |
| `PUT /keys/me/signed` | `{ signedPreKey }` rotation |

## Media (encrypted attachments)

All routes require auth. Bodies are ciphertext only.

| Method & path | Notes |
|---|---|
| `GET /media/limits` | `{ maxBytes, chunkSize }` |
| `POST /media` | `{ size, chunkCount }` (ciphertext totals) → `{ id, chunkCount, received: [], completed: false }`. `413 file_too_large` |
| `PUT /media/:id/chunks/:index` | `application/octet-stream`, optional `X-Chunk-Sha256`. Idempotent; `409` if a different chunk is already stored, `422 integrity_failed` on hash mismatch, `403` if not the owner |
| `GET /media/:id` | Upload status (`received` indices) for resuming |
| `POST /media/:id/complete` | `409 incomplete_upload` with `received` when parts are missing; `422 size_mismatch` |
| `GET /media/:id/chunks/:index` | Ciphertext chunk with `X-Chunk-Sha256`; `404` until complete or after expiry |

## Groups (internet only)

| Method & path | Notes |
|---|---|
| `GET /groups` | Groups I belong to: `[{ id, name, createdAt, members: [{ userId, displayName, role }] }]` |
| `POST /groups` | `{ name, memberIds }` → group (creator is admin). Members who blocked the creator are skipped |
| `GET /groups/:id` | Members only (otherwise `404`) |
| `PATCH /groups/:id` | `{ name }`, admins only |
| `POST /groups/:id/members` | `{ userIds }`, admins only; `422 group_full` past 256 |
| `POST /groups/:id/admins/:userId` | Promote, admins only |
| `DELETE /groups/:id/members/:userId` | Remove (admins), or leave (your own id). The last admin leaving promotes the longest-standing member |

Membership changes are pushed as the socket event `group:event` `{ kind: 'created'|'updated'|'removed', group, at }`.

## Calls

| Method & path | Notes |
|---|---|
| `GET /calls/ice` | `{ iceServers: [...], sfu: { url } \| null }`. TURN credentials are coturn REST credentials valid for 12 hours |
| `POST /calls/group/:groupId/:callId/token` | LiveKit token (10 minutes) for current group members. `503 sfu_not_configured` without LiveKit |

Call signalling (`offer` / `answer` / `hangup` / `reject` / `busy`) and group-call invitations are **encrypted content** (`t: 'call'` / `'groupcall'`), not API calls.

## Push

| Method & path | Notes |
|---|---|
| `GET /push/config` | `{ publicKey }` (VAPID), or `null` when push is not configured |
| `PUT /push/subscription` | `{ endpoint, keys: { p256dh, auth } }`. The endpoint must be a known browser push service |
| `DELETE /push/subscription` | |

## Connectivity

| `GET /connectivity` | `{ internet: LayerStatus }`. Public reachability check |
|---|---|

## Health

`GET /health` (no prefix) → `{ status: "ok" }`. Checks the database.

## WebSocket (Socket.IO)

Connect with `auth: { token: accessToken }` (pass a function so reconnects use the latest token). Unauthorized connections are refused with `connect_error: "unauthorized"`; refresh the token and retry. Client→server events reply through an ack callback.

| Client → server | Payload | Ack |
|---|---|---|
| `message:send` | `{ messageId, recipientUserId \| groupId, envelopes: [{ deviceId, type: 1\|3, body }], priority, deliverAt?, ttlSec? }`. `deliverAt` holds the message until then (up to 1 year); `ttlSec` drops it if it is undelivered | `{ ok: true, serverTimestamp, duplicate? }` or `{ ok: false, error: 'mismatched_devices', missingDevices, extraDevices, missingByUser }` / `{ ok: false, error: 'not_a_member' \| 'invalid_schedule' \| ..., message }` |
| `message:cancel` | `{ messageId }`: withdraws a scheduled message that has not been released yet | `{ ok, cancelled }` |
| `envelope:ack` | `{ ids: [...] }` | `{ ok, deleted }` |
| `receipt` | `{ toUserId, messageIds, status: 'delivered'\|'read' }` | `{ ok }` |
| `typing` | `{ toUserId, typing, groupId? }` | — |
| `presence:subscribe` | `{ userIds }` | `{ ok, presence: { [id]: { online, lastSeen } } }` |

| Server → client | Payload |
|---|---|
| `envelope` | `{ id, messageId, senderUserId, senderDeviceId, type, body, priority, serverTimestamp }`. Must be acked |
| `receipt` | `{ messageIds, fromUserId, status, at }` |
| `typing` | `{ fromUserId, typing }` |
| `presence` | `{ userId, online, lastSeen }` |
| `device:event` | `{ kind: 'linked'\|'revoked', device, at }` |
| `session:revoked` | `{ reason }`. The socket is then closed |
