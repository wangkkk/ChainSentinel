#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

BACKUP_OUTPUT="$(BACKUP_DIR="$TMP_DIR" BACKUP_RETENTION_DAYS=1 bash scripts/backup-stack.sh)"
BACKUP_PATH="$(printf '%s\n' "$BACKUP_OUTPUT" | tail -n 1)"
BEFORE="$(docker compose -f deploy/docker-compose.yml exec -T postgres psql -U chainsentinel -d chainsentinel -Atc 'SELECT COUNT(*) FROM users')"
REDIS_BEFORE="$(docker compose -f deploy/docker-compose.yml exec -T redis redis-cli DBSIZE | tr -d '\r')"
EXPORTS_BEFORE="$(docker compose -f deploy/docker-compose.yml exec -T api sh -c 'find /data/exports -maxdepth 1 -type f | wc -l' | tr -d ' ')"
CONFIRM_RESTORE=YES bash scripts/restore-stack.sh "$BACKUP_PATH"
AFTER="$(docker compose -f deploy/docker-compose.yml exec -T postgres psql -U chainsentinel -d chainsentinel -Atc 'SELECT COUNT(*) FROM users')"
REDIS_AFTER="$(docker compose -f deploy/docker-compose.yml exec -T redis redis-cli DBSIZE | tr -d '\r')"
EXPORTS_AFTER="$(docker compose -f deploy/docker-compose.yml exec -T api sh -c 'find /data/exports -maxdepth 1 -type f | wc -l' | tr -d ' ')"

if [[ "$BEFORE" != "$AFTER" ]]; then
  echo "Database row count changed across backup/restore: before=$BEFORE after=$AFTER" >&2
  exit 1
fi

if [[ "$REDIS_BEFORE" != "$REDIS_AFTER" ]]; then echo "Redis key count changed across restore: $REDIS_BEFORE -> $REDIS_AFTER" >&2; exit 1; fi
if [[ "$EXPORTS_BEFORE" != "$EXPORTS_AFTER" ]]; then echo "Export file count changed across restore: $EXPORTS_BEFORE -> $EXPORTS_AFTER" >&2; exit 1; fi
bash scripts/health-check.sh
echo "PostgreSQL, Redis and export-volume backup/restore E2E passed."
