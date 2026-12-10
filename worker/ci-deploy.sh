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
# Скрипт ничего не печатает из значений секретов.
set -uo pipefail

WORKER_NAME="${WORKER_NAME:-quasar-bot}"

notice() { echo "::notice::$1"; }
fail() { echo "::error::$1"; exit 1; }

# ---------- 0. Проверка наличия секретов ----------
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  notice "CLOUDFLARE_API_TOKEN не задан в GitHub Secrets — деплой пропущен. Добавьте токен (My Profile -> API Tokens -> Edit Cloudflare Workers) и запустите workflow заново."
  exit 0
fi

if [ -z "${BOT_TOKEN:-}" ]; then
  notice "BOT_TOKEN не задан — воркер будет задеплоен без бота (вебхук не ставим)."
fi
if [ -z "${WEBHOOK_SECRET:-}" ]; then
  if [ -n "${BOT_TOKEN:-}" ]; then fail "WEBHOOK_SECRET обязателен при наличии BOT_TOKEN; отказано в небезопасном деплое."; fi
  notice "WEBHOOK_SECRET не задан — webhook secret не установлен."
fi

CF_API="https://api.cloudflare.com/client/v4"
AUTH="Authorization: Bearer ${CLOUDFLARE_API_TOKEN}"

# ---------- 1. Проверка токена ----------
echo "== проверка API-токена Cloudflare =="
VER=$(curl -sS --max-time 30 -H "$AUTH" "${CF_API}/user/tokens/verify" || true)
if ! echo "$VER" | grep -q '"success":true'; then
  if echo "$VER" | grep -q '9109'; then
    fail "Токен ограничен по IP (code 9109: Cannot use the access token from location ...). GitHub-раннеры имеют произвольные IP, поэтому фильтр нужно снять: dash.cloudflare.com -> My Profile -> API Tokens -> QUASAR API token -> Edit -> IP Address Filtering -> удалить Allow-правило -> Save. Затем запустите workflow заново."
  fi
  fail "Cloudflare отверг CLOUDFLARE_API_TOKEN: ${VER}"
fi

# ---------- 2. Account ID ----------
ACC="${CLOUDFLARE_ACCOUNT_ID:-}"
if [ -z "$ACC" ]; then
  echo "== поиск account id =="
  ACCS=$(curl -sS --max-time 30 -H "$AUTH" "${CF_API}/accounts" || true)
if ! echo "$ACCS" | grep -q '"success":true'; then
  if echo "$ACCS" | grep -q '9109'; then
    fail "Account ID не получен: токен ограничен по IP (code 9109). Снимите IP Address Filtering у токена QUASAR API token и перезапустите workflow."
  fi
fi
  ACC=$(printf '%s' "$ACCS" | python3 -c 'import sys,json;d=json.load(sys.stdin);r=d.get("result") or [];print(r[0]["id"] if r else "")' 2>/dev/null)
  [ -n "$ACC" ] || fail "Не удалось получить account id (ответ: ${ACCS}). Задайте секрет CLOUDFLARE_ACCOUNT_ID."
fi
echo "account id: ${ACC:0:6}…${ACC: -4}"

# ---------- 3. Деплой воркера ----------
echo "== wrangler deploy (${WORKER_NAME}) =="
cd "$(dirname "$0")" || exit 1
export CLOUDFLARE_ACCOUNT_ID="$ACC"
DEPLOY_LOG=$(npx --yes wrangler@3 deploy --name "$WORKER_NAME" 2>&1) || { echo "$DEPLOY_LOG"; fail "wrangler deploy завершился ошибкой"; }
echo "$DEPLOY_LOG"

# ---------- 4. Секреты воркера ----------
if [ -n "${BOT_TOKEN:-}" ]; then
  echo "== секрет воркера: BOT_TOKEN =="
  printf '%s' "$BOT_TOKEN" | npx --yes wrangler@3 secret put BOT_TOKEN --name "$WORKER_NAME" >/dev/null 2>&1 \
    && echo "BOT_TOKEN записан" || notice "Не удалось записать BOT_TOKEN (см. лог wrangler)"
fi
if [ -n "${WEBHOOK_SECRET:-}" ]; then
  echo "== секрет воркера: WEBHOOK_SECRET =="
  printf '%s' "$WEBHOOK_SECRET" | npx --yes wrangler@3 secret put WEBHOOK_SECRET --name "$WORKER_NAME" >/dev/null 2>&1 \
    && echo "WEBHOOK_SECRET записан" || notice "Не удалось записать WEBHOOK_SECRET"
fi

