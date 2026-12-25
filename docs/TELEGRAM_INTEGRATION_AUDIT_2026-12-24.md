# Аудит Telegram-интеграции QUASAR — 2026-12-25

## Краткий вывод

В репозитории есть реализация Telegram-бота на Cloudflare Worker и Telegram Mini App на Cloudflare Pages. Старый Telegram Serverless deployment workflow удалён из основного дерева в PR #510; не следует описывать его как действующий конкурирующий deployment path. Наличие исходников и зелёного CI не подтверждает состояние production Worker или webhook: секреты и live-конфигурация находятся вне репозитория.

## Найденные проблемы и исправления

### 1. Очередь Telegram updates при настройке webhook

Ранее Cloudflare setup script передавал `drop_pending_updates=true` в `setWebhook`, что могло удалять ожидающие обновления при redeploy. В текущем PR параметр удалён из CI и ручного setup; обычная настройка больше не запрашивает очистку очереди.

### 2. CI мог быть зелёным без работающего Telegram webhook

Ранее `worker/ci-deploy.sh` мог завершаться успешно при отсутствии `CLOUDFLARE_API_TOKEN`, а при отсутствии `BOT_TOKEN` — пропускать настройку бота. Теперь скрипт завершается с ошибкой до сетевых действий, если отсутствует любой из обязательных секретов: `CLOUDFLARE_API_TOKEN`, `BOT_TOKEN`, `WEBHOOK_SECRET`.

### 3. Telegram command menu не показывал AI-команды

В меню Telegram не публиковались `/ai`, `/image`, `/tts`. Текущий PR добавляет русские и английские описания команд в CI и ручной setup. Это регистрация команд в меню, а не подтверждение live-доступности AI-функций.

### 4. Повторная доставка Telegram update и побочные эффекты

Webhook использует retryable HTTP 500 при ошибке обработчика. Без устойчивой дедупликации повторная доставка одного `update_id` могла повторить неидемпотентное действие: например, `/subscribe` мог изменить KV-подписку, затем не отправить ответ; Telegram повторил бы update, а повторный toggle мог отменить подписку.

Отдельный PR #512 предлагает Durable Object coordinator с атомарными receipts, обработкой конкурентных дублей и повтором после неуспешной обработки. Заявленная семантика — дедупликация завершённых update IDs с at-least-once retry, не exactly-once для внешних Telegram API effects. Сбой после успешного внешнего эффекта, но до записи completed receipt, может повторить эффект; lease в 10 минут также допускает повторное выполнение при длительном handler. Перед production rollout требуется проверка Durable Object binding и миграции в изолированной Cloudflare test environment.

### 5. Legacy Serverless deployment

PR #510 удалил legacy Telegram Serverless CI/CD workflow из основного дерева. Исторические исходники/документация Serverless могут оставаться в репозитории, но этот аудит не считает их активным deployment path и не предполагает, что они управляют live webhook.

## Что проверено статически

- Cloudflare Worker проверяет Telegram webhook secret header.
- Mini App AI API валидирует Telegram `initData`, ограничивает частоту запросов и разрешает заданный origin.
- Mini App monitoring endpoint требует валидный `initData` и allowlist Telegram admin IDs.
- Worker tests используют заглушки Telegram API/KV и не требуют production credentials.
- Тесты setup проверяют сохранение pending updates, публикацию команд `/ai`, `/image`, `/tts` и fail-closed preflight для обязательных secrets.
- PR #512 содержит отдельные тесты coordinator для конкурентных/завершённых дублей, retry после неуспешной обработки, retention и раннего recovery alarm.

## Что остаётся подтвердить владельцу перед rollout

1. Проверить, что Cloudflare Worker и Pages имеют необходимые secrets, не передавая их агенту: `BOT_TOKEN`, `WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN`, `BOT_STATUS_ADMIN_IDS`; при необходимости `TONCENTER_API_KEY` и `ADMIN_ID`.
2. В изолированной Cloudflare test environment проверить Durable Object SQLite migration и binding из PR #512.
3. В Telegram Mini App Monitoring проверить `getMe`, webhook host, pending update count, last webhook error и Worker health.
4. В личном чате вручную проверить `/start`, `/help`, `/contracts`, `/pool`, `/farm`, `/ai`, `/image`, `/tts` (English), `/lang` и callback-кнопки.
5. Не запускать production deploy и не менять live webhook до явного разрешения владельца и подтверждения test-environment проверки.

## Границы

Этот аудит не читает секреты, не вызывает Telegram API от имени бота, не запускает deploy, не меняет webhook и не отправляет сообщения. Mainnet и on-chain состояние не затрагиваются.
