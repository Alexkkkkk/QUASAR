#!/usr/bin/env bash
# Local workerd integration smoke test for the real Worker entrypoint and DO binding.
# Uses only local SQLite-backed Durable Objects; no Cloudflare account or Telegram token.
set -euo pipefail

cd "$(dirname "$0")"
PORT="${PORT:-8787}"
SECRET="quasar-local-do-smoke-only"
LOG="$(mktemp)"
TMP="$(mktemp -d)"
DEV_VARS=".dev.vars"
SERVER_PID=""

cleanup() {
  status=$?
  if [[ -n "$SERVER_PID" ]]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -f "$DEV_VARS"
  if [[ $status -ne 0 ]]; then
    echo "--- wrangler dev log ---" >&2
    cat "$LOG" >&2 || true
  fi
  rm -rf "$TMP"
  rm -f "$LOG"
  exit "$status"
}
trap cleanup EXIT

if [[ -e "$DEV_VARS" ]]; then
  echo "Refusing to overwrite existing worker/.dev.vars" >&2
  exit 1
fi
printf 'WEBHOOK_SECRET=%s\n' "$SECRET" > "$DEV_VARS"

npx --yes wrangler@3 dev --local --ip 127.0.0.1 --port "$PORT" >"$LOG" 2>&1 &
SERVER_PID=$!

BASE_URL="http://127.0.0.1:$PORT"
ready=0
for _ in $(seq 1 60); do
  if curl -fsS "$BASE_URL/" >"$TMP/health" 2>/dev/null; then
    ready=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "Wrangler exited before becoming ready" >&2
    exit 1
  fi
  sleep 1
done
[[ $ready -eq 1 ]] || { echo "Worker did not become ready" >&2; exit 1; }
[[ "$(cat "$TMP/health")" == "ok" ]]

request() {
  local payload="$1"
  local output="$2"
  curl -sS --max-time 15 -o "$output" -w '%{http_code}' \
    -X POST "$BASE_URL/" \
    -H "content-type: application/json" \
    -H "x-telegram-bot-api-secret-token: $SECRET" \
    --data "$payload"
}

# Invalid IDs must be rejected by the Durable Object before bot handling.
status="$(request '{"update_id":-1}' "$TMP/invalid")"
[[ "$status" == "400" ]]

# First delivery and completed duplicate must both be acknowledged.
status="$(request '{"update_id":987654321}' "$TMP/first")"
[[ "$status" == "200" && "$(cat "$TMP/first")" == "ok" ]]
status="$(request '{"update_id":987654321}' "$TMP/duplicate")"
[[ "$status" == "200" && "$(cat "$TMP/duplicate")" == "ok" ]]

# Race multiple deliveries for one update ID. In-flight requests may be retried
# (503); at least one request must complete, and a later replay must be deduped.
pids=()
for i in $(seq 1 8); do
  (
    request '{"update_id":987654322}' "$TMP/concurrent-$i" >"$TMP/status-$i"
  ) &
  pids+=("$!")
done
for pid in "${pids[@]}"; do
  wait "$pid"
done
successes=0
for i in $(seq 1 8); do
  status="$(cat "$TMP/status-$i")"
  case "$status" in
    200) successes=$((successes + 1)) ;;
    503) ;;
    *) echo "Unexpected concurrent response: HTTP $status" >&2; exit 1 ;;
  esac
done
[[ $successes -ge 1 ]]
status="$(request '{"update_id":987654322}' "$TMP/replay")"
[[ "$status" == "200" && "$(cat "$TMP/replay")" == "ok" ]]

echo "Durable Object local smoke test passed (SQLite migration, binding, validation, duplicate and concurrent delivery)."
