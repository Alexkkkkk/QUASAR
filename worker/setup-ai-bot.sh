#!/usr/bin/env bash
# ============================================================================
# QUASAR — one-command AI bot setup (idempotent).
#
# Делает ПОЛНУЮ настройку после того, как у вас есть:
#   BOT_TOKEN  — от @BotFather (формат 123456:AA...)
#   ADMIN_ID   — ваш числовой Telegram user id (узнать: @userinfobot)
#
# Что делает скрипт:
#   1. Кладёт BOT_TOKEN + WEBHOOK_SECRET в секреты Cloudflare Worker quasar-bot
#   2. Кладёт BOT_TOKEN + BOT_STATUS_ADMIN_IDS в секреты Cloudflare Pages
#      quasar-mini-app (для раздела «Мониторинг»)
#   3. Устанавливает Telegram webhook на воркер (с secret_token) и меню команд
#   4. Показывает getWebhookInfo для контроля
#
# Использование:
#   export CLOUDFLARE_API_TOKEN=...      # токен с правами Workers+Pages Edit
#   export CLOUDFLARE_ACCOUNT_ID=...     # id аккаунта Cloudflare
#   export BOT_TOKEN=123456:AA...
#   export ADMIN_ID=123456789
#   bash worker/setup-ai-bot.sh
#
# Токены нигде не сохраняются в файлах — только в secrets Cloudflare/Telegram.
# ============================================================================
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?экспортируйте CLOUDFLARE_API_TOKEN}"
: "${CLOUDFLARE_ACCOUNT_ID:?экспортируйте CLOUDFLARE_ACCOUNT_ID}"
: "${BOT_TOKEN:?экспортируйте BOT_TOKEN из @BotFather}"
: "${ADMIN_ID:?экспортируйте ADMIN_ID — ваш Telegram user id}"

WORKER_NAME="quasar-bot"
PAGES_PROJECT="quasar-mini-app"
WEBHOOK_URL="https://${WORKER_NAME}.quasar-kander.workers.dev"
WEBHOOK_SECRET="${WEBHOOK_SECRET:-$(openssl rand -hex 24)}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "== 1/4 Секреты воркера (BOT_TOKEN, WEBHOOK_SECRET) =="
( cd "$ROOT/worker"
  wrangler secret put BOT_TOKEN --name "$WORKER_NAME" <<< "$BOT_TOKEN"
  wrangler secret put WEBHOOK_SECRET --name "$WORKER_NAME" <<< "$WEBHOOK_SECRET"
)

echo "== 2/4 Секреты Pages (BOT_TOKEN, BOT_STATUS_ADMIN_IDS) =="
( cd "$ROOT/telegram-mini-app"
  printf '%s' "$BOT_TOKEN" | wrangler pages secret put BOT_TOKEN --project-name "$PAGES_PROJECT"
  printf '%s' "$ADMIN_ID" | wrangler pages secret put BOT_STATUS_ADMIN_IDS --project-name "$PAGES_PROJECT"
  if [ -n "${TONCENTER_API_KEY:-}" ]; then
    printf '%s' "$TONCENTER_API_KEY" | wrangler pages secret put TONCENTER_API_KEY --project-name "$PAGES_PROJECT"
    echo "   TONCENTER_API_KEY установлен — HTTP 429 от Toncenter уйдёт."
  else
    echo "   ⚠️ TONCENTER_API_KEY не задан: бесплатный ключ возьмите на https://toncenter.io/api/"
    echo "      и запустите скрипт ещё раз с export TONCENTER_API_KEY=... (пункт 2 повторит всё идемпотентно)."
  fi
)

echo "== 3/4 Telegram: setWebhook + команды =="
export BOT_TOKEN WEBHOOK_URL WEBHOOK_SECRET
bash "$ROOT/worker/configure-telegram.sh"

echo "== 4/4 Проверка AI API воркера =="
curl -fsS "$WEBHOOK_URL/api/health" && echo
curl -fsS -X POST "$WEBHOOK_URL/api/ai/chat" \
  -H 'content-type: application/json' \
  -H "origin: https://${PAGES_PROJECT}.pages.dev" \
  -d '{"prompt":"ping"}' | head -c 300 && echo

echo
echo "✅ Готово. Откройте бота в Telegram и отправьте /start —"
echo "   затем попробуйте: /ai привет, /image космический кит, /tts привет,"
echo "   голосовое сообщение и фото."
echo "   Mini App (кнопка меню бота): https://${PAGES_PROJECT}.pages.dev"
