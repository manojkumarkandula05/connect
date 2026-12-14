# Status (v0.5)

Legend: ✅ built and verified (automated tests and/or a manual run in a browser) · 🟡 built but partial, or not verified here (see the note) · ⬜ not built · 🔒 blocked on external hardware, a provider, credentials or a different build machine

## Spec coverage

| Area | Item | Status | Notes |
|---|---|---|---|
| **Design** | v0.5: clean white layout with a green accent, centred titles, outlined chips, a floating pill tab bar, grey incoming bubbles, bottom sheets with outline icons, choice sheets in Settings, light/dark themes and a synced accent colour | ✅ | Verified in the browser at phone and desktop sizes |
| **Chat wallpapers** | 20 built-in presets (soft colours, gradients, patterns; light and dark variants), your own photo (encrypted before upload), dim slider, default wallpaper in Settings; synced to your other devices through E2E sync messages | ✅ | Verified across two signed-in devices, including a custom photo |
| **Auth** | v0.6: email + password, emailed 6-digit code to confirm sign-up, passwordless code sign-in, forgot/change password, optional phone number for discovery | ✅ | SMTP 🔒 needs your mailbox (free: Gmail App Password or Brevo). Without it (development only) the code is shown in the app, never in production |
| | Sessions, multiple devices, per-device keys | ✅ | Integration-tested |
| | View / end sessions, new-device notifications | ✅ | |
| | Account deletion (incl. media) | ✅ | |
| | Biometric unlock | ✅ web / 🟡 | WebAuthn platform authenticator (Windows Hello, Touch ID, Android screen lock) with UV check; PIN stays the fallback. Not exercisable in the test browser (no authenticator); native Keystore/Keychain biometrics ⬜ |
| | Registration-lock PIN | ⬜ | |
| **Messaging** | Text, replies, edit, delete-for-everyone, reactions, forwarding (picker) | ✅ | Forwarding an attachment re-uses the encrypted file (no re-upload) — verified |
| | Delivery / read receipts, typing, presence | ✅ | Group ticks turn "read" when every member has read |
| | Offline queue, retries, de-dup, emergency-first | ✅ | |
| | Pin messages, pin / archive / hide chats, drafts (synced) | ✅ | |
| | Scheduled messages (server-held, cancellable) | ✅ | Tested (unit + browser: delivered at the scheduled minute) |
| | Contact sharing | ✅ | |
| | Link previews | 🟡 | Links are clickable; previews are **not fetched** on purpose — a server-side fetch would reveal URLs, and browsers can't fetch arbitrary pages client-side |
| | Chat search, categories (Personal / Work / Family), unread & group filters | ✅ | |
| **Groups** | Internet-only groups, admins, add/remove/leave, rename, typing | ✅ | Per-device Signal fan-out (no Sender Keys yet — fine to 256 members). Server knows membership and group name |
| **Media** | Images, video, PDF/Office/ZIP/audio/any file; E2E encrypted, chunked, integrity-checked | ✅ | Malicious-server tests |
| | Resumable transfers | ✅ / 🟡 | Downloads resume across restarts; uploads retry per chunk, restart from the kept file after an app restart |
| | Photo compression | ✅ | Video compression ⬜ (needs native encoder) |
| | S3-compatible storage | 🟡 | Adapter + MinIO in compose; **not run against a real bucket here** |
| | Voice notes: record, waveform, speed, seek | ✅ / 🟡 | Live mic recording not exercisable in the test browser — check manually |
| **Calls** | 1:1 voice & video (WebRTC, E2E via Signal-carried DTLS fingerprints) | ✅ | Verified browser-to-browser (ring, accept, two-way video, hang-up, call history). Real camera/mic not available in the test browser — a synthetic test stream was used |
| | Mute, camera off, screen share, missed / declined / busy, multi-device "answered elsewhere" | ✅ / 🟡 | Screen share uses `getDisplayMedia`; not exercisable in the test browser |
| | TURN credentials (coturn REST) | ✅ | Tested; coturn itself is in compose (`--profile calls`), not run here |
| | Group calls (LiveKit SFU, E2EE frame encryption with key sent over Signal) | 🟡🔒 | Client + token endpoint built and tested; **needs a LiveKit server** — without one the app says so. Key is not rotated when a member is removed mid-call |
| **Security** | Signal protocol, safety numbers | ✅ | Library not independently audited |
| | Signed-prekey rotation (weekly) + prekey replenishment | ✅ | |
| | Encrypted backups (Argon2id + XChaCha20-Poly1305, user-held file) | ✅ | Tested (tamper, truncation, wrong passphrase) + browser round-trip |
| | Platform secure storage (Keystore/Keychain/DPAPI) | ⬜🔒 | Native code; web uses IndexedDB (documented limitation) |
| | Rate limits, code and password guessing, revocation, replay, validation, audit log, SSRF-safe push endpoints | ✅ | |
| **Privacy** | Disappearing messages, hidden chats, app lock, block, visibility controls, secure previews | ✅ | "Contacts" visibility scope behaves as "everyone" server-side 🟡 |
| | No screenshot-blocking claims on web | ✅ | |
| **Emergency** | SOS, emergency contacts, location, battery (consent), priority, acknowledgement | ✅ | |
| **Notifications** | In-app sounds, desktop notifications, Web Push (content-free) | ✅ / 🟡 | Push tested server-side with a fake sender; needs VAPID keys and a production (service-worker) build to use. FCM/APNs for native ⬜🔒 |
| **Smart** | Translation | 🟡 | On-device only (browser Translator API). The test browser exposes the API but has no model installed, so only the error path was verified |
| | Speech-to-text | ⬜ | Browser speech recognition is server-side (breaks E2E); reserved for on-device native |
| **Settings sync** | Theme / notification / media / translation prefs sync across devices | ✅ | Over Signal `sync` messages |
| **Connectivity** | Layer 1 internet | ✅ | |
| | Layer 2 local P2P (BLE, Wi-Fi Direct, mesh) | ⬜🔒 | Native-only; browsers can't (UI says so) |
| | Satellite | ➖ | Removed in v0.4: needs satellite-capable phones and a commercial provider |
| | Automatic layer switching | ⬜ | Needs layer 2 |
| **Apps** | Web app, installable PWA with offline shell | ✅ | |
| | Windows (Tauri) | ✅ / 🔒 | MSI built here and launch-tested (local test build pointing at `http://localhost:4000`). Unsigned — code signing needs a certificate. NSIS `.exe` installer blocked: Microsoft Defender flags Tauri's `nsis_tauri_utils.dll` |
| | macOS (Tauri) | 🔒 | Needs a Mac with Xcode and an Apple signing identity |
| | Android (Capacitor) | 🟡 | Debug APK built here (LAN test build). Not yet installed on a phone. Cloud backup of keys disabled; cleartext http allowed only in debug builds. Release signing, Keystore and FCM not done |
| | iOS (Capacitor) | 🔒 | Xcode project generated; needs a Mac and an Apple developer account |
| **Deliverables** | Docker, CI, migrations, docs, automated tests | ✅ | |

## Next

1. Code-sign the Windows build; release-sign the Android build; build macOS/iOS on a Mac; add FCM/APNs push.
2. Native modules: Keystore/Keychain storage, Nearby Connections / MultipeerConnectivity for layer 2.
3. Sender Keys for large groups; group-call key rotation on membership change.
4. Independent security review.
