#!/bin/sh
# Nightly logical backup of the CONNECT database. Contains NO message plaintext or private keys
# (only ciphertext envelopes awaiting delivery, public keys, accounts and metadata) — but it is
# still sensitive (phone numbers, social graph metadata): encrypt it and restrict access.
# Usage: BACKUP_DIR=/backups AGE_RECIPIENT=age1... ./infra/backup.sh
set -eu
ts=$(date -u +%Y%m%dT%H%M%SZ)
out="${BACKUP_DIR:-./backups}/connect-$ts.sql.gz.age"
mkdir -p "$(dirname "$out")"
docker compose exec -T postgres pg_dump -U connect --no-owner connect | gzip -9 | age -r "$AGE_RECIPIENT" > "$out"
find "${BACKUP_DIR:-./backups}" -name 'connect-*.age' -mtime +${RETENTION_DAYS:-14} -delete
echo "Backup written: $out"
