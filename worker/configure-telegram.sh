#!/usr/bin/env bash
# Идемпотентная настройка Telegram для @Quasar_2026_bot:
#   1) setWebhook: url + secret_token (preserve Telegram's pending updates)
#   2) setMyCommands: русские и английские подсказки команд
#   3) getWebhookInfo: контроль итогового состояния
# Требует переменные окружения: BOT_TOKEN, WEBHOOK_URL, WEBHOOK_SECRET.
# Значения нигде не хранятся и сырые ответы Telegram не печатаются.
set -euo pipefail
: "${BOT_TOKEN:?экспортируйте BOT_TOKEN из BotFather}"
: "${WEBHOOK_URL:?экспортируйте WEBHOOK_URL — адрес воркера (https://quasar-bot.<субдомен>.workers.dev)}"
: "${WEBHOOK_SECRET:?экспортируйте WEBHOOK_SECRET (openssl rand -hex 24)}"

API_RESPONSE=""
api() {
  local method="$1"
  shift
  if ! API_RESPONSE=$(curl -fsS --max-time 30 "https://api.telegram.org/bot${BOT_TOKEN}/${method}" "$@"); then
    echo "::error::Telegram API ${method}: запрос завершился сетевой ошибкой." >&2
    return 1
  fi
  if ! printf '%s' "$API_RESPONSE" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if isinstance(d,dict) and d.get("ok") is True else 1)' 2>/dev/null; then
    echo "::error::Telegram API ${method} вернул ошибку или некорректный JSON." >&2
    return 1
  fi
}

echo "== setWebhook (url + secret_token; pending updates preserved) =="
api setWebhook \
  --data-urlencode "url=${WEBHOOK_URL}" \
  --data-urlencode "secret_token=${WEBHOOK_SECRET}" \
  -d "max_connections=40" \
  --data-urlencode 'allowed_updates=["message","callback_query","inline_query","pre_checkout_query","chat_member"]'
echo "Telegram webhook: accepted"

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
    {"command": "growth", "description": "Рост и активность группы"},
    {"command": "invite", "description": "Создать ссылку кампании"},
    {"command": "content", "description": "AI-черновик публикации"},
    {"command": "question", "description": "AI-вопрос для обсуждения"},
    {"command": "publish", "description": "Опубликовать проверенный черновик"},
    {"command": "cancelcontent", "description": "Удалить черновик"},
    {"command": "subscribe", "description": "Подписка на дайджест"},
    {"command": "support", "description": "Поддержать QUASAR Stars"},
    {"command": "lang", "description": "Язык: /lang ru или /lang en"},
    {"command": "ai", "description": "Задать вопрос AI"},
    {"command": "image", "description": "Сгенерировать изображение"},
    {"command": "tts", "description": "Озвучить текст (English)"}
  ]}'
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
    {"command": "growth", "description": "Group growth analytics"},
    {"command": "invite", "description": "Create campaign invite link"},
    {"command": "content", "description": "Generate an AI post draft"},
    {"command": "question", "description": "Generate a discussion prompt"},
    {"command": "publish", "description": "Publish reviewed draft"},
    {"command": "cancelcontent", "description": "Delete pending draft"},
    {"command": "subscribe", "description": "Daily digest subscription"},
    {"command": "support", "description": "Support QUASAR with Stars"},
    {"command": "lang", "description": "Language: /lang ru or /lang en"},
    {"command": "ai", "description": "Ask the QUASAR AI assistant"},
    {"command": "image", "description": "Generate an image"},
    {"command": "tts", "description": "Speak text (English)"}
  ]}'
echo "Telegram command menus: accepted"

echo "== getWebhookInfo =="
api getWebhookInfo
if ! printf '%s' "$API_RESPONSE" | python3 -c 'import json,sys; d=json.load(sys.stdin); expected=sys.argv[1]; result=d.get("result") or {}; sys.exit(0 if d.get("ok") is True and result.get("url") == expected else 1)' "$WEBHOOK_URL" 2>/dev/null; then
  echo "::error::Telegram reports a different webhook URL." >&2
  exit 1
fi
echo "Telegram webhook URL verified"
echo "Далее проверьте, что WEBHOOK_SECRET и BOT_TOKEN заданы в секретах воркера."
echo "Заголовок x-telegram-bot-api-secret-token проверяется в worker/bot-worker.js."