# ---------- 5. workers.dev-адрес ----------
echo "== workers.dev =="
curl -sS --max-time 30 -X POST -H "$AUTH" -H 'Content-Type: application/json' \
  "${CF_API}/accounts/${ACC}/workers/scripts/${WORKER_NAME}/subdomain" \
  --data '{"enabled":true,"previews_enabled":false}' >/dev/null 2>&1 || true

SUB_JSON=$(curl -sS --max-time 30 -H "$AUTH" "${CF_API}/accounts/${ACC}/workers/subdomain" || true)
SUB=$(printf '%s' "$SUB_JSON" | python3 -c 'import sys,json;d=json.load(sys.stdin);print((d.get("result") or {}).get("subdomain",""))' 2>/dev/null)
if [ -z "$SUB" ]; then
  SUB=$(printf '%s' "$DEPLOY_LOG" | grep -oE 'https://[a-z0-9-]+\.([a-z0-9-]+)\.workers\.dev' | head -1 | awk -F. '{print $(NF-2)}')
fi
[ -n "$SUB" ] || fail "Не удалось определить workers.dev-субдомен. Создайте его в дашборде: Workers & Pages -> Change subdomain."
WEBHOOK_URL="https://${WORKER_NAME}.${SUB}.workers.dev"
echo "WEBHOOK_URL=${WEBHOOK_URL}"

echo "== health-check воркера =="
BODY=$(curl -sS --max-time 30 "$WEBHOOK_URL" || true)
echo "ответ: ${BODY:0:200}"
[ "$(printf '%s' "$BODY" | tr -d '\r\n ')" = "ok" ] || notice "Воркер ответил не 'ok' — проверьте, что workers.dev включён."

# ---------- 6. Вебхук Telegram ----------
if [ -z "${BOT_TOKEN:-}" ]; then
  notice "BOT_TOKEN не задан — шаг setWebhook пропущен."
  exit 0
fi

TG="https://api.telegram.org/bot${BOT_TOKEN}"
echo "== getMe =="
ME=$(curl -sS --max-time 30 "${TG}/getMe" || true); echo "$ME"
echo "$ME" | grep -q '"ok":true' || fail "Токен бота недействителен (нужен свежий из BotFather: /mybots -> бот -> API Token)."

echo "== setWebhook =="
if [ -n "${WEBHOOK_SECRET:-}" ]; then
  curl -sS --max-time 30 "${TG}/setWebhook" \
    --data-urlencode "url=${WEBHOOK_URL}" \
    --data-urlencode "secret_token=${WEBHOOK_SECRET}" \
    -d 'drop_pending_updates=true' -d 'max_connections=40' \
    -d 'allowed_updates=["message","callback_query","inline_query","pre_checkout_query"]'; echo
else
  curl -sS --max-time 30 "${TG}/setWebhook" \
    --data-urlencode "url=${WEBHOOK_URL}" \
    -d 'drop_pending_updates=true' -d 'max_connections=40' \
    -d 'allowed_updates=["message","callback_query","inline_query","pre_checkout_query"]'; echo
fi

echo "== setMyCommands =="
curl -sS --max-time 30 "${TG}/setMyCommands" -H 'Content-Type: application/json' -d '{"commands":[
  {"command":"start","description":"Приветствие и список команд"},
  {"command":"about","description":"О проекте QUASAR"},
  {"command":"help","description":"Справка"},
  {"command":"status","description":"Состояние бота"},
  {"command":"id","description":"Показать chat id"},
  {"command":"contracts","description":"Адреса контрактов"},
  {"command":"pool","description":"Состояние пула"},
  {"command":"farm","description":"Состояние фарминга"},
  {"command":"stats","description":"Статистика бота"},
  {"command":"subscribe","description":"Подписка на дайджест"},
  {"command":"support","description":"Поддержать QUASAR Stars"},
  {"command":"lang","description":"Язык: /lang ru или /lang en"}
]}'; echo
curl -sS --max-time 30 "${TG}/setMyCommands" -H 'Content-Type: application/json' -d '{"language_code":"en","commands":[
  {"command":"start","description":"Welcome and command menu"},
  {"command":"about","description":"About QUASAR"},
  {"command":"help","description":"Help"},
  {"command":"status","description":"Bot status"},
  {"command":"id","description":"Show chat ID"},
  {"command":"contracts","description":"Contract addresses"},
  {"command":"pool","description":"Pool status"},
  {"command":"farm","description":"Farming status"},
  {"command":"stats","description":"Bot statistics"},
  {"command":"subscribe","description":"Daily digest subscription"},
  {"command":"support","description":"Support QUASAR with Stars"},
  {"command":"lang","description":"Language: /lang ru or /lang en"}
]}'; echo

echo "== getWebhookInfo =="
curl -sS --max-time 30 "${TG}/getWebhookInfo"; echo
echo "Готово. Откройте https://t.me/Quasar_2026_bot и отправьте /start"
