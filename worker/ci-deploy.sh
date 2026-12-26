#!/usr/bin/env bash
# CI-деплой Cloudflare Worker для бота @Quasar_2026_bot + автопостановка вебхука.
# Запускается из GitHub Actions (.github/workflows/worker-deploy.yml).
#
# Секреты (Settings -> Secrets and variables -> Actions):
#   CLOUDFLARE_API_TOKEN   — обязателен (шаблон "Edit Cloudflare Workers")
#   CLOUDFLARE_ACCOUNT_ID  — необязателен (если не задан, берётся автоматически)
#   BOT_TOKEN              — токен из BotFather (нужен для вебхука и секрета воркера)
#   WEBHOOK_SECRET         — секрет заголовка X-Telegram-Bot-Api-Secret-Token
#
# Скрипт не печатает значения секретов или сырые ответы API.
set -uo pipefail

WORKER_NAME="${WORKER_NAME:-quasar-bot}"

notice() { echo "::notice::$1"; }
fail() { echo "::error::$1" >&2; exit 1; }
json_true() {
  printf '%s' "$1" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if isinstance(d,dict) and d.get("success",d.get("ok")) is True else 1)' 2>/dev/null
}

# ---------- 0. Проверка наличия секретов ----------
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  fail "CLOUDFLARE_API_TOKEN не задан в GitHub Secrets; деплой не запускался."
fi
if [ -z "${BOT_TOKEN:-}" ]; then
  fail "BOT_TOKEN не задан в GitHub Secrets; нельзя подтвердить и настроить Telegram-бота."
fi
if [ -z "${WEBHOOK_SECRET:-}" ]; then
  fail "WEBHOOK_SECRET не задан в GitHub Secrets; безопасная настройка webhook невозможна."
fi

CF_API="https://api.cloudflare.com/client/v4"
AUTH="Authorization: Bearer ${CLOUDFLARE_API_TOKEN}"

# ---------- 1. Проверка токена ----------
echo "== проверка API-токена Cloudflare =="
if ! VER=$(curl -sS --max-time 30 -H "$AUTH" "${CF_API}/user/tokens/verify"); then
  fail "Не удалось проверить CLOUDFLARE_API_TOKEN через Cloudflare API."
fi
if ! json_true "$VER"; then
  if echo "$VER" | grep -q '9109'; then
    fail "Токен ограничен по IP (code 9109). Снимите IP Address Filtering у токена и запустите workflow заново."
  fi
  fail "Cloudflare отверг CLOUDFLARE_API_TOKEN; проверьте права и срок действия токена."
fi

# ---------- 2. Account ID ----------
ACC="${CLOUDFLARE_ACCOUNT_ID:-}"
if [ -z "$ACC" ]; then
  echo "== поиск account id =="
  if ! ACCS=$(curl -sS --max-time 30 -H "$AUTH" "${CF_API}/accounts"); then
    fail "Не удалось получить список Cloudflare accounts. Задайте CLOUDFLARE_ACCOUNT_ID."
  fi
  if ! json_true "$ACCS"; then
    if echo "$ACCS" | grep -q '9109'; then
      fail "Account ID не получен: токен ограничен по IP (code 9109). Снимите IP-фильтр и перезапустите workflow."
    fi
    fail "Cloudflare не вернул account list; задайте CLOUDFLARE_ACCOUNT_ID."
  fi
  ACC=$(printf '%s' "$ACCS" | python3 -c 'import sys,json;d=json.load(sys.stdin);r=d.get("result") or [];print(r[0].get("id", "") if r else "")' 2>/dev/null) || ACC=""
  [ -n "$ACC" ] || fail "Не удалось определить account id. Задайте CLOUDFLARE_ACCOUNT_ID."
fi
echo "account id: ${ACC:0:6}…${ACC: -4}"

