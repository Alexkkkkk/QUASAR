// Cloudflare Worker для @Quasar_2026_bot.
// Токен хранится в секретах воркера (BOT_TOKEN, WEBHOOK_SECRET), НЕ в коде.

const ANSWERS = {
  start: [
    '⚡️ QUASAR бот',
    '',
    'Я работаю на Cloudflare Workers через вебхук — без стороннего сервера.',
    '',
    'Команды:',
    '/start — это приветствие',
    '/about — о проекте QUASAR',
    '/help — справка',
    '/status — состояние бота',
    'Любой другой текст — автоответ-эхо.',
  ].join('\n'),

  about: [
    'QUASAR — предзапусковой прототип Jetton и DeFi для TON.',
    'Контракты написаны на Tolk и собираются Acton 1.2.1.',
    '',
    '⚠️ Проект не запущен в production и не проходил независимый аудит.',
    'Не отправляйте реальные средства.',
    '',
    'Репозиторий: https://github.com/Alexkkkkk/QUASAR',
  ].join('\n'),

  help: [
    '🆘 Справка',
    '',
    '/start — приветствие и список команд',
    '/about — о проекте QUASAR',
    '/help — эта справка',
    '/status — состояние бота',
    '',
    'На любое другое сообщение я отвечу эхом.',
  ].join('\n'),
};

export default {
  async fetch(request, env) {
    // GET — проверка живости воркера (без challenge-страниц).
    if (request.method === 'GET') return new Response('ok');

    if (request.method !== 'POST') return new Response('ok');

    // Проверка секретного заголовка Telegram.
    if (request.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) {
      return new Response('forbidden', { status: 403 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('ok');
    }

    const message = update.message;
    if (message) {
      const chatId = message.chat.id;
      const text = message.text || '';
      let reply;

      if (text === '/start') reply = ANSWERS.start;
      else if (text === '/about') reply = ANSWERS.about;
      else if (text === '/help') reply = ANSWERS.help;
      else if (text === '/status') {
        reply = [
          '🟢 Бот работает.',
          '',
          `Ваш chat id: ${chatId}`,
          'Хостинг: Cloudflare Workers (вебхук).',
          `Время на сервере: ${new Date().toISOString()}`,
        ].join('\n');
      } else {
        // Автоответ на любой не-командный текст.
        reply = `Вы написали: ${text || '(пустое сообщение)'}`;
      }

      await call(env.BOT_TOKEN, 'sendMessage', { chat_id: chatId, text: reply });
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
