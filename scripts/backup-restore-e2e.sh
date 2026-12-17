#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
TMP_DIR="$(mktemp -d)"
DB_PROBE_TABLE="chainsentinel_backup_restore_probe"
DB_PROBE_ID="e2e"
REDIS_PROBE_KEY="chainsentinel:backup-restore-e2e"
EXPORT_PROBE_FILE="backup-restore-e2e-probe.txt"
TOKEN="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
EXPECTED="backup-restore-content-$TOKEN"

cleanup() {
  docker compose -f deploy/docker-compose.yml exec -T postgres psql -U chainsentinel -d chainsentinel -c "DROP TABLE IF EXISTS $DB_PROBE_TABLE" >/dev/null 2>&1 || true
  docker compose -f deploy/docker-compose.yml exec -T redis redis-cli DEL "$REDIS_PROBE_KEY" >/dev/null 2>&1 || true
  docker compose -f deploy/docker-compose.yml exec -T api sh -c "rm -f '/data/exports/$EXPORT_PROBE_FILE'" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

docker compose -f deploy/docker-compose.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U chainsentinel -d chainsentinel <<SQL
CREATE TABLE IF NOT EXISTS $DB_PROBE_TABLE (id text PRIMARY KEY, payload text NOT NULL);
INSERT INTO $DB_PROBE_TABLE (id, payload) VALUES ('$DB_PROBE_ID', '$EXPECTED')
ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload;
SQL
docker compose -f deploy/docker-compose.yml exec -T redis redis-cli SET "$REDIS_PROBE_KEY" "$EXPECTED" >/dev/null
printf '%s' "$EXPECTED" | docker compose -f deploy/docker-compose.yml exec -T api sh -c "cat > '/data/exports/$EXPORT_PROBE_FILE'"

BACKUP_OUTPUT="$(BACKUP_DIR="$TMP_DIR" BACKUP_RETENTION_DAYS=1 bash scripts/backup-stack.sh)"
BACKUP_PATH="$(printf '%s\n' "$BACKUP_OUTPUT" | tail -n 1)"
[[ -s "$BACKUP_PATH/postgres.dump" && -s "$BACKUP_PATH/redis-data.tar.gz" && -s "$BACKUP_PATH/exports.tar.gz" ]]
(cd "$BACKUP_PATH" && sha256sum -c SHA256SUMS)

# Deliberately corrupt all three data stores after the backup. A successful
# restore must recover exact contents, not merely the same item counts.
docker compose -f deploy/docker-compose.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U chainsentinel -d chainsentinel \
  -c "UPDATE $DB_PROBE_TABLE SET payload = 'corrupted-after-backup' WHERE id = '$DB_PROBE_ID'"
docker compose -f deploy/docker-compose.yml exec -T redis redis-cli SET "$REDIS_PROBE_KEY" corrupted-after-backup >/dev/null
printf '%s' 'corrupted-after-backup' | docker compose -f deploy/docker-compose.yml exec -T api sh -c "cat > '/data/exports/$EXPORT_PROBE_FILE'"

CONFIRM_RESTORE=YES bash scripts/restore-stack.sh "$BACKUP_PATH"

DB_AFTER="$(docker compose -f deploy/docker-compose.yml exec -T postgres psql -U chainsentinel -d chainsentinel -Atc "SELECT payload FROM $DB_PROBE_TABLE WHERE id = '$DB_PROBE_ID'")"
REDIS_AFTER="$(docker compose -f deploy/docker-compose.yml exec -T redis redis-cli --raw GET "$REDIS_PROBE_KEY" | tr -d '\r')"
EXPORT_AFTER="$(docker compose -f deploy/docker-compose.yml exec -T api cat "/data/exports/$EXPORT_PROBE_FILE")"

if [[ "$DB_AFTER" != "$EXPECTED" ]]; then
  echo "PostgreSQL content was not restored exactly." >&2
  exit 1
fi
if [[ "$REDIS_AFTER" != "$EXPECTED" ]]; then
  echo "Redis value was not restored exactly." >&2
  exit 1
fi
if [[ "$EXPORT_AFTER" != "$EXPECTED" ]]; then
  echo "Export file content was not restored exactly." >&2
  exit 1
fi

bash scripts/health-check.sh
echo "PostgreSQL, Redis and export-volume content-level backup/restore E2E passed."
