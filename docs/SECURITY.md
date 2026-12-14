# Security

## Threat model (summary)

- **Server operator or database thief:** must not be able to read messages. The server holds only ciphertext, public keys and metadata.
- **Network attacker:** prevented by TLS everywhere, and by E2E encryption even if TLS terminates at an untrusted proxy.
- **Stolen device:** mitigated by remote device revocation, the app lock and hidden chats. Web storage is **not** hardware-protected (see limitations).
- **Account takeover via email or password:** guessing limits, emailed-code lockout and new-device notifications to existing devices. Whoever controls your mailbox can reset your password, so protect your email account with 2-step verification. A takeover can never read past messages: they are encrypted to device keys the server doesn't have.

## End-to-end encryption

- **Protocol:** Signal Protocol. X3DH key agreement and the Double Ratchet give forward secrecy and post-compromise security. Implementation: `@privacyresearch/libsignal-protocol-typescript`, wrapped in `packages/signal`. **No custom cryptography is implemented in this repository.**
- **Library assurance:** this TypeScript port is used by several projects, but unlike Signal's official `libsignal` (Rust) it **has not been independently audited**. The plan is to put the official `libsignal` behind the same `SignalClient` interface: the Swift, Java and Node bindings for native and desktop apps, and its WASM build for the web. Treat the current web build as pre-audit.
- **Per-device identities:** each device generates its own identity keys locally. Private keys never leave the device. The server schema has no column for private keys (a test asserts this).
- **Identity verification:** `SignalClient.safetyNumber()` produces the 60-digit safety number (Signal's fingerprint format). An identity-key change triggers a "security code changed" warning in the chat. Strict mode, which blocks sending until re-verified, is available via `SignalStore.strictIdentity`.
- **Tests:** session setup, both directions, out-of-order delivery, replay rejection, tamper rejection, multi-device fan-out and safety-number agreement (`packages/signal/src/client.test.ts`). Server integration tests assert the plaintext never appears in what the server stores.

## Attachments

- Encrypted on the device with libsodium secretstream (XChaCha20-Poly1305) using a fresh random key per file. The key, header and plaintext SHA-256 are sent only inside the Signal message.
- Tests cover a **malicious server**: a modified chunk (even with its stored hash updated), a truncated stream, reordered chunks and a wrong key are all rejected (`apps/server/test/media.test.ts`). A test also checks that a plaintext marker never appears in stored blobs.
- Ciphertext retention is limited (`MEDIA_TTL_DAYS`). Files deleted for everyone, or that disappear, are removed from every device's local storage. Server copies expire on schedule rather than on request, because the server cannot tell which recipients still need them.
- The server learns file **sizes** (rounded up to chunk overhead) and timing. Size padding is a roadmap item.
- Speech-to-text for voice notes is **not** offered on the web: browser speech recognition (Web Speech API) sends audio to the browser vendor's servers, which would break end-to-end encryption. The `transcript` field is reserved for on-device recognition in native apps.

## Authentication and sessions

| Control | Implementation |
|---|---|
| Passwords | scrypt (N=32768, r=8, p=1, 16-byte salt), NFKC-normalised, 8–128 characters. Constant-time compare; a dummy hash runs for unknown emails so timing doesn't reveal accounts |
| Emailed codes | `crypto.randomInt`, 6 digits, 10-minute expiry, separate per purpose (sign-up, sign-in, reset) |
| Code storage | HMAC-SHA256 with a server-side pepper (`OTP_PEPPER`) over purpose, email and code. Never stored or logged in plaintext |
| Code brute force | 5 attempts per code, then the challenge is destroyed (`auth.code_locked` audit). Constant-time comparison |
| Password guessing | 10 failures per 15 min per account, 50 per IP; one generic "Email or password is incorrect" |
| Account enumeration | Code requests always answer the same; sign-up with a taken address emails the owner instead of revealing it |
| Email abuse | Per-address cooldown (30 s), 8 emails/h per address, 30/h per IP |
| Access tokens | 15-minute HS256 JWT (`jose`). The device's revocation status is checked on **every** request and socket connect |
| Refresh tokens | 256-bit random, stored as SHA-256, rotated on every use. Reuse revokes the family and disconnects the device |
| Revocation | Immediate: tokens, prekeys and queued envelopes destroyed, sockets force-disconnected, other devices notified |
| Replay protection | Signal message counters (the ratchet rejects replays), message de-duplication, JWT `jti` and short expiry |
| Input validation | zod schemas on every REST body and every socket event; size limits on all fields; 1 MB body limit |
| Transport | TLS terminated at the edge; HSTS, CSP, `nosniff`, `no-referrer` and frame denial set by nginx; `helmet` on the API |
| Audit log | Security events only (login, register, code and password failures, password changes, refresh reuse, revocation, deletion). Never content, codes or tokens |
| Dependency scanning | `pnpm audit --prod --audit-level high` in CI |

## Privacy behaviours

- **Blocks are not revealed:** a blocked sender still receives keys and a normal "sent" result, but nothing is delivered (tested).
- "Who can contact me = nobody" hides the user from email and phone lookup and drops incoming messages.
- Read receipts, typing indicators, online status and last-seen each respect the user's setting server-side.
- Notifications: previews are **off by default**. Hidden chats never show sender or content.
- Disappearing messages: the timer travels inside the ciphertext. Outgoing messages start counting when read, incoming when displayed, and are deleted from local storage on every device.
- Screenshot prevention is **not** claimed on the web. Native apps will use `FLAG_SECURE` on Android, and on iOS only the protections the platform allows.

## App lock and hidden chats (web)

The PIN is stored as PBKDF2-SHA256 (600,000 iterations, random salt) via WebCrypto, never in plaintext. Failed attempts trigger exponential back-off. The lock engages automatically after the configured inactivity time, and hidden chats require the PIN. On the web this is a UI-level lock: someone with access to the browser profile can read IndexedDB. Native apps will encrypt the local database (SQLCipher) with a key held in Keychain, Keystore or DPAPI, gated by biometrics.

## Groups

- Group messages are Signal-encrypted separately for every member device (no shared group key yet), so removing a member immediately stops them decrypting new messages.
- The server must know group **membership** and the group **name** to route messages. Message content, files and calls stay end-to-end encrypted.
- Only members can send to a group, and only admins can add or remove members. Adding someone who has blocked you, or who accepts contact from nobody, is silently skipped.

## Calls

- **1:1:** WebRTC media is encrypted with DTLS-SRTP. The offer and answer, which contain the DTLS fingerprints, travel inside Signal messages, so a server that tries to swap them cannot read or modify the media (it would need to forge a Signal message). Call setup messages expire after 60 seconds (`ttlSec`).
- **TURN:** credentials are 12-hour HMAC tokens (coturn `use-auth-secret`) bound to the device. A relay only ever sees SRTP ciphertext. The compose file denies relaying to private address ranges.
- **Group calls:** LiveKit's E2EE encrypts frames with a random 256-bit key per call, which is sent to group members inside Signal messages. The SFU forwards frames it cannot decrypt. LiveKit tokens last 10 minutes and are issued only to current group members. Limitation: the key is not rotated if a member is removed during a call.

## Scheduled messages

The client encrypts a scheduled message at the moment it is scheduled. The server holds the ciphertext until the delivery time, so it learns *when* the message will be delivered, never its content. The sender can cancel until release.

## Push notifications

A Web Push payload contains only `{"type":"message"}` or `{"type":"emergency"}`: never the sender, the conversation or any text. The payload is also encrypted to the browser by the Web Push protocol. Subscription endpoints must belong to a known browser push service (Google, Mozilla, Microsoft, Apple), so the server can't be used to make requests to arbitrary hosts (SSRF). Pushes go only to devices whose user is offline, at most once every 30 seconds per device (emergencies always go through).

## Backups

Backups are created only on the device and saved as a file the user keeps; nothing is uploaded. The key comes from a passphrase via Argon2id (libsodium `crypto_pwhash`, "moderate" limits; at least 10 characters), and the content is encrypted with XChaCha20-Poly1305 secretstream. Truncation, tampering, appended data and a wrong passphrase are all detected (tests in `packages/client/src/backup.test.ts`). Signal identity keys are **not** in backups: a restored device registers new keys, and contacts see a security-code change.

## Biometric unlock (web)

WebAuthn with a platform authenticator and `userVerification: required`. The app checks the UV flag in the authenticator data. Like the PIN, this locks the app's screens; it does not encrypt IndexedDB at rest (see limitation 1).

## On-device features

Translation uses the browser's on-device Translator API when one is present. CONNECT never calls an online translation service. Speech-to-text is not offered on the web, because browser speech recognition sends audio to the vendor's servers. Link previews are not generated, because fetching them would expose the URL to the server or to a third party.

## Known limitations (be explicit with users)

1. Web key storage is IndexedDB, not hardware-backed.
2. The Signal library is not audited (see above).
3. Contact discovery by email or phone number is rate-limited but not private: the server learns who looked up whom. Private contact discovery (as Signal does with SGX) is out of scope for now.
4. Metadata (who talks to whom, when, message sizes) is visible to the server. Sealed sender is a roadmap item.
5. "Contacts" visibility currently behaves like "everyone" server-side.
6. Read and typing receipts are relayed as plaintext metadata (not content) for simplicity; moving them inside the ciphertext is on the roadmap.
7. Group membership and names, scheduled-delivery times and call timing are visible to the server.
8. The desktop and mobile shells (Tauri / Capacitor) run the same web client, so they share the web's storage limitation until native secure-storage modules are added.

## Reporting

Report vulnerabilities privately to the maintainers. Do not open public issues for security problems.
