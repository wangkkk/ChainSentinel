#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
COMPOSE_FILE="$ROOT_DIR/deploy/docker-compose.yml"
BACKUP_ROOT="${BACKUP_DIR:-$ROOT_DIR/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_ROOT/chainsentinel-$STAMP"
APP_SERVICES=(api web worker export-worker fuzz-worker discovery-worker live-monitor source-worker scanner runner wake-runner fuzz-runner)

umask 077
mkdir -p "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT"
mkdir "$DEST"
chmod 700 "$DEST"

restart_stack() {
  docker compose -f "$COMPOSE_FILE" up -d >/dev/null 2>&1 || true
}
trap restart_stack EXIT

docker compose -f "$COMPOSE_FILE" stop "${APP_SERVICES[@]}"

docker compose -f "$COMPOSE_FILE" exec -T postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -Fc --no-owner --no-acl -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  > "$DEST/postgres.dump"

docker compose -f "$COMPOSE_FILE" exec -T redis redis-cli SAVE >/dev/null
if ! docker compose -f "$COMPOSE_FILE" exec -T redis redis-cli BGREWRITEAOF >/dev/null; then
  if ! docker compose -f "$COMPOSE_FILE" exec -T redis redis-cli INFO persistence | tr -d '\r' | grep -q '^aof_rewrite_in_progress:1$'; then
    echo "Could not start Redis AOF rewrite." >&2
    exit 1
  fi
fi

rewrite_complete=false
for attempt in $(seq 1 120); do
  if docker compose -f "$COMPOSE_FILE" exec -T redis redis-cli INFO persistence | tr -d '\r' | grep -q '^aof_rewrite_in_progress:0$'; then
    rewrite_complete=true
    break
  fi
  sleep 1
done
if [[ "$rewrite_complete" != "true" ]]; then
  echo "Redis AOF rewrite did not finish within 120 seconds; refusing an unverified backup." >&2
  exit 1
fi

docker compose -f "$COMPOSE_FILE" exec -T redis tar -czf - -C /data . > "$DEST/redis-data.tar.gz"
docker compose -f "$COMPOSE_FILE" run --rm --no-deps -T --entrypoint tar api \
  -czf - -C /data/exports . > "$DEST/exports.tar.gz"

(
  cd "$DEST"
  sha256sum postgres.dump redis-data.tar.gz exports.tar.gz > SHA256SUMS
)

find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'chainsentinel-*' \
  -mtime +"$RETENTION_DAYS" -exec rm -rf -- {} +

docker compose -f "$COMPOSE_FILE" up -d
trap - EXIT
for attempt in $(seq 1 90); do
  if docker compose -f "$COMPOSE_FILE" exec -T api node -e \
    "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    printf '%s\n' "$DEST"
    exit 0
  fi
  sleep 2
done

echo "Backup completed but API did not restart within 180 seconds." >&2
exit 1
