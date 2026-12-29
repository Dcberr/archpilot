#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .local

export NEXT_TELEMETRY_DISABLED=1
export API_PORT="${API_PORT:-18081}"
export FLOCI_PORT="${FLOCI_PORT:-4566}"
export FLOCI_ENDPOINT="http://127.0.0.1:$FLOCI_PORT"
export APP_ORIGIN="http://127.0.0.1:${WEB_PORT:-3000}"
export FLOCI_BEDROCK_MODE=stub
export AGENT_PROVIDER=mock
unset OLLAMA_CHAT_MODEL OLLAMA_EMBED_MODEL

# Keep seed configuration and emulator state isolated from interactive local profiles.
smoke_dir=$(mktemp -d "$PWD/.local/ci-smoke.XXXXXXXX")
export FLOCI_STORAGE_PERSISTENT_PATH="$smoke_dir/floci-data"
export FLOCI_ENV_FILE="$smoke_dir/floci.env"
pids=()
cleanup() {
  local status=$?
  if (( ${#pids[@]} )); then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
  if (( status == 0 )); then
    rm -rf -- "$smoke_dir"
  else
    printf 'Smoke logs remain in %s\n' "$smoke_dir" >&2
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ready() {
  local label=$1 pid=$2 url=$3 attempt
  for ((attempt=0; attempt<60; attempt++)); do
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    if curl --fail --silent --max-time 2 -o /dev/null "$url"; then
      printf '%s ready\n' "$label"
      return
    fi
    sleep 1
  done
  printf '%s failed readiness at %s\n' "$label" "$url" >&2
  return 1
}

bash scripts/start-floci.sh > "$smoke_dir/floci.log" 2>&1 &
floci_pid=$!
pids+=("$floci_pid")
ready Floci "$floci_pid" "$FLOCI_ENDPOINT/_floci/health"
node scripts/floci-seed.mjs
node --env-file="$FLOCI_ENV_FILE" scripts/providers.mjs
node --env-file="$FLOCI_ENV_FILE" scripts/agent-floci-smoke.mjs

APP_PROFILE=local-integration node --env-file="$FLOCI_ENV_FILE" apps/api/dist/main.js > "$smoke_dir/api.log" 2>&1 &
api_pid=$!
pids+=("$api_pid")
ready API "$api_pid" "http://127.0.0.1:$API_PORT/health/ready"

node apps/web/node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port "${WEB_PORT:-3000}" > "$smoke_dir/web.log" 2>&1 &
web_pid=$!
pids+=("$web_pid")
ready Web "$web_pid" "$APP_ORIGIN/api/v1/session/config"
node tests/studio-smoke.mjs
