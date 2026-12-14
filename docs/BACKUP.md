# Backup and recovery

## What to back up

| Data | Where | Backed up? |
|---|---|---|
| Accounts, devices, public keys, blocks, audit log | PostgreSQL | **Yes**, nightly |
| Ciphertext awaiting delivery | PostgreSQL `envelopes` | Included, but short-lived (TTL 30 days) |
| Encrypted attachment chunks | Blob store (fs / S3) | Optional: they expire after 30 days and are unreadable without keys held by clients. Enable bucket versioning if you want protection from accidental deletion |
| Presence, rate-limit counters | Redis | No: ephemeral by design |
| Message history and private keys | **User devices only** | Not on the server, by design |

## Server backups

`infra/backup.sh` runs `pg_dump`, compresses the dump and encrypts it with [`age`](https://age-encryption.org) to an offline recipient key, then prunes backups older than `RETENTION_DAYS` (default 14). Schedule it nightly (cron or a systemd timer) and copy the output off-host to object storage with versioning and object lock.

Managed Postgres: also enable point-in-time recovery from the provider.

## Restore

```powershell
age -d -i backup-key.txt connect-YYYYMMDDTHHMMSSZ.sql.gz.age | gzip -d | docker compose exec -T postgres psql -U connect connect
docker compose restart api
```

Test a restore into a scratch database **monthly**.

## User-side recovery

- Losing a device: sign in on a new device with your email and password (or an emailed code). The account, profile and contacts' ability to reach you are restored, and other devices are notified of the new login. Message history does not move to a new device unless one of your other devices is still linked; it keeps its history.
- **Encrypted backups of message history** (planned): a client-generated 256-bit recovery key, shown to the user once. The local database is encrypted with an AEAD from an established library (libsodium `crypto_secretstream`) and stored either in the user's own cloud storage or as opaque blobs on CONNECT storage. The server never receives the key.
