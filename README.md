# CONNECT

Private, end-to-end encrypted messaging over the internet, designed to add nearby offline (peer-to-peer) delivery in the native apps.

> **Status: v0.6.** v0.6 replaces phone OTP with **email sign-in**: email + password, an emailed 6-digit code to confirm the address, "Email me a sign-in code" and "Forgot password?", change password in Settings, find people by email or by an optional phone number. v0.5 added a clean white-and-green design, +91 as the default country, per-chat wallpapers that sync across your devices, redesigned Settings pickers, chat actions (mute, mark unread, delete), a `pnpm check:server` setup check, and fixes for a dev-database crash and for settings not syncing to newly linked devices. The internet layer is complete and covered by automated tests and multi-user browser runs: email sign-in on several devices, Signal-protocol E2E messaging, groups, encrypted files and voice notes, 1:1 calls, scheduled messages, encrypted backups, app lock, privacy controls, SOS and an installable PWA. A Windows MSI and an Android debug APK have been built as local test builds. **To make it fully work for real users, follow [docs/GO-LIVE.md](docs/GO-LIVE.md)**: a free SMTP mailbox (Gmail or Brevo) for sign-in emails, PostgreSQL, a server with HTTPS, then rebuild the apps. Offline mesh needs native radios and is not built. Nothing is simulated: features that need hardware, providers or credentials say so in the UI.

## Repository layout

| Path | What it is |
|---|---|
| `packages/protocol` | Shared API/socket schemas (zod), encrypted content types, **connectivity capability matrix** (what may travel over internet / local network) |
| `packages/signal` | Signal Protocol wrapper (X3DH + Double Ratchet via `@privacyresearch/libsignal-protocol-typescript`): device keys, sessions, encrypt/decrypt, safety numbers |
| `packages/client` | Platform-neutral client SDK: auth + token refresh, multi-device fan-out, outbox with retry/priority, receipts, presence. Used by the web app and the integration tests |
| `apps/server` | NestJS API + Socket.IO gateway. PostgreSQL (PGlite in dev/test), optional Redis. Stores only ciphertext |
| `apps/web` | React + TypeScript + Tailwind web client (installable PWA) |
| `apps/desktop` | Tauri 2 project for Windows/macOS installers (needs Rust to build) |
| `apps/mobile` | Capacitor 8 Android Studio + Xcode projects (needs Android SDK / macOS to build) |
| `infra/` | Dockerfiles, nginx (CSP, WebSocket proxy), backup script |
| `docs/` | Architecture, security, API, deployment, backup, roadmap |

## Quick start (development)

Requirements: Node 22+, pnpm 10.

```powershell
pnpm install
Copy-Item apps/server/.env.example apps/server/.env   # then fill JWT_SECRET and OTP_PEPPER
pnpm dev:server    # API on http://localhost:4000 (embedded Postgres in apps/server/.data)
pnpm dev:web       # web on http://localhost:5173
```

With `MAIL_PROVIDER=console` sign-in codes are printed in the API log and shown on the sign-in screen instead of being emailed (development only; the server refuses to start with it in production). To try two users on one machine, open `http://localhost:5173` and `http://[::1]:5173`, which are separate origins with separate local storage.

## Tests

```powershell
pnpm test        # protocol rules, Signal crypto, and full server integration tests
pnpm typecheck
pnpm build
```

Coverage now also includes group fan-out and membership, scheduled/cancelled/expiring messages, TURN/LiveKit credentials, Web Push (content-free and SSRF-safe), socket reconnection after token expiry, encrypted media against a malicious server, and encrypted backups.

The server tests boot the real API on an in-memory Postgres and drive it with real encrypting clients. They cover sign-up, password and code sign-in, password reset and change, no account enumeration, hashed code and password storage, lockout and cooldown; refresh-token rotation and reuse detection; multi-device login; remote revocation; E2E delivery, with an assertion that the server never stores plaintext; offline queueing with emergency-first ordering; multi-device fan-out and self-sync; device-list changes; de-duplication; silent blocking; presence and typing; and prekey consumption.

## Native builds

Test builds talk to a CONNECT server over plain http on this computer or your Wi-Fi network. They are for testing only: never distribute them.

**Windows (MSI)**, needs Rust and the Visual Studio C++ Build Tools:

```powershell
$env:VITE_API_URL = "http://localhost:4000"; pnpm -C apps/desktop tauri build --bundles msi
```

**Android (debug APK)**, needs JDK 21 and the Android SDK. Use your PC's Wi-Fi address so the phone can reach the server, and allow Node.js through Windows Firewall on private networks:

```powershell
$env:VITE_API_URL = "http://192.168.1.8:4000"; $env:JAVA_HOME = "C:\Program Files\Microsoft\jdk-21.0.13.103-hotspot"; $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"; pnpm -C apps/mobile apk:debug
```

Production builds need `VITE_API_URL=https://…`. macOS and iOS builds need a Mac.

**Real sign-in emails.** With `MAIL_PROVIDER=console` (development), no email is sent and the sign-in screen shows the code instead; this never happens in production. To email real people, set `MAIL_PROVIDER=smtp` and the `SMTP_*` / `MAIL_FROM` values in `apps/server/.env`. A Gmail App Password or Brevo's free plan works; see [docs/GO-LIVE.md](docs/GO-LIVE.md) step 1.

## Production

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). In short: `docker compose up -d --build` with PostgreSQL, Redis, two API replicas and nginx, behind TLS, with an SMTP mailbox configured.
