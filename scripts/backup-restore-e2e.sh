#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

BACKUP_OUTPUT="$(BACKUP_DIR="$TMP_DIR" BACKUP_RETENTION_DAYS=1 bash scripts/backup-stack.sh)"
BACKUP_PATH="$(printf '%s\n' "$BACKUP_OUTPUT" | tail -n 1)"
BEFORE="$(docker compose -f deploy/docker-compose.yml exec -T postgres psql -U chainsentinel -d chainsentinel -Atc 'SELECT COUNT(*) FROM users')"
CONFIRM_RESTORE=YES bash scripts/restore-stack.sh "$BACKUP_PATH"
AFTER="$(docker compose -f deploy/docker-compose.yml exec -T postgres psql -U chainsentinel -d chainsentinel -Atc 'SELECT COUNT(*) FROM users')"

if [[ "$BEFORE" != "$AFTER" ]]; then
  echo "Database row count changed across backup/restore: before=$BEFORE after=$AFTER" >&2
  exit 1
fi

bash scripts/health-check.sh
echo "PostgreSQL, Redis and export-volume backup/restore E2E passed."
