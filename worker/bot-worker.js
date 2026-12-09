// Cloudflare Worker для @Quasar_2026_bot — план Б, пока не доступен Telegram Serverless.
// Деплой: см. instructions в README рядом с этим файлом.
// Токен хранится в секрете Worker'а ( wrangler secret put BOT_TOKEN ), НЕ в коде.

const BOT_NAME = 'QUASAR';

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response('ok');
    if (request.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) {
      return new Response('forbidden', { status: 403 });
    }

    const update = await request.json();
    const message = update.message;
    if (message) {
      const chatId = message.chat.id;
      const text = message.text || '';

      if (text === '/start') {
        await call(env.BOT_TOKEN, 'sendMessage', {
          chat_id: chatId,
          text: [
            `⚡️ ${BOT_NAME} бот`,
            '',
            'Я работаю на Cloudflare Workers через вебхук — без стороннего сервера.',
            '',
            'Команды:',
            '/start — это приветствие',
            '/about — о проекте QUASAR',
            'Любой другой текст — эхо-ответ.',
          ].join('\n'),
        });
      } else if (text === '/about') {
        await call(env.BOT_TOKEN, 'sendMessage', {
          chat_id: chatId,
          text: [
            'QUASAR — предзапусковой прототип Jetton и DeFi для TON.',
            'Контракты написаны на Tolk и собираются Acton 1.2.1.',
            '',
            '⚠️ Проект не запущен в production и не проходил независимый аудит.',
            'Не отправляйте реальные средства.',
            '',
            'Репозиторий: https://github.com/Alexkkkkk/QUASAR',
          ].join('\n'),
        });
      } else {
        await call(env.BOT_TOKEN, 'sendMessage', {
          chat_id: chatId,
          text: `Вы написали: ${text || '(пустое сообщение)'}`,
        });
      }
    }
    return new Response('ok');
  },
};

async function call(token, method, body) {
  await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