# ---------- 3. Деплой воркера ----------
echo "== wrangler deploy (${WORKER_NAME}) =="
cd "$(dirname "$0")" || fail "Не удалось перейти в каталог worker."
export CLOUDFLARE_ACCOUNT_ID="$ACC"
DEPLOY_LOG=$(npx --yes wrangler@3 deploy --name "$WORKER_NAME" 2>&1) || {
  echo "$DEPLOY_LOG"
  fail "wrangler deploy завершился ошибкой."
}
echo "$DEPLOY_LOG"

# ---------- 4. Обязательные secrets воркера ----------
if [ -n "${BOT_TOKEN:-}" ]; then
  echo "== секрет воркера: BOT_TOKEN =="
  if ! printf '%s' "$BOT_TOKEN" | npx --yes wrangler@3 secret put BOT_TOKEN --name "$WORKER_NAME" >/dev/null 2>&1; then
    fail "Не удалось записать обязательный Worker secret BOT_TOKEN; дальнейшая настройка остановлена."
  fi
  echo "BOT_TOKEN записан"
fi
if [ -n "${WEBHOOK_SECRET:-}" ]; then
  echo "== секрет воркера: WEBHOOK_SECRET =="
  if ! printf '%s' "$WEBHOOK_SECRET" | npx --yes wrangler@3 secret put WEBHOOK_SECRET --name "$WORKER_NAME" >/dev/null 2>&1; then
    fail "Не удалось записать обязательный Worker secret WEBHOOK_SECRET; webhook не будет изменён."
  fi
  echo "WEBHOOK_SECRET записан"
fi

# ---------- 5. workers.dev-адрес ----------
echo "== workers.dev =="
curl -sS --max-time 30 -X POST -H "$AUTH" -H 'Content-Type: application/json' \
  "${CF_API}/accounts/${ACC}/workers/scripts/${WORKER_NAME}/subdomain" \
  --data '{"enabled":true,"previews_enabled":false}' >/dev/null 2>&1 || true

if ! SUB_JSON=$(curl -sS --max-time 30 -H "$AUTH" "${CF_API}/accounts/${ACC}/workers/subdomain"); then
  SUB_JSON=""
fi
SUB=$(printf '%s' "$SUB_JSON" | python3 -c 'import sys,json;d=json.load(sys.stdin);r=d.get("result") or {};print(r.get("subdomain", "") if d.get("success") is True else "")' 2>/dev/null) || SUB=""
if [ -z "$SUB" ]; then
  SUB=$(printf '%s' "$DEPLOY_LOG" | grep -oE 'https://[a-z0-9-]+\.([a-z0-9-]+)\.workers\.dev' | head -1 | awk -F. '{print $(NF-2)}')
fi
[ -n "$SUB" ] || fail "Не удалось определить workers.dev-субдомен. Проверьте Workers & Pages → Change subdomain."
WEBHOOK_URL="https://${WORKER_NAME}.${SUB}.workers.dev"
echo "WEBHOOK_URL=${WEBHOOK_URL}"

echo "== health-check воркера =="
if ! BODY=$(curl -fsS --max-time 30 "$WEBHOOK_URL"); then
  fail "Worker health-check завершился сетевой ошибкой."
fi
[ "$(printf '%s' "$BODY" | tr -d '\r\n ')" = "ok" ] || fail "Worker health-check вернул неожиданный ответ."
echo "Worker health-check: ok"

# ---------- 6. Вебхук Telegram ----------
if [ -z "${BOT_TOKEN:-}" ]; then
  notice "BOT_TOKEN не задан — шаг настройки Telegram пропущен."
  exit 0
fi

TG="https://api.telegram.org/bot${BOT_TOKEN}"
TG_RESPONSE=""
telegram_api() {
  local method="$1"
  shift
  if ! TG_RESPONSE=$(curl -fsS --max-time 30 "${TG}/${method}" "$@"); then
    fail "Telegram API ${method}: запрос завершился сетевой ошибкой."
  fi
  if ! printf '%s' "$TG_RESPONSE" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if isinstance(d,dict) and d.get("ok") is True else 1)' 2>/dev/null; then
    fail "Telegram API ${method} вернул ошибку или некорректный JSON; webhook не считается настроенным."
  fi
}

