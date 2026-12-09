# Запуск @Quasar_2026_bot на Cloudflare Workers (план Б)

Бесплатно, 24/7, без своего сервера. Токен бота нигде не коммитится.

## Шаги (10 минут)

1. Зарегистрируйтесь на https://workers.cloudflare.com (бесплатный план).
2. В дашборде: **Workers & Pages → Create → Create Worker** → имя `quasar-bot` → Deploy.
3. Нажмите **Edit code**, вставьте содержимое `bot-worker.js` из этой папки, **Deploy**.
4. Добавьте секреты: **Settings → Variables and Secrets → Add**:
   - `BOT_TOKEN` — HTTP API-токен бота из BotFather (значение не показываю — вставьте своё);
   - `WEBHOOK_SECRET` — любая придуманная строка, например из команды
     `openssl rand -hex 24` (она же понадобится на шаге 6).
5. Скопируйте адрес воркера — он вида `https://quasar-bot.<ваш-субдомен>.workers.dev`.
6. Поставьте вебхук одной командой (выполнить локально в терминале):

   ```bash
   curl "https://api.telegram.org/bot<ТОКЕН_БОТА>/setWebhook" \
     -d "url=https://quasar-bot.<ваш-субдомен>.workers.dev" \
     -d "secret_token=<WEBHOOK_SECRET>"
   ```

   Ответ должен быть `{"ok":true,...}`.

7. Откройте [@Quasar_2026_bot](https://t.me/Quasar_2026_bot) и отправьте `/start`.

## Настройка вебхука скриптом (вместо ручного curl)

```bash
cd worker
export BOT_TOKEN='токен из BotFather'
export WEBHOOK_URL='https://quasar-bot.<ваш-субдомен>.workers.dev'
export WEBHOOK_SECRET="$(openssl rand -hex 24)"
./configure-telegram.sh
```

Скрипт вызывает `setWebhook` с `url`, `secret_token` и
`drop_pending_updates=true` (очистка зависших апдейтов), затем `setMyCommands`
(`/start`, `/about`, `/help`, `/status`) и показывает `getWebhookInfo`.
Тот же `WEBHOOK_SECRET` положите в секрет воркера (шаг 4), иначе бот отвечает
`403 forbidden` на каждый апдейт.

## Проверка вебхука

```bash
curl "https://api.telegram.org/bot<ТОКЕН_БОТА>/getWebhookInfo"
```

В ответе `url` должен указывать на воркер, `last_error_message` — отсутствовать.

## Безопасность

- `BOT_TOKEN` и `WEBHOOK_SECRET` — только в секретах Worker'а (и позже в GitHub Secrets).
- Токен, опубликованный в чате, скомпрометирован: после настройки
  выполните `/revoke` в @BotFather и обновите `BOT_TOKEN` в секретах.
- Когда появится Telegram Serverless (BotFather → бот → Serverless → CLI Access),
  переезд занимает один шаг: `npx tgcloud push` из папки `bot/` (код уже в PR #447),
  после чего вебхук на Cloudflare можно удалить: `setWebhook` с пустым `url`.
