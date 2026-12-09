# QUASAR Telegram bot — Cloudflare Worker

Webhook-бот статуса тестнет-деплоя QUASAR. Команды: `/start`, `/about`, `/help`, `/status`.

## Почему бот молчал
`workers.dev`-адрес отвечал `403` со страницы Cloudflare Challenge
(`cf-mitigated: challenge`): Telegram доставлял апдейты до своей инфраструктуры
(галочки в чате), но POST на вебхук отклонялся челленджем — до кода воркера
дело не доходило. Челлендж снимается в аккаунте Cloudflare (см. ниже);
проверка: `curl -i https://quasar-bot.dazed-march.workers.dev/health` → `HTTP 200` + `{"ok":true}`.

## Деплой воркера (ваш аккаунт Cloudflare)
```bash
cd worker
npx wrangler login          # claim аккаунта
npx wrangler deploy
npx wrangler secret put BOT_TOKEN        # токен из BotFather
npx wrangler secret put WEBHOOK_SECRET   # значение секрета из configure-telegram.sh
```
Важно: в настройках Cloudflare отключите Bot Fight Mode / правило,
вызывающее Managed Challenge для `*.workers.dev` (Security → Bots), иначе
Telegram снова получит 403.

## Настройка вебхука (можно из любой точки)
```bash
cd worker
export BOT_TOKEN='токен из BotFather'
export WEBHOOK_URL='https://quasar-bot.dazed-march.workers.dev'
export WEBHOOK_SECRET="$(openssl rand -hex 24)"
./configure-telegram.sh
# ЗНАЧЕНИЕ $WEBHOOK_SECRET повторно введите в `wrangler secret put WEBHOOK_SECRET`
```
`configure-telegram.sh` вызывает `setWebhook` с `url`, `secret_token` и
`drop_pending_updates=true` (очистка зависших апдейтов), затем `setMyCommands`
и показывает `getWebhookInfo`. Строка вида
`api.telegram.org/bot/setWebhook` без токена и секрета — нерабочая, не используйте её.

## Проверка
1. `curl -i https://quasar-bot.dazed-march.workers.dev/health` → 200 `{"ok":true}`.
2. Напишите боту `/start` в Telegram — должен ответить.
3. `getWebhookInfo`: `last_error_message` должен исчезнуть после первого успешного POST.