echo "== getMe =="
telegram_api getMe
echo "Telegram bot token: accepted"

echo "== setWebhook =="
telegram_api setWebhook \
  --data-urlencode "url=${WEBHOOK_URL}" \
  --data-urlencode "secret_token=${WEBHOOK_SECRET}" \
  -d 'max_connections=40' \
  -d 'allowed_updates=["message","callback_query","inline_query","pre_checkout_query","chat_member"]'
echo "Telegram webhook: accepted"

echo "== setMyCommands =="
telegram_api setMyCommands -H 'Content-Type: application/json' -d '{"commands":[
  {"command":"start","description":"Приветствие и список команд"},
  {"command":"about","description":"О проекте QUASAR"},
  {"command":"help","description":"Справка"},
  {"command":"status","description":"Состояние бота"},
  {"command":"id","description":"Показать chat id"},
  {"command":"contracts","description":"Адреса контрактов"},
  {"command":"pool","description":"Состояние пула"},
  {"command":"farm","description":"Состояние фарминга"},
  {"command":"stats","description":"Статистика бота"},
  {"command":"growth","description":"Рост и активность группы"},
  {"command":"invite","description":"Создать ссылку кампании"},
  {"command":"content","description":"AI-черновик публикации"},
  {"command":"question","description":"AI-вопрос для обсуждения"},
  {"command":"publish","description":"Опубликовать проверенный черновик"},
  {"command":"cancelcontent","description":"Удалить черновик"},
  {"command":"subscribe","description":"Подписка на дайджест"},
  {"command":"support","description":"Поддержать QUASAR Stars"},
  {"command":"lang","description":"Язык: /lang ru или /lang en"},
  {"command":"ai","description":"Задать вопрос AI"},
  {"command":"image","description":"Сгенерировать изображение"},
  {"command":"tts","description":"Озвучить текст (English)"}
]}'
telegram_api setMyCommands -H 'Content-Type: application/json' -d '{"language_code":"en","commands":[
  {"command":"start","description":"Welcome and command menu"},
  {"command":"about","description":"About QUASAR"},
  {"command":"help","description":"Help"},
  {"command":"status","description":"Bot status"},
  {"command":"id","description":"Show chat ID"},
  {"command":"contracts","description":"Contract addresses"},
  {"command":"pool","description":"Pool status"},
  {"command":"farm","description":"Farming status"},
  {"command":"stats","description":"Bot statistics"},
  {"command":"growth","description":"Group growth analytics"},
  {"command":"invite","description":"Create campaign invite link"},
  {"command":"content","description":"Generate an AI post draft"},
  {"command":"question","description":"Generate a discussion prompt"},
  {"command":"publish","description":"Publish reviewed draft"},
  {"command":"cancelcontent","description":"Delete pending draft"},
  {"command":"subscribe","description":"Daily digest subscription"},
  {"command":"support","description":"Support QUASAR with Stars"},
  {"command":"lang","description":"Language: /lang ru or /lang en"},
  {"command":"ai","description":"Ask the QUASAR AI assistant"},
  {"command":"image","description":"Generate an image"},
  {"command":"tts","description":"Speak text (English)"}
]}'
echo "Telegram command menus: accepted"

echo "== getWebhookInfo =="
telegram_api getWebhookInfo
if ! printf '%s' "$TG_RESPONSE" | python3 -c 'import json,sys; d=json.load(sys.stdin); expected=sys.argv[1]; result=d.get("result") or {}; sys.exit(0 if d.get("ok") is True and result.get("url") == expected else 1)' "$WEBHOOK_URL" 2>/dev/null; then
  fail "Telegram webhook info does not match the deployed Worker URL."
fi
echo "Готово. Откройте https://t.me/Quasar_2026_bot и отправьте /start"
