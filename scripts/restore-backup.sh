#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then echo "Usage: BACKUP_ENCRYPTION_KEY=... DATABASE_URL=... $0 /path/to/scanbill-*.dump.enc" >&2; exit 2; fi
: "${BACKUP_ENCRYPTION_KEY:?Set BACKUP_ENCRYPTION_KEY}"
: "${DATABASE_URL:?Set DATABASE_URL to a new, empty restore database}"
backup="$1"
test -f "$backup"
sha256sum -c "${backup}.sha256"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 310000 -pass env:BACKUP_ENCRYPTION_KEY -in "$backup" -out "$tmp"
pg_restore --list "$tmp" >/dev/null
pg_restore --no-owner --no-acl --exit-on-error --dbname="$DATABASE_URL" "$tmp"
