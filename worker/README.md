# QUASAR Telegram bot — Cloudflare Worker

Worker для @Quasar_2026_bot. Исходники не содержат bot/API keys; они задаются только через Cloudflare Worker Secrets и GitHub Actions Secrets.

## Что поддерживается

- /start с inline-меню; кнопки вызывают callback queries.
- /about, /help, /status (и /id), /contracts, /pool, /farm, /stats, /broadcast, /subscribe, /support, /lang ru|en, /ai, /image, /tts (English). Команды AI публикуются в подсказках Telegram.
- /pool и /farm вызывают poolInfo и farmInfo контракта QUASAR DeFi в TON testnet через POST /api/v2/runGetMethod; результаты кэшируются в KV на 60 секунд.
- KV-реестр пользователей, подсчёт сообщений/донатов, подписки на дайджесты и ограниченная по ADMIN_ID рассылка.
- Ежедневный дайджест в 06:00 UTC и почасовая проверка getter-ов (Cloudflare Cron Triggers).
- Донаты Telegram Stars через invoice на 50 Stars с проверкой payload/currency/amount и дедупликацией charge ID; BotFather inline mode для поиска адресов контрактов; RU/EN.
- Telegram webhook проходит через Durable Object TelegramUpdateCoordinator: атомарный receipt по update_id предотвращает повторную обработку уже завершённых обновлений; конкурентный дубль получает HTTP 503 для повторной доставки позже. Ошибка обработки освобождает receipt и возвращает HTTP 500. Обычный deploy/configure не включает drop_pending_updates.

QUASAR — предзапусковой прототип. Актуальные контракты не прошли независимый аудит, официальных mainnet deployment addresses нет. Worker использует только testnet адреса и не совершает транзакции.

## Локальная проверка

Node.js 22+:

```bash
node --check worker/entry.js
node --check worker/bot-worker.js
node --test tests/telegram_update_coordinator.test.mjs
node --test tests/worker-bot.test.mjs
```

Тесты подменяют Telegram API и хранилища; они не требуют секретов и не отправляют запросы в TON или Telegram.

## Настройка Cloudflare

В wrangler.toml указаны KV binding CACHE, Durable Object binding TELEGRAM_UPDATES, SQLite migration v1 и расписания Cron. Единственный источник истины для namespace ID — поле id у [[kv_namespaces]] в worker/wrangler.toml; в этом README ID намеренно не дублируется, чтобы копия не расходилась с конфигом. Убедитесь, что KV namespace существует в нужном Cloudflare account. При переносе в другой аккаунт замените id в wrangler.toml на namespace ID этого аккаунта.

Необходимые секреты Worker/GitHub:

- CLOUDFLARE_API_TOKEN — разрешение на deploy Workers и управление secrets;
- BOT_TOKEN — HTTP API token Telegram-бота;
- WEBHOOK_SECRET — случайное значение, согласованное с Telegram webhook;
- ADMIN_ID — Telegram chat ID администратора; без него /broadcast и admin alerts отключены;
- TONCENTER_API_KEY — рекомендуется для более высокой квоты;
- CLOUDFLARE_ACCOUNT_ID — опционально для workflow.

setup-ai-bot.sh записывает ADMIN_ID в секреты Worker для /broadcast и admin alerts, а BOT_STATUS_ADMIN_IDS — в секреты Pages для раздела мониторинга.

Не вставляйте значения секретов в git, issue или логи. Если token ранее публиковался, отзовите его в BotFather и выпустите новый до подключения к production bot.

## Deploy

CI workflow .github/workflows/worker-deploy.yml развёртывает Worker при изменениях в worker/** на main или при ручном запуске workflow. Настройка Telegram webhook и команд выполняется скриптом ci-deploy.sh.

Для ручного локального деплоя используется Wrangler, но перед этим проверьте account, KV binding, Durable Object migration и необходимые secrets. Не запускайте deployment до проверки владельцем. См. ci-deploy.sh и configure-telegram.sh.

Для inline-режима один раз настройте в @BotFather: /setinline → выбрать бота → указать placeholder, например «поиск контракта».

## Ограничения данных и гарантий доставки

Cloudflare KV обеспечивает eventual consistency, поэтому агрегированные счётчики сообщений/пользователей являются best-effort при конкурентных обновлениях. Листинги KV обрабатываются постранично. Команда /stats считает активных пользователей по lastSeen за скользящие 24 часа. Донаты Stars записываются отдельными ключами payment:<telegram_payment_charge_id>; при пустом реестре используется legacy-счётчик.

Durable Object атомарно резервирует Telegram update_id, удерживает незавершённую обработку и запоминает успешные receipts семь дней. Это снижает риск повторного исполнения при конкурентной/повторной доставке и после уже подтверждённой обработки. Это не exactly-once для внешних эффектов: если процесс завершится после успешного вызова Telegram API, но до сохранения completed receipt, повтор может снова выполнить внешний вызов. При зависании дольше 10 минут lease может быть перехвачен; такой сценарий также требует наблюдения. Для платёжных записей отдельный ключ charge ID остаётся дополнительной защитой. Внутренние счётчики на KV по-прежнему best-effort и не становятся атомарными благодаря Durable Object.

Worker хранит chat ID, язык и агрегированные счётчики для работы функций бота; содержимое сообщений не сохраняется. Telegram Stars amount задан константой STARS_AMOUNT в worker-коде. Getter-значения показываются как тестнет-данные и не являются обещанием доходности.
