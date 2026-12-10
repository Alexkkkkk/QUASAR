# QUASAR Telegram Mini App

Клиентское Telegram Mini App для просмотра данных QUASAR в TON testnet. Использует Telegram WebApp JS API для контекста и темы, TON Connect для добровольного подключения/отключения кошелька, а для протокольных метрик выполняет только чтение getter-методов. Приватные ключи и seed-фразы не запрашиваются и не хранятся; запросы на подписание или отправку транзакций отсутствуют.

## Запуск

Команды ниже выполняются из корня репозитория:

```sh
npm --prefix telegram-mini-app ci
npm --prefix telegram-mini-app run dev -- --host 0.0.0.0 --port 3000 --strictPort
```

Проверки:

```sh
npm --prefix telegram-mini-app run typecheck
npm --prefix telegram-mini-app run build
```

## Публичный запуск

Для запуска из Telegram Mini App нужен публичный HTTPS URL. Manifest настроен на origin `https://quasar-mini-app.pages.dev`, а `iconUrl` указывает на PNG-иконку 180×180 на том же origin. Manifest должен открываться без авторизации и challenge.

После появления публичного URL настройте бота в BotFather и задайте ссылку Mini App как Web App/menu button URL. BotFather token не нужен клиенту и не должен попадать в этот проект. Telegram-контекст на клиенте используется только для оболочки и темы; `initDataUnsafe` намеренно не используется для идентификации или авторизации.

## Мониторинг бота

Системный мониторинг работает через Pages Function `/api/bot-status`; frontend не
обращается к Telegram Bot API напрямую. В Cloudflare Pages → Settings → Variables
and Secrets добавьте `BOT_TOKEN` и `BOT_STATUS_ADMIN_IDS` как Secrets отдельно для
Production и Preview. `BOT_STATUS_ADMIN_IDS` — запятая-разделённый список Telegram
user ID операторов (в личном чате с ботом их можно узнать командой `/id`). Можно
добавить `WORKER_HEALTH_URL`, если Worker health endpoint имеет другой адрес.
Cloudflare Pages project Secrets необходимо настроить отдельно от Worker Secrets;
GitHub deploy workflow их не переносит.

Endpoint принимает только свежий, проверенный HMAC `initData` от Telegram и только
от user ID из allowlist. Он не возвращает полный webhook URL; в каждом edge isolate
ограничены до 30 невалидных запросов в минуту на client IP и до шести запросов в
минуту на оператора. Mini App обновляет данные раз в минуту. Для локального
браузерного preview без Telegram `initData` endpoint ожидаемо ответит `401`; для
рабочего preview deployment также задайте Pages Secrets.

## Ограничения и безопасность

QUASAR не запущен в TON mainnet; интерфейс явно помечает testnet. Адреса контрактов и TonScan-ссылки взяты из testnet evidence в исходном репозитории. Браузер запрашивает один read-only snapshot у Pages Function; сервер выполняет `poolInfo` и `farmInfo` последовательно, кэширует ответ между запросами в одном edge location и отдаёт последний успешный снимок при временной ошибке RPC. Значения обновляются автоматически каждые 30 секунд. Для стабильной квоты в Cloudflare Pages → Settings → Variables and Secrets добавьте `TONCENTER_API_KEY` как Secret отдельно для Preview и Production; используйте ключ TON testnet. Без ключа действует общий лимит Toncenter для анонимных запросов. Ключ не помещать во frontend, Git или логи. Данные зависят от testnet и не являются аудитом или обещанием доходности. Проверьте адреса и сеть в TonScan перед использованием.

## Автодеплой

Публикация больше не ручная: `.github/workflows/mini-app-deploy.yml` собирает
приложение и выкладывает его на Cloudflare Pages (`quasar-mini-app`) при каждом
push в `telegram-mini-app/**`.

- push в `main` или ручной запуск (`workflow_dispatch`) → production, `https://quasar-mini-app.pages.dev`
- push в любую другую ветку → preview-деплой этой ветки

Нужны секреты репозитория: `CLOUDFLARE_API_TOKEN` (право Cloudflare Pages: Edit)
и `CLOUDFLARE_ACCOUNT_ID`. Значения в код не попадают. После деплоя workflow
проверяет, что живая страница отдаёт build stamp собранного коммита
(`<meta name="quasar-build" content="<short-sha>" />`).
