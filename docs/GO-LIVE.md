# Making CONNECT fully work: your checklist

Everything in the app is built. What is left are **accounts, keys and a server** that only you can create, because they cost money or need your identity. This page lists them in order. Do them top to bottom.

Run this at any time to see what is still missing (it never sends an email or prints a secret):

```powershell
pnpm check:server
```

---

## Where you are today

| | Today (this PC) | Needed for real users |
|---|---|---|
| Sign-in emails | Codes shown on the sign-in screen and in the server log; **no email is sent** | An SMTP mailbox, free (step 1) |
| Database | Embedded test database in `apps/server/.data` | Real PostgreSQL (step 2) |
| Server | Your PC; phones on your Wi-Fi only | A server on the internet with HTTPS (step 3) |
| Apps | Test builds that talk to `localhost` / `192.168.1.8` | Rebuilt against your HTTPS address (step 4) |
| Calls | Work on the same network | TURN relay for mobile data (step 5) |

---

## Step 1: Real sign-in emails (free)

People sign up with **email + password**. CONNECT emails a 6-digit code to confirm the address, and the same kind of code is used for "Email me a sign-in code" and "Forgot password?". The server only needs an SMTP mailbox to send from. Pick one:

| Option | Cost | Limit | Best for |
|---|---|---|---|
| **A. Gmail + App Password** | Free | About 500 emails/day | Testing and small groups. Mail comes from your Gmail address. |
| **B. Brevo** (brevo.com) | Free plan | 300 emails/day | Launch. Can send from your own domain, better inbox placement. |
| Amazon SES, Resend, Mailgun, Zoho… | Free tiers / cheap | Varies | Larger scale. Any SMTP service works with the same settings. |

### Option A: Gmail (5 minutes)

1. Use a Gmail account you are happy to send from (a new one like `connect.yourname@gmail.com` is fine).
2. Turn on **2-Step Verification**: Google Account → *Security*.
3. Create an **App Password**: Google Account → *Security* → *2-Step Verification* → *App passwords* (or search "App passwords" in the account settings). Name it `CONNECT`. Google shows a 16-letter password once. Copy it.
4. Edit `apps/server/.env` and replace the `MAIL_PROVIDER=console` line with:

   ```ini
   MAIL_PROVIDER=smtp
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=your.address@gmail.com
   SMTP_PASS=the16letterapppassword
   MAIL_FROM=CONNECT <your.address@gmail.com>
   ```

### Option B: Brevo (free, better for launch)

1. Sign up at **brevo.com** (free plan).
2. Go to *Senders, domains & dedicated IPs* → add and verify the address (or, better, your domain) you'll send from.
3. Go to *SMTP & API* → *SMTP*. Note the **login** and click *Generate a new SMTP key*.
4. In `apps/server/.env`:

   ```ini
   MAIL_PROVIDER=smtp
   SMTP_HOST=smtp-relay.brevo.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=<the SMTP login Brevo shows>
   SMTP_PASS=<the SMTP key>
   MAIL_FROM=CONNECT <no-reply@your-verified-domain>
   ```

### Hosting on Render's free plan? Use Brevo's HTTPS API

Render's free plan blocks the SMTP ports (25, 465, 587), so Gmail SMTP times out there. Use Brevo's API instead, which sends over HTTPS (free, 300 emails/day, no card):

```ini
MAIL_PROVIDER=brevo
BREVO_API_KEY=<Brevo → Settings → SMTP & API → API Keys>
MAIL_FROM=CONNECT <an address you verified in Brevo → Senders>
```

### Then, for either option

5. Restart the server (`Ctrl+C`, then `pnpm dev:server`) and run `pnpm check:server`. It logs in to the mail server without sending anything and should say "SMTP login … works".
6. Create an account in the app. The code arrives by email and the yellow "development" box no longer appears on screen.

Good to know:

- **Check spam** the first few times, and mark the email "Not spam". With your own domain, add the SPF/DKIM records Brevo (or your provider) shows you; that's what keeps codes out of spam.
- The SMTP password lives only in the server's `.env`. Never put it in the apps or in git.
- **How sign-in is protected:** passwords are stored only as salted *scrypt* hashes; emailed codes only as a keyed HMAC, valid 10 minutes and destroyed after 5 wrong tries; password guessing is slowed per account and per IP. The server never says whether an email has an account (someone trying to sign up with your address makes CONNECT email *you* a "you already have an account" note instead).
- **Your messages don't depend on your password.** They're protected by keys on each device. Resetting a password signs you in again but can't decrypt anything on the server, because the server never had it.
- **Phone numbers** are now optional. People can add one in *Settings → Profile* so friends can find them by number. It isn't verified (that would need paid SMS), so the app tells people to check the name before sharing anything private.

---

## Step 2: The database (PostgreSQL)

The embedded test database is fine on this PC but not for real users. It runs inside the server process, and it is not built for many users, backups or more than one server. Production needs **PostgreSQL 15+**. The server refuses to start in production without one.

You do **not** create tables yourself: the server creates and upgrades them automatically every time it starts (`apps/server/src/db/migrations`).

Choose **one**:

### Option A (simplest): it's included in the Docker setup (step 3)

`docker-compose.yml` already runs PostgreSQL 17 next to the server, with its data in a Docker volume. You only choose a strong `POSTGRES_PASSWORD` in `.env`. Back it up daily with `infra/backup.sh` (see [BACKUP.md](BACKUP.md)) and copy the backups off the server.

### Option B: a managed database (no database administration)

Use a hosted PostgreSQL service with automatic backups: Neon, Supabase, Railway, DigitalOcean, AWS RDS, Google Cloud SQL and others all work.

