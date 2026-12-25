#!/usr/bin/env bash
# Local workerd integration smoke test for the real Worker entrypoint and DO binding.
# Uses only local SQLite-backed Durable Objects; no Cloudflare account or Telegram token.
set -euo pipefail

cd "$(dirname "$0")"
PORT="${PORT:-8787}"
LOCAL_MODE="${LOCAL_MODE:-1}"
SECRET="${WEBHOOK_SECRET:-quasar-local-do-smoke-only}"
LOG="$(mktemp)"
TMP="$(mktemp -d)"
DEV_VARS=".dev.vars"
SERVER_PID=""
CREATED_DEV_VARS=0
BASE_URL="${WORKER_BASE_URL:-http://127.0.0.1:$PORT}"
UPDATE_ID_SEED="${UPDATE_ID_SEED:-${GITHUB_RUN_ID:-$(date +%s)}}"

cleanup() {
  status=$?
  if [[ -n "$SERVER_PID" ]]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [[ $CREATED_DEV_VARS -eq 1 ]]; then rm -f "$DEV_VARS"; fi
  if [[ $status -ne 0 ]]; then
    echo "--- wrangler dev log ---" >&2
    cat "$LOG" >&2 || true
  fi
  rm -rf "$TMP"
  rm -f "$LOG"
  exit "$status"
}
trap cleanup EXIT

if [[ "$LOCAL_MODE" == "1" ]]; then
  if [[ -e "$DEV_VARS" ]]; then
    echo "Refusing to overwrite existing worker/.dev.vars" >&2
    exit 1
  fi
  printf 'WEBHOOK_SECRET=%s\n' "$SECRET" > "$DEV_VARS"
  CREATED_DEV_VARS=1

  npx --yes wrangler@3 dev --local --ip 127.0.0.1 --port "$PORT" >"$LOG" 2>&1 &
  SERVER_PID=$!
elif [[ "$LOCAL_MODE" != "0" || -z "${WORKER_BASE_URL:-}" ]]; then
  echo "Set LOCAL_MODE=0 and WORKER_BASE_URL for hosted staging smoke tests" >&2
  exit 1
fi

ready=0
for _ in $(seq 1 60); do
  if curl -fsS --max-time 10 "$BASE_URL/" >"$TMP/health" 2>/dev/null; then
    ready=1
    break
  fi
  if [[ -n "$SERVER_PID" ]] && ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "Wrangler exited before becoming ready" >&2
    exit 1
  fi
  sleep 1
done
[[ $ready -eq 1 ]] || { echo "Worker did not become ready: $BASE_URL" >&2; exit 1; }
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
FIRST_ID=$((UPDATE_ID_SEED * 10 + 2))
RACE_ID=$((UPDATE_ID_SEED * 10 + 3))
status="$(request '{"update_id":-1}' "$TMP/invalid")"
[[ "$status" == "400" ]]

# First delivery and completed duplicate must both be acknowledged.
FIRST_PAYLOAD="$(printf '{"update_id":%s}' "$FIRST_ID")"
RACE_PAYLOAD="$(printf '{"update_id":%s}' "$RACE_ID")"
status="$(request "$FIRST_PAYLOAD" "$TMP/first")"
[[ "$status" == "200" && "$(cat "$TMP/first")" == "ok" ]]
status="$(request "$FIRST_PAYLOAD" "$TMP/duplicate")"
[[ "$status" == "200" && "$(cat "$TMP/duplicate")" == "ok" ]]

# Race multiple deliveries for one update ID. In-flight requests may be retried
# (503); at least one request must complete, and a later replay must be deduped.
pids=()
for i in $(seq 1 8); do
  (
    request "$RACE_PAYLOAD" "$TMP/concurrent-$i" >"$TMP/status-$i"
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
status="$(request "$RACE_PAYLOAD" "$TMP/replay")"
[[ "$status" == "200" && "$(cat "$TMP/replay")" == "ok" ]]

echo "Durable Object smoke test passed (SQLite migration, binding, validation, duplicate and concurrent delivery)."
