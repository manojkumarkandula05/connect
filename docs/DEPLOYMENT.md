# Deployment

## Requirements

- A Linux host or container platform with Docker. Kubernetes works the same way: two images plus Postgres and Redis.
- PostgreSQL 15+ (managed is fine), Redis 7.
- A domain with TLS, terminated at a load balancer, Caddy or Traefik in front of the `web` container.
- An **SMTP mailbox** for sign-in emails (Gmail App Password, Brevo, Amazon SES, …). Set `MAIL_PROVIDER=smtp` and `SMTP_*`.

## Steps

```powershell
Copy-Item infra/.env.production.example .env
# Fill POSTGRES_PASSWORD, JWT_SECRET, OTP_PEPPER (distinct 48-byte random values), CORS_ORIGINS, SMTP settings.
docker compose up -d --build
docker compose logs -f api   # migrations apply automatically on start
```

Put TLS in front of port 8080. The nginx container serves the web app with a strict CSP and proxies `/api` and `/socket.io` (WebSocket upgrade included) to the API replicas.

The configuration is validated at startup, and the API **refuses to start** if any of these hold:

- `NODE_ENV=production` with `MAIL_PROVIDER=console`
- `DATABASE_URL` is missing
- `JWT_SECRET` equals `OTP_PEPPER`
- a secret is shorter than 32 characters

## Media storage

`docker compose` runs MinIO as the S3-compatible store (`MEDIA_STORE=s3`). To use AWS S3, Cloudflare R2 or Backblaze B2, set `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, the credentials, and `S3_FORCE_PATH_STYLE` as your provider requires. The bucket should be private, with no public access. With several API replicas you must use `s3`, because `fs` storage is per node.

> The S3 adapter uses the official AWS SDK but has **not** been run against a real bucket in this environment (no Docker/S3 was available). The filesystem adapter is what the automated tests and the manual end-to-end check exercised. Run one upload/download against your bucket before going live.

## Calls

- **1:1 calls** work without extra servers on simple networks. Most real deployments need TURN: run `docker compose --profile calls up -d coturn`, then set `TURN_SECRET`, `TURN_URLS` (e.g. `turn:turn.example.org:3478?transport=udp,turns:turn.example.org:5349?transport=tcp`) and `STUN_URLS`. Open UDP 3478, TCP 5349 and the relay port range on the host.
- **Group calls** need LiveKit: self-host with `--profile calls` (put TLS in front and set `LIVEKIT_KEYS` and `PUBLIC_IP`), or use LiveKit Cloud. Then set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` for the API. Without them the app says that group calls are not configured.
- Neither coturn nor LiveKit was run in this environment. The token and credential logic is covered by tests.

## Push notifications

Generate VAPID keys with `npx web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. Push works only from the production build, which registers the service worker.

## Operations

- **Health:** `GET /health` (checks the DB), wired to the container healthcheck.
- **Scaling:** increase `deploy.replicas` for `api`. Redis carries presence, rate limits and Socket.IO fan-out. The load balancer must support WebSockets; sticky sessions are only needed if you enable long-polling fallback across instances.
- **Migrations:** plain SQL in `apps/server/src/db/migrations`, applied in order at startup, each in its own transaction. Add new files and never edit applied ones.
- **Logs:** stdout (Nest logger). Ship them to your log stack. Logs never contain message content, codes, passwords or tokens.
- **Monitoring:** scrape `/health`, plus container metrics. Alert on spikes in `auth.code_locked`, `auth.login_failed` and `auth.refresh_reuse` in `audit_log`.
- **Secrets rotation:** rotating `JWT_SECRET` signs everyone out at the next refresh. Rotating `OTP_PEPPER` only invalidates codes currently in flight.

## Platform builds

| Target | Status | What is needed |
|---|---|---|
| Web | **Builds** (`pnpm --filter @connect/web build` → `apps/web/dist`) | — |
| Installable web app (PWA) | **Builds**: manifest, icons and service worker (offline shell + push) | Serve over HTTPS |
| Windows (.msi) | **Built** (local test MSI in `release/`) | Rust (MSVC) + WebView2. Run `$env:VITE_API_URL="https://your-server"; pnpm -C apps/desktop tauri build --bundles msi`. Use a code-signing certificate for SmartScreen. The NSIS .exe is blocked on the build PC because Microsoft Defender flags Tauri's NSIS plugin |
| macOS (.dmg / .app) | **Project ready, not built**: same `apps/desktop` | Build **on macOS** with Xcode CLT and Rust; Apple Developer ID for signing and notarization |
| Android (.apk / .aab) | **Built** (debug APK in `release/`) | Set `VITE_API_URL`, run `pnpm -C apps/mobile sync`, then build a signed release in Android Studio. Add FCM for background push |
| iOS | **Project ready, not built**: `apps/mobile/ios` (Capacitor 8, Swift Package Manager) | On macOS: `pnpm -C apps/mobile sync`, open in Xcode, set the team/bundle id, then archive. Add APNs for background push |

The desktop and mobile shells load the bundled web client, which talks to `VITE_API_URL`. Add their origins to the server's `CORS_ORIGINS`: `tauri://localhost`, `http://tauri.localhost`, `capacitor://localhost` and `https://localhost`. Native-only features (Bluetooth/Wi-Fi Direct mesh, Keystore/Keychain storage, FCM/APNs) still need native plugins.

Windows and Android were compiled on the development PC (Rust, JDK 21 and the Android SDK are installed). macOS and iOS need a Mac.

Step-by-step, non-technical checklist: [GO-LIVE.md](GO-LIVE.md). Run `pnpm check:server` to see what's missing.
