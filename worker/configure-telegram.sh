#!/usr/bin/env bash
# Idempotent Telegram-side setup: webhook (with secret + drop pending) and commands.
# Requires: BOT_TOKEN, WEBHOOK_URL, WEBHOOK_SECRET. No values are hardcoded here.
set -euo pipefail
: "${BOT_TOKEN:?set BOT_TOKEN from BotFather}"
: "${WEBHOOK_URL:?set WEBHOOK_URL to the workers.dev URL}"
: "${WEBHOOK_SECRET:?set WEBHOOK_SECRET (openssl rand -hex 24)}"

api() { curl -sS "https://api.telegram.org/bot${BOT_TOKEN}/$1" "${@:2}"; }

echo "== setWebhook (url, secret_token, drop_pending_updates) =="
api setWebhook \
  --data-urlencode "url=${WEBHOOK_URL}" \
  --data-urlencode "secret_token=${WEBHOOK_SECRET}" \
  -d "drop_pending_updates=true" -d "max_connections=40" \
  -d 'allowed_updates=["message","callback_query"]'
echo
echo "== setMyCommands =="
api setMyCommands -H 'Content-Type: application/json' -d '{
  "commands": [
    {"command": "start",  "description": "Запустить бота"},
    {"command": "about",  "description": "О проекте QUASAR"},
    {"command": "help",   "description": "Помощь по командам"},
    {"command": "status", "description": "Статус testnet-деплоя"}
  ]}'
echo
echo "== getWebhookInfo =="
api getWebhookInfo
echo
echo "Reminder: the worker needs the SAME secret:"
echo "  cd worker && wrangler secret put WEBHOOK_SECRET   # paste the value"
echo "  cd worker && wrangler secret put BOT_TOKEN        # paste the BotFather token"