1. Create a database and copy its connection string.
2. Put it in the server's `.env`, adding `?sslmode=require` if the provider doesn't already:

   ```ini
   DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/connect?sslmode=require
   ```

3. Run `pnpm check:server`. It should say "Connected to PostgreSQL …".
4. Start the server once; it creates the tables.

Notes:

- Choose a region near your users (Mumbai for India).
- The test accounts in the embedded database are **not** copied over. People simply sign in again. Message history lives on the phones, not on the server, so nothing is lost.
- The server stores only encrypted envelopes, public keys and account data. It can never read messages.

---

## Step 3: Put the server on the internet

Phones on mobile data can't reach your PC, so the server must run somewhere public, with HTTPS.

You need:

1. **A domain** (e.g. `connectchat.in`). The website and the API share it: the included nginx serves the app and forwards `/api`, `/socket.io` and `/health` to the server.
2. **A Linux server (VPS)** with 2 GB RAM or more and Docker installed (any provider).
3. On the server:

   ```bash
   git clone <your repository> connect && cd connect
   cp infra/.env.production.example .env
   # fill in: POSTGRES_PASSWORD, MINIO_ROOT_PASSWORD, JWT_SECRET, OTP_PEPPER,
   #          CORS_ORIGINS, and the SMTP_* / MAIL_FROM values from step 1
   docker compose up -d --build
   docker compose logs -f api
   ```

   Generate each secret with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

4. Put HTTPS in front of port 8080 (Caddy is easiest: it gets certificates automatically), and point your domain's DNS at the server.
5. `CORS_ORIGINS` must list your website and the app origins:

   ```ini
   CORS_ORIGINS=https://connectchat.in,http://tauri.localhost,tauri://localhost,https://localhost,capacitor://localhost,http://localhost
   ```

6. Check: `https://connectchat.in/health` returns `{"status":"ok"}`, and the website opens at `https://connectchat.in`.

More detail: [DEPLOYMENT.md](DEPLOYMENT.md).

---

## Step 4: Rebuild the apps against your server

The current test builds point at your PC. Rebuild them with your HTTPS address:

```powershell
$env:VITE_API_URL = "https://connectchat.in"
pnpm -C apps/desktop tauri build --bundles msi
pnpm -C apps/mobile sync
```

- **Android:** open `apps/mobile/android` in Android Studio and choose *Build → Generate Signed App Bundle / APK*. Create an upload **keystore** there and keep it safe forever: you need the same key for every update. Publishing on Google Play needs a Play Console account (one-time fee).
- **Windows:** a code-signing certificate removes the SmartScreen "unknown publisher" warning.
- **iPhone / Mac:** need a Mac with Xcode and an Apple Developer account.
- **Website:** `pnpm --filter @connect/web build` → upload `apps/web/dist` (the Docker setup already serves it).

---

## Step 5: Calls everywhere (recommended)

Without a TURN relay, voice and video calls often fail when one person is on mobile data.

- Run the included coturn: `docker compose --profile calls up -d coturn`. Open UDP 3478 and TCP 5349 on the server. Then set `TURN_SECRET`, `TURN_URLS` and `STUN_URLS`.
- Group calls (optional): set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` (LiveKit Cloud or self-hosted).
- Background notifications (optional): `npx web-push generate-vapid-keys`, then set the `VAPID_*` values.

---

## Step 6: Notifications when CONNECT is closed (free)

Background notifications use Web Push, which needs one key pair (free, no account):

1. Run `npx web-push generate-vapid-keys` (or copy the two `VAPID_` lines already in `apps/server/.env`).
2. In Render → connect-chat → **Environment**, add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` with those values and save.
3. Open the website on each phone or computer, tap **Turn on** on the Chats screen (or Settings → Notifications) and allow notifications.

Notes:
- On Android, install the website (Chrome menu → *Add to Home screen* / *Install app*); on iPhone, Safari → Share → *Add to Home Screen* (iOS 16.4+), then allow notifications from the installed app.
- A single grey tick means "sent, not yet delivered": the other phone has not been online since. With notifications on, their phone is woken up and the message is delivered.
- The Android app built with Capacitor (APK) cannot use Web Push; it would need Firebase Cloud Messaging (a free Google account and a `google-services.json`). Use the installed website for notifications until then.

## Testing at home before all of that

You can use everything except real sign-in emails right now:

```powershell
pnpm dev:server
pnpm dev:web
```

- **PC:** open `http://localhost:5173`. The code appears on the sign-in screen (development only).
- **Phone:** install `release/CONNECT-android-debug-lan-test.apk`, keep the phone on the **same Wi-Fi**, and keep `pnpm dev:server` running. The PC's address must still be `192.168.1.8`; if it changes, rebuild the APK (see README → *Native builds*).
- **Security tip:** your Wi-Fi is set to *Public* in Windows, and Node.js is allowed through the firewall on Public networks, so on café or hotel Wi-Fi your dev server is reachable by strangers. At home, set your Wi-Fi to *Private* (Settings → Network & internet → Wi-Fi → your network → Private), then limit the Node.js rule to private networks in *Windows Defender Firewall → Allow an app*.

---

## Quick checklist

- [ ] SMTP mailbox (Gmail App Password or Brevo) in `.env`; `pnpm check:server` says SMTP login works
- [ ] PostgreSQL: Docker (included) **or** managed, with `DATABASE_URL` and backups
- [ ] Domain + VPS + HTTPS; `/health` answers
- [ ] `CORS_ORIGINS` lists your website and app origins
- [ ] `pnpm check:server` shows no ✗
- [ ] Apps rebuilt with `VITE_API_URL=https://…`; Android keystore stored safely
- [ ] TURN relay for calls; optionally LiveKit and VAPID
