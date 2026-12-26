# QUASAR Telegram bot — Cloudflare Worker

Worker для `@Quasar_2026_bot`. Исходники не содержат bot/API keys; они задаются только через Cloudflare Worker Secrets и GitHub Actions Secrets.

## Что поддерживается

- `/start` с inline-меню; кнопки вызывают callback queries.
- `/about`, `/help`, `/status` (и `/id`), `/contracts`, `/pool`, `/farm`, `/stats`, `/broadcast`, `/subscribe`, `/support`, `/lang ru|en`, `/ai`, `/image`, `/tts` (English). Команды AI публикуются в подсказках Telegram.
- `/pool` и `/farm` вызывают `poolInfo` и `farmInfo` контракта QUASAR DeFi в TON testnet через документированный `POST /api/v2/runGetMethod`; результаты кэшируются в KV на 60 секунд. Порядок полей следует ABI: `poolInfo` = LP supply, TON reserve, QSR reserve; `farmInfo` = stake, reward rate, timestamps, accumulated reward per LP. `/contracts` выводит четыре адреса из констант `CONTRACTS` в `bot-worker.js` и ссылки TonScan; бот не читает `website/deployment.json`.
- KV-реестр пользователей, подсчёт сообщений/донатов, подписки на дайджесты и ограниченная по `ADMIN_ID` рассылка.
- Единый контур Telegram-сообщества: `/growth`, `/invite`, `/content`, `/question`, `/publish`, `/cancelcontent`; события `chat_member` + `message.new_chat_members` объединяются с дедупликацией приветствий и уточнением источника приглашения. AI-контент остаётся черновиком до команды администратора `/publish`.
- Ежедневный дайджест в 06:00 UTC и почасовая проверка getter-ов (Cloudflare Cron Triggers).
- Донаты Telegram Stars через invoice на 50 Stars с проверкой payload/currency/amount и дедупликацией charge ID; BotFather inline mode для поиска адресов контрактов; RU/EN, включая подсказки команд и inline-ответы.
- При временной ошибке обработки webhook возвращается HTTP 500, чтобы Telegram повторил доставку обновления; успешная обработка отвечает HTTP 200. Обычный deploy/configure не включает `drop_pending_updates`, поэтому ожидающие обновления Telegram не удаляются при ротации Worker.

QUASAR — предзапусковой прототип. Актуальные контракты не прошли независимый аудит, официальных mainnet deployment addresses нет. Worker использует только testnet адреса и не совершает транзакции.

## Локальная проверка

Node.js 22+:

```bash
node --check bot-worker.js
cd ..
node --test tests/worker-bot.test.mjs
```

Тесты подменяют Telegram API и KV; они не требуют секретов и не отправляют запросы в TON или Telegram. Для проверки настоящего Worker entrypoint, SQLite Durable Object migration/binding и дедупликации в локальном workerd запустите `bash worker/test-durable-object-local.sh` из корня репозитория. Скрипт использует только локальную среду, временный `.dev.vars` и не обращается к Cloudflare или Telegram. Этот runtime smoke test также выполняется отдельной job в GitHub Actions.

## Настройка Cloudflare

В `wrangler.toml` указаны KV binding `CACHE` и расписания Cron. Единственный источник истины для namespace ID — поле `id` у `[[kv_namespaces]]` в `worker/wrangler.toml`; в этом README ID намеренно не дублируется, чтобы копия не расходилась с конфигом (соответствие проверяет `tests/worker_kv_binding.test.mjs`). Убедитесь, что namespace существует в нужном Cloudflare account. При переносе в другой аккаунт замените `id` в `wrangler.toml` на namespace ID этого аккаунта.

Необходимые секреты Worker/GitHub:

- `CLOUDFLARE_API_TOKEN` — разрешение на deploy Workers и управление secrets;
- `BOT_TOKEN` — HTTP API token Telegram-бота;
- `WEBHOOK_SECRET` — случайное значение, согласованное с Telegram webhook;
- `ADMIN_ID` — Telegram chat ID администратора; без него `/broadcast` и admin alerts отключены;
- `TONCENTER_API_KEY` — рекомендуется для более высокой квоты; без ключа публичный API ограничен 1 запросом/с.
- `CLOUDFLARE_ACCOUNT_ID` — опционально для workflow, если аккаунт не определяется автоматически.

`setup-ai-bot.sh` записывает `ADMIN_ID` в секреты Worker для `/broadcast` и admin alerts, а `BOT_STATUS_ADMIN_IDS` — в секреты Pages для раздела мониторинга.

Не вставляйте значения секретов в git, issue или логи. Если token ранее публиковался, отзовите его в BotFather и выпустите новый до подключения к production bot.

## Deploy

CI workflow `.github/workflows/worker-deploy.yml` развёртывает Worker при изменениях в `worker/**` на `main` или при ручном запуске workflow. Настройка Telegram webhook и команд выполняется скриптом `ci-deploy.sh`. Автоматический webhook включает `message`, `callback_query`, `inline_query`, `pre_checkout_query` и `chat_member`; последний необходим для надёжного учёта вступлений/выходов и атрибуции invite-ссылок.

Для ручного локального деплоя используется Wrangler, но перед этим проверьте account, KV binding и необходимые secrets. Не запускайте deployment до проверки владельцем. См. `ci-deploy.sh` и `configure-telegram.sh`.

Для inline-режима один раз настройте в `@BotFather`: `/setinline` → выбрать бота → указать placeholder, например `поиск контракта`.

## Ограничения данных

Cloudflare KV обеспечивает eventual consistency, поэтому агрегированные счётчики сообщений/пользователей являются best-effort при конкурентных обновлениях. Листинги KV обрабатываются постранично. Команда `/stats` считает активных пользователей по `lastSeen` за скользящие 24 часа. Донаты Stars не используют пару read-modify-write: каждый платёж пишется отдельным ключом `payment:<telegram_payment_charge_id>`, поэтому повторная доставка того же update не может увеличить итог, а `/stats` выводит число донатов и сумму Stars из этих записей (при пустом реестре — из старых счётчиков `donations:count` / `donations:stars`). Worker хранит chat ID, язык и агрегированные счётчики для работы функций бота; содержимое сообщений не сохраняется. Telegram Stars amount задан константой `STARS_AMOUNT` в worker-коде. Getter-значения показываются как тестнет-данные и не являются обещанием доходности.
