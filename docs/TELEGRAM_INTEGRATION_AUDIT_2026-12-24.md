# Аудит Telegram-интеграции QUASAR — 2026-12-24

## Краткий вывод

В репозитории есть рабочая по структуре, покрытая тестами реализация Telegram-бота на Cloudflare Worker, Telegram Mini App на Cloudflare Pages и отдельный старый Telegram Serverless deployment path. Нельзя считать, что Telegram production runtime исправен только по наличию исходников: секреты и фактическое состояние webhook хранятся вне репозитория, поэтому этот аудит не выполнял live-запросы от имени бота и не подтверждает доступность @Quasar_2026_bot.

## Найденные проблемы

### 1. Два конкурирующих deployment path для одного @Quasar_2026_bot

- Cloudflare: `.github/workflows/worker-deploy.yml` → `worker/ci-deploy.sh` → Wrangler deploy → Telegram `setWebhook` на Worker URL.
- Telegram Serverless: `.github/workflows/bot-deploy.yml` → `npx tgcloud push` и `npx tgcloud migrate`; каталог `bot/tgcloud/handlers/message.js` содержит только `/start`, `/about` и echo для остальных сообщений.
- Оба README описывают свои платформы как текущий runtime того же `@Quasar_2026_bot`.

Это архитектурная неоднозначность и риск перезаписи/перехвата маршрутизации обновлений. Cloudflare path явно устанавливает webhook. Поведение `tgcloud push` и то, как он взаимодействует с webhook, нужно подтвердить у оператора/в документации платформы. До выбора единственного владельца runtime не запускать оба deployment workflow. Изменение workflow требует отдельного разрешения владельца по `AGENTS.md`.

### 2. Автоматический deploy удалял очередь Telegram updates

Оба Cloudflare setup script передавали `drop_pending_updates=true` в `setWebhook`. При обычном redeploy Telegram мог удалять ожидающие updates вместо их доставки боту. Исправление в этом PR: параметр удалён; поведение Telegram по умолчанию сохраняет очередь.

### 3. CI мог быть зелёным без работающего Telegram webhook

`worker/ci-deploy.sh` раньше завершался с кодом 0, если не было `CLOUDFLARE_API_TOKEN`; при отсутствии `BOT_TOKEN` мог задеплоить Worker, но пропустить Telegram setup. Теперь скрипт останавливается до сетевых действий, если отсутствует любой из трёх обязательных секретов: `CLOUDFLARE_API_TOKEN`, `BOT_TOKEN`, `WEBHOOK_SECRET`.

### 4. Telegram command menu не показывал доступные AI-команды

В help были заявлены `/ai`, `/image`, `/tts`, но команды не регистрировались через `setMyCommands`. Добавлены русские и английские описания в CI и ручной setup.

### 5. Legacy Serverless workflow маскирует ошибки миграции

В `.github/workflows/bot-deploy.yml` шаг `tgcloud migrate` имеет `continue-on-error: true`. Workflow может завершиться успешно, даже если миграция не применилась. Этот workflow не изменён: его назначение и статус нужно согласовать после выбора канонического runtime.

### 6. Повторная доставка Telegram update может повторить неидемпотентное действие

Webhook намеренно возвращает HTTP 500, если обработка update выбрасывает ошибку, чтобы Telegram повторил доставку. При этом обработчик не использует `update_id` для дедупликации. Конкретный сценарий: `/subscribe` сначала меняет KV-подписку, затем отправляет ответ; если отправка ответа завершается ошибкой, Telegram получает 500 и повторяет update. Повторный вызов `toggleSubscription` отменяет только что созданную подписку. Аналогичный класс риска есть у других действий с побочными эффектами, хотя успешные Stars-платежи отдельно дедуплицируются по charge ID.

Это подтверждённый дефект идемпотентности на уровне кода, но не live-инцидент. Простая отметка `update_id` в KV не гарантирует строгую атомарность при конкурентной доставке из-за eventual consistency KV. Исправление следует проектировать с явной семантикой повторов и тестами; не добавлять ложную гарантию exactly-once через обычный KV read/write.

## Что проверено

- Cloudflare Worker проверяет Telegram webhook secret header.
- Mini App AI API валидирует Telegram `initData`, ограничивает частоту запросов и разрешает только заданный origin.
- Mini App monitoring endpoint требует валидный `initData` и allowlist Telegram admin IDs; секреты Pages отдельно от Worker secrets.
- Worker test suite подменяет Telegram API/KV и не требует production credentials.
- Тесты Telegram setup теперь проверяют, что очередь updates не сбрасывается, команды `/ai`, `/image`, `/tts` опубликованы и обязательные secrets не дают ложный зелёный deploy.
- В существующих worker tests есть тест retryable HTTP 500 и отдельная дедупликация Stars charge, но нет теста повторной доставки одного `update_id` для toggle-команд.

## Что осталось подтвердить владельцу

1. Какой runtime является единственным каноническим для `@Quasar_2026_bot`: Cloudflare Worker или Telegram Serverless.
2. Что в Cloudflare Worker и Pages настроены необходимые secrets, без передачи их агенту: `BOT_TOKEN`, `WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN`, `BOT_STATUS_ADMIN_IDS`; при необходимости `TONCENTER_API_KEY` и `ADMIN_ID`.
3. В Mini App открыть Monitoring в Telegram и проверить `getMe`, webhook host, pending update count, last webhook error и Worker health.
4. В личном чате с ботом вручную проверить `/start`, `/help`, `/contracts`, `/pool`, `/farm`, `/ai`, `/image`, `/tts` (English), `/lang` и callback-кнопки.
5. Не запускать повторный deploy и не менять webhook до подтверждения канонической платформы.

## Границы

Ни один токен/секрет не читался, Telegram API от имени бота не вызывался, deploy не запускался, webhook не менялся, сообщения не отправлялись. Mainnet и on-chain состояние не затрагивались.
