# QUASAR Bot — @Quasar_2026_bot

Телеграм-бот проекта [QUASAR](https://github.com/Alexkkkkk/QUASAR), работающий на
**Telegram Serverless** — код исполняется на инфраструктуре Telegram, без своего
сервера. Документация платформы: https://core.telegram.org/bots/serverless

## Структура

```
tgcloud/
├── schema.js            # схема БД (SQLite, встроенная в платформу)
├── handlers/
│   └── message.js       # обработчик сообщений (/start, /about, эхо)
├── endpoints/           # HTTP-эндпоинты для Mini App (пусто)
├── tasks/               # фоновые задачи (пусто)
└── lib/                 # общие модули (пусто)
```

## Запуск (на своей машине)

Требуется Node.js 18+. Токены **никогда не коммитятся** — только переменные окружения.

```bash
cd bot

# 1. Установить зависимости (CLI ставится локально в проект)
npm install

# 2. Создать проект tgcloud из этого каталога, если ещё не создан
npx tgcloud init

# 3. Войти в систему — при запросе вставьте CLI Access Token
#    (BotFather → ваш бот → Serverless → CLI Access → Access token, формат app<id>:<secret>)
npx tgcloud login

# 4. Локальная проверка обработчика без деплоя
npx tgcloud run handlers/message '{ chat: { id: 12345 }, text: "/start" }'

# 5. Задеплоить код в облако Telegram
npx tgcloud push

# 6. Применить схему БД (создаст таблицу messages)
npx tgcloud migrate
```

> `push` не трогает базу данных — миграции всегда отдельно через `migrate`.
> Посмотреть план миграций без выполнения: `npx tgcloud migrate --dry-run`.

## CI/CD (GitHub Actions)

В CI вместо `login` используется переменная окружения `TGCLOUD_TOKEN`:

1. BotFather → ваш бот → **Serverless** → **CLI Access** → скопируйте Access token.
2. В настройках репозитория: **Settings → Secrets and variables → Actions → New repository secret**
   — имя `TGCLOUD_TOKEN`, значение — CLI Access Token.
3. Workflow `.github/workflows/bot-deploy.yml` (в корне репозитория) задеплоит бота
   автоматически при изменении файлов в `bot/tgcloud/` на `main`.

## Безопасность

- В коде нет ни одного токена — всё через `TGCLOUD_TOKEN` / `npx tgcloud login`.
- HTTP API-токен бота (формат `123456:AA...`) для Serverless не нужен и в этом
  каталоге не используется.
- Если токен случайно попал в открытый доступ — немедленно отзовите его
  (`/revoke` в @BotFather) и выпустите новый CLI Access Token.
