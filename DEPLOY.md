# Развёртывание Telegram-бота QUASAR

Два независимых варианта запуска — используйте один из них (или оба, они не конфликтуют).

## Вариант A — Cloudflare Workers (worker/bot-worker.js), полный функционал

Полный функционал репозитория: `/start /about /help /status /id /contracts /pool /farm
/stats /broadcast /subscribe /support /lang`, inline-режим, Telegram Stars, ежедневный
дайджест (06:00 UTC), почасовой монитор getter-ов, KV-кэш и статистика.

```bash
# 1. Переменные окружения
export CLOUDFLARE_API_TOKEN=...      # Edit Cloudflare Workers
export CLOUDFLARE_ACCOUNT_ID=...
export BOT_TOKEN=...                 # из BotFather
export WEBHOOK_SECRET=$(openssl rand -hex 24)
export ADMIN_ID=123456789            # ваш chat id (команда /id в боте)

# 2. KV namespace (один раз; id уже вписан в worker/wrangler.toml)
curl -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  -H "Content-Type: application/json" -d '{"title":"quasar-bot-cache"}' \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/storage/kv/namespaces"

# 3. Деплой воркера
cd worker
npx wrangler@3 deploy                      # Cron: 0 6 * * * (дайджест), 15 * * * * (мониторинг)
printf '%s' "$WEBHOOK_SECRET" | npx wrangler@3 secret put WEBHOOK_SECRET
# остальные секреты (при необходимости):
#   npx wrangler@3 secret put BOT_TOKEN
#   npx wrangler@3 secret put ADMIN_ID
#   npx wrangler@3 secret put TONCENTER_API_KEY

# 4. Вебхук и меню команд Telegram
cd ..
BOT_TOKEN=$BOT_TOKEN \
WEBHOOK_URL=https://quasar-bot.<subdomain>.workers.dev \
WEBHOOK_SECRET=$WEBHOOK_SECRET \
bash worker/configure-telegram.sh
```

Локальная проверка: `node --check worker/bot-worker.js && node --test tests/worker-bot.test.mjs`
(12 тестов подменяют Telegram API и KV, секреты не нужны).

## Вариант B — Telegram Serverless (bot/tgcloud), облегчённый эхо-бот

```bash
cd bot
npm install
npx tgcloud init          # создать проект tgcloud из каталога
npx tgcloud login         # вставить CLI Access Token из BotFather
npx tgcloud run handlers/message '{ chat: { id: 12345 }, text: "/start" }'  # локальный прогон
npx tgcloud push          # деплой на инфраструктуру Telegram
npx tgcloud migrate       # применить схему БД (таблица messages)
```

CI: `.github/workflows/bot-deploy.yml` — секрет `TGCLOUD_TOKEN`;
`.github/workflows/worker-deploy.yml` — секреты `CLOUDFLARE_API_TOKEN`, `BOT_TOKEN`, `WEBHOOK_SECRET`.

## После деплоя (один раз в BotFather)
- `/setinline` → бот → placeholder «поиск контракта» (для inline-поиска адресов).
- `/setcommands` не обязателен: `configure-telegram.sh` ставит меню команд через API.
