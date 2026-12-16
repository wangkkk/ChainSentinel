#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/deploy/docker-compose.yml"
cd "$ROOT_DIR"
failures=0

check() {
  local name="$1"; shift
  if "$@"; then
    printf 'OK   %s\n' "$name"
  else
    printf 'FAIL %s\n' "$name" >&2
    failures=$((failures+1))
  fi
}

check "API" docker compose -f "$COMPOSE_FILE" exec -T api node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
check "Web" curl --fail --silent --output /dev/null http://127.0.0.1:3001/
check "PostgreSQL" docker compose -f "$COMPOSE_FILE" exec -T postgres pg_isready -U chainsentinel -d chainsentinel
check "Redis" docker compose -f "$COMPOSE_FILE" exec -T redis redis-cli ping
check "Scanner" docker compose -f "$COMPOSE_FILE" exec -T scanner python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')"
check "Slither runner" docker compose -f "$COMPOSE_FILE" exec -T runner python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/health')"
check "Wake runner" docker compose -f "$COMPOSE_FILE" exec -T wake-runner python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8011/health')"
check "Foundry/Echidna runner" docker compose -f "$COMPOSE_FILE" exec -T fuzz-runner python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8013/health')"

docker compose -f "$COMPOSE_FILE" ps
exit "$failures"
