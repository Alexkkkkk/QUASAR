#!/usr/bin/env bash
# Настройка Telegram для @Quasar_2026_bot — версия 2.
#   Шаг 0: getMe            — проверка, что токен живой (fail fast)
#   Шаг 1: health-check     — проверка, что воркер не за Cloudflare-челленджем
#   Шаг 2: setWebhook       — url + secret_token + drop_pending_updates
#   Шаг 3: setMyCommands    — /start /about /help /status
#   Шаг 4: getWebhookInfo   — контроль: url задан, last_error_message пуст
#
# Запуск:
#   export BOT_TOKEN='123456:AA...'
#   export WEBHOOK_URL='https://quasar-bot.dazed-march.workers.dev/webhook'
#   export WEBHOOK_SECRET='та же строка, что в wrangler secret put WEBHOOK_SECRET'
#   ./configure-telegram.sh
#
# Ничего не хранит и не пишет на диск. Код возврата 0 = всё ок.

set -uo pipefail

: "${BOT_TOKEN:?экспортируйте BOT_TOKEN (BotFather → /mybots → API Token)}"
: "${WEBHOOK_URL:?экспортируйте WEBHOOK_URL — полный адрес воркера, например https://quasar-bot.<sub>.workers.dev/webhook}"
: "${WEBHOOK_SECRET:?экспортируйте WEBHOOK_SECRET (openssl rand -hex 24) — тот же, что в секретах воркера}"

fail() { printf '\n❌ %s\n' "$1" >&2; exit 1; }
ok()   { printf '✅ %s\n' "$1"; }

command -v curl >/dev/null 2>&1 || fail 'нет curl'

api() {
  local method="$1"; shift
  curl -sS --max-time 30 "https://api.telegram.org/bot${BOT_TOKEN}/${method}" "$@"
}

# Проверка ответа Bot API: ищем "ok":true, иначе печатаем тело и выходим.
expect_ok() {
  local label="$1" body="$2"
  if printf '%s' "$body" | grep -q '"ok":true'; then
    ok "$label"
  else
    printf '%s\n' "$body" >&2
    fail "$label — Bot API вернул ошибку (см. тело выше)"
  fi
}

echo '== Шаг 0. getMe (проверка токена) =='
ME=$(api getMe) || fail 'getMe: сеть недоступна'
if ! printf '%s' "$ME" | grep -q '"ok":true'; then
  printf '%s\n' "$ME" >&2
  cat >&2 <<'HINT'

Подсказка по коду ошибки:
  401 Unauthorized → токен отозван/неверный. BotFather → /mybots → ваш бот
                     → API Token → Revoke current token → скопировать новый.
  404 Not Found    → в токене опечатка (лишний символ, обрезанная строка).
HINT
  exit 1
fi
BOT_USERNAME=$(printf '%s' "$ME" | sed -n 's/.*"username":"\([^"]*\)".*/\1/p')
ok "токен живой, бот: @${BOT_USERNAME:-?}"

case "$WEBHOOK_URL" in
  https://*) : ;;
  *) fail 'WEBHOOK_URL должен начинаться с https:// — Telegram не принимает http' ;;
esac
if [ "${#WEBHOOK_SECRET}" -lt 16 ]; then
  fail 'WEBHOOK_SECRET короче 16 символов — возьмите openssl rand -hex 24'
fi

echo
echo '== Шаг 1. health-check воркера (не должно быть Cloudflare challenge) =='
BASE_URL="${WEBHOOK_URL%/}"
HEALTH_URL="${BASE_URL}"
case "$HEALTH_URL" in
  */webhook) HEALTH_URL="${HEALTH_URL%/webhook}" ;;
esac

HC_HEADERS=$(curl -sS -o /dev/null -D - --max-time 20 "$HEALTH_URL" 2>&1 || true)
HC_CODE=$(printf '%s' "$HC_HEADERS" | sed -n 's#^HTTP/[0-9.]* \([0-9]\{3\}\).*#\1#p' | tail -1)
if printf '%s' "$HC_HEADERS" | grep -qi 'cf-mitigated:'; then
  echo "   ⚠️  Cloudflare вернул challenge (HTTP ${HC_CODE:-?}, cf-mitigated)."
  echo '   Telegram такой ответ пройти не сможет — апдейты не дойдут до кода.'
  echo '   Сначала снимите challenge:'
  echo '     Cloudflare Dashboard → Security → Bots → Bot Fight Mode = OFF'
  echo '     Security → WAF → Custom rules → правило с Managed Challenge для *.workers.dev — Disabled'
  echo '     либо привяжите Custom Domain: Workers & Pages → ваш воркер → Settings → Domains & Routes → Add → Custom Domain'
  fail 'воркер закрыт челленджем — setWebhook делать бессмысленно'
elif [ "${HC_CODE:-0}" = "200" ]; then
  ok "воркер отвечает HTTP 200 на ${HEALTH_URL}"
else
  echo "   ⚠️  воркер ответил HTTP ${HC_CODE:-нет ответа}. Ожидался 200."
  echo '   Проверьте: воркер задеплоен под этим именем? адрес скопирован верно?'
  fail 'воркер недоступен'
fi

echo
echo '== Шаг 2. setWebhook (url + secret_token + drop_pending_updates) =='
RESP=$(api setWebhook \
  --data-urlencode "url=${WEBHOOK_URL}" \
  --data-urlencode "secret_token=${WEBHOOK_SECRET}" \
  -d "drop_pending_updates=true" \
  -d "max_connections=40" \
  -d 'allowed_updates=["message","edited_message"]')
expect_ok 'setWebhook' "$RESP"

echo
echo '== Шаг 3. setMyCommands =='
RESP=$(api setMyCommands -H 'Content-Type: application/json' -d '{
  "commands": [
    {"command": "start",  "description": "Приветствие и список команд"},
    {"command": "about",  "description": "О проекте QUASAR"},
    {"command": "help",   "description": "Справка"},
    {"command": "status", "description": "Состояние бота"}
  ]
}')
expect_ok 'setMyCommands' "$RESP"

echo
echo '== Шаг 4. getWebhookInfo (контроль) =='
sleep 2
INFO=$(api getWebhookInfo)
printf '%s\n' "$INFO"

printf '%s' "$INFO" | grep -q '"url":""' && fail 'вебхук не установился: url пустой'
if printf '%s' "$INFO" | grep -q '"last_error_message"'; then
  echo
  echo '⚠️  Есть last_error_message — Telegram не смог доставить апдейт.'
  echo '   pending_update_count > 0 при пустом last_error_message — нормально, апдейты уйдут при следующем сообщении.'
fi

echo
ok "готово. Вебхук: ${WEBHOOK_URL}"
echo "Секрет вебхука в воркере должен совпадать с WEBHOOK_SECRET (тот же, что вы только что передали)."
echo "Теперь откройте @${BOT_USERNAME:-ваш_бот} и отправьте /start."
