#!/usr/bin/env bash
set -euo pipefail

if [[ "${CONFIRM_RESTORE:-}" != "YES" ]]; then
  echo "Refusing destructive restore. Set CONFIRM_RESTORE=YES after reviewing the backup." >&2
  exit 2
fi
if [[ $# -ne 1 || ! -d "$1" ]]; then
  echo "Usage: CONFIRM_RESTORE=YES bash scripts/restore-stack.sh <backup-directory>" >&2
  exit 2
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/deploy/docker-compose.yml"
cd "$ROOT_DIR"
SOURCE="$(cd "$1" && pwd)"

(
  cd "$SOURCE"
  sha256sum -c SHA256SUMS
)

docker compose -f "$COMPOSE_FILE" stop \
  api web worker export-worker fuzz-worker discovery-worker live-monitor source-worker \
  scanner runner wake-runner fuzz-runner mythril-runner 2>/dev/null || true

cat "$SOURCE/postgres.dump" | docker compose -f "$COMPOSE_FILE" exec -T postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --clean --if-exists --no-owner --no-acl -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

docker compose -f "$COMPOSE_FILE" stop redis || true
docker compose -f "$COMPOSE_FILE" run --rm --no-deps -T --entrypoint sh redis \
  -c 'rm -rf /data/* && tar -xzf - -C /data' < "$SOURCE/redis-data.tar.gz"
docker compose -f "$COMPOSE_FILE" start redis

docker compose -f "$COMPOSE_FILE" run --rm --no-deps -T --entrypoint sh api \
  -c 'mkdir -p /data/exports && find /data/exports -mindepth 1 -delete && tar -xzf - -C /data/exports' \
  < "$SOURCE/exports.tar.gz"

docker compose -f "$COMPOSE_FILE" up -d

for attempt in $(seq 1 90); do
  if docker compose -f "$COMPOSE_FILE" exec -T api node -e \
    "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    echo "Restore completed; API health check passed."
    exit 0
  fi
  sleep 2
done

echo "Restore finished but API did not become healthy within 180 seconds." >&2
exit 1
