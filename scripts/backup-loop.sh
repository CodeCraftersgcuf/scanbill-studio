#!/bin/sh
set -eu
: "${BACKUP_ENCRYPTION_KEY:?BACKUP_ENCRYPTION_KEY is required}"
interval="${BACKUP_INTERVAL_SECONDS:-86400}"
retention="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p /backups
sleep 60
while true; do
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  plain="/backups/.scanbill-${stamp}.dump"
  encrypted="/backups/scanbill-${stamp}.dump.enc"
  if pg_dump --no-owner --no-acl --format=custom --file="$plain"; then
    openssl enc -aes-256-cbc -salt -pbkdf2 -iter 310000 -pass env:BACKUP_ENCRYPTION_KEY -in "$plain" -out "$encrypted"
    sha256sum "$encrypted" > "${encrypted}.sha256"
    chmod 0600 "$encrypted" "${encrypted}.sha256"
    rm -f "$plain"
    find /backups -type f -name 'scanbill-*.dump.enc*' -mtime "+${retention}" -delete
    echo "Encrypted ScanBill backup created at ${stamp}"
  else
    rm -f "$plain"
    echo "ScanBill backup failed at ${stamp}" >&2
  fi
  sleep "$interval"
done
