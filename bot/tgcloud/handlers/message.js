// handlers/message.js — обработчик текстовых сообщений для бота QUASAR (@Quasar_2026_bot).
// Платформа Telegram Serverless вызывает default export с payload типа `message`.

import { api } from 'sdk';

export default async function (message, ctx) {
  const chatId = message.chat.id;
  const text = message.text ?? '';

  if (text === '/start') {
    await api.sendMessage({
      chat_id: chatId,
      text: [
        '⚡️ QUASAR бот на Telegram Serverless',
        '',
        'Я работаю напрямую на инфраструктуре Telegram — без стороннего сервера.',
        '',
        'Команды:',
        '/start — это приветствие',
        '/about — о проекте QUASAR',
        'Любой другой текст — эхо-ответ.',
      ].join('\n'),
    });
    return;
  }

  if (text === '/about') {
    await api.sendMessage({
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
    return;
  }

  await api.sendMessage({
    chat_id: chatId,
    text: `Вы написали: ${text || '(пустое сообщение)'}`,
  });
}
