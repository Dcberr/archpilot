#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Rehearse startup from an empty database without changing the interactive dataset.
test_db="archpilot_setup_$(date +%s)_$$"
created=false
mkdir -p .local
api_pid=
log=$(mktemp "$PWD/.local/setup.XXXXXXXX")
cleanup() {
  if [[ -n "$api_pid" ]]; then kill "$api_pid" 2>/dev/null || true; wait "$api_pid" 2>/dev/null || true; fi
  if [[ "$created" == true ]]; then docker compose exec -T db dropdb -U archpilot --if-exists "$test_db"; fi
  rm -f "$log"
}
trap cleanup EXIT
docker compose exec -T db createdb -U archpilot "$test_db"
created=true
export DATABASE_URL="postgresql://archpilot:archpilot@127.0.0.1:${DB_PORT:-55432}/$test_db"
export API_PORT="${SETUP_API_PORT:-18089}"
export APP_PROFILE=local-fast AGENT_PROVIDER=mock
node apps/api/dist/main.js > "$log" 2>&1 &
api_pid=$!
origin="http://127.0.0.1:$API_PORT"
for attempt in {1..40}; do
  if ! kill -0 "$api_pid" 2>/dev/null; then cat "$log"; exit 1; fi
  if curl -fsS "$origin/health/live" >/dev/null 2>&1; then break; fi
  sleep 0.25
done
curl -fsS "$origin/health/live" >/dev/null
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$origin/health/ready")" == 503 ]]
pnpm db:migrate
pnpm db:migrate
pnpm data:publish
pnpm db:seed
pnpm kb:publish
curl -fsS "$origin/health/ready"
curl -fsS -H "Authorization: Bearer dev-alice" "$origin/api/v1/me" >/dev/null
grep -q '"event":"http.request"' "$log"
! grep -q 'dev-alice' "$log"
printf '\nEmpty-database setup, migration replay, readiness transition and redacted request logging passed.\n'
