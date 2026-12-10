#!/usr/bin/env bash
# Идемпотентная настройка Telegram для @Quasar_2026_bot:
#   1) setWebhook: url + secret_token + drop_pending_updates=true (очистка зависших апдейтов)
#   2) setMyCommands: русские и английские подсказки команд
#   3) getWebhookInfo: контроль итогового состояния
# Требует переменные окружения: BOT_TOKEN, WEBHOOK_URL, WEBHOOK_SECRET.
# Значения нигде не хранятся и не захардкожены.
set -euo pipefail
: "${BOT_TOKEN:?экспортируйте BOT_TOKEN из BotFather}"
: "${WEBHOOK_URL:?экспортируйте WEBHOOK_URL — адрес воркера (https://quasar-bot.<субдомен>.workers.dev)}"
: "${WEBHOOK_SECRET:?экспортируйте WEBHOOK_SECRET (openssl rand -hex 24)}"

api() { curl -sS "https://api.telegram.org/bot${BOT_TOKEN}/$1" "${@:2}"; }

echo "== setWebhook (url + secret_token + drop_pending_updates) =="
api setWebhook \
  --data-urlencode "url=${WEBHOOK_URL}" \
  --data-urlencode "secret_token=${WEBHOOK_SECRET}" \
  -d "drop_pending_updates=true" \
  -d "max_connections=40" \
  --data-urlencode 'allowed_updates=["message","callback_query","inline_query","pre_checkout_query"]'
echo
echo "== setMyCommands =="
api setMyCommands -H 'Content-Type: application/json' -d '{
  "commands": [
    {"command": "start",  "description": "Приветствие и список команд"},
    {"command": "about",  "description": "О проекте QUASAR"},
    {"command": "help",   "description": "Справка"},
    {"command": "status", "description": "Состояние бота"},
    {"command": "contracts", "description": "Адреса контрактов"},
    {"command": "pool", "description": "Состояние пула"},
    {"command": "farm", "description": "Состояние фарминга"},
    {"command": "stats", "description": "Статистика бота"},
    {"command": "subscribe", "description": "Подписка на дайджест"},
    {"command": "support", "description": "Поддержать QUASAR Stars"},
    {"command": "lang", "description": "Язык: /lang ru или /lang en"}
  ]}'
echo
api setMyCommands -H 'Content-Type: application/json' -d '{
  "language_code": "en",
  "commands": [
    {"command": "start", "description": "Welcome and command menu"},
    {"command": "about", "description": "About QUASAR"},
    {"command": "help", "description": "Help"},
    {"command": "status", "description": "Bot status"},
    {"command": "id", "description": "Show chat ID"},
    {"command": "contracts", "description": "Contract addresses"},
    {"command": "pool", "description": "Pool status"},
    {"command": "farm", "description": "Farming status"},
    {"command": "stats", "description": "Bot statistics"},
    {"command": "subscribe", "description": "Daily digest subscription"},
    {"command": "support", "description": "Support QUASAR with Stars"},
    {"command": "lang", "description": "Language: /lang ru or /lang en"}
  ]}'
echo
echo "== getWebhookInfo =="
api getWebhookInfo
echo
echo "Далее: тот же WEBHOOK_SECRET должен лежать в секретах воркера (WEBHOOK_SECRET),"
echo "а BOT_TOKEN — в секрете BOT_TOKEN. Заголовок x-telegram-bot-api-secret-token"
echo "проверяется в worker/bot-worker.js."
