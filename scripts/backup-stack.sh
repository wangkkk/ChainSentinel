#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/deploy/docker-compose.yml"
cd "$ROOT_DIR"
BACKUP_ROOT="${BACKUP_DIR:-$ROOT_DIR/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_ROOT/chainsentinel-$STAMP"

umask 077
mkdir -p "$DEST"
chmod 700 "$BACKUP_ROOT" "$DEST"

docker compose -f "$COMPOSE_FILE" exec -T postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -Fc --no-owner --no-acl -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  > "$DEST/postgres.dump"

docker compose -f "$COMPOSE_FILE" exec -T redis sh -c \
  'redis-cli SAVE >/dev/null && tar -czf - -C /data .' \
  > "$DEST/redis-data.tar.gz"

docker compose -f "$COMPOSE_FILE" exec -T api tar -czf - -C /data/exports . \
  > "$DEST/exports.tar.gz"

(
  cd "$DEST"
  sha256sum postgres.dump redis-data.tar.gz exports.tar.gz > SHA256SUMS
)

find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'chainsentinel-*' \
  -mtime +"$RETENTION_DAYS" -exec rm -rf -- {} +

printf '%s\n' "$DEST"
