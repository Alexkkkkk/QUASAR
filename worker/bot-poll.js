#!/usr/bin/env node
// РЕЗЕРВНЫЙ РЕЖИМ: работает БЕЗ вебхука, без Cloudflare и без домена.
// Если Cloudflare-челлендж снять не получается — этот файл полностью обходит проблему:
// бот сам опрашивает Telegram (long polling), входящих HTTP-запросов не требуется.
//
// Запуск (нужен Node 18+):
//   BOT_TOKEN='123456:AA...' node bot-poll.js
//
// Требует постоянно работающую машину (ПК, сервер, Termux на телефоне, любой free-хост).
// Останавливается по Ctrl+C. Вебхук при старте удаляется автоматически,
// иначе getUpdates вернёт 409 Conflict.

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('Задайте переменную окружения BOT_TOKEN (из BotFather).');
  process.exit(1);
}

const API = `https://api.telegram.org/bot${token}`;

const COMMANDS_HELP = [
  '/start — приветствие',
  '/about — о проекте QUASAR',
  '/help — справка',
  '/status — состояние бота',
].join('\n');

const ANSWERS = {
  start: ['⚡️ QUASAR бот', '', 'Режим long polling — вебхук не используется.', '', 'Команды:', COMMANDS_HELP].join('\n'),
  about: [
    'QUASAR — предзапусковой прототип Jetton и DeFi для TON.',
    'Контракты написаны на Tolk и собираются Acton 1.2.1.',
    '',
    '⚠️ Проект не запущен в production и не проходил независимый аудит.',
    'Не отправляйте реальные средства.',
    '',
    'Репозиторий: https://github.com/Alexkkkkk/QUASAR',
  ].join('\n'),
  help: ['🆘 Справка', '', COMMANDS_HELP, '', 'На любое другое сообщение я отвечу эхом.'].join('\n'),
};

async function api(method, body) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  return res.json();
}

function parseCommand(text) {
  const t = String(text || '').trim();
  if (!t.startsWith('/')) return null;
  const parts = t.split(/\s+/);
  return { name: parts[0].slice(1).split('@')[0].toLowerCase(), payload: parts.slice(1).join(' ') };
}

function buildReply(message) {
  const cmd = parseCommand(message.text);
  if (!cmd) {
    const text = String(message.text || '').trim();
    return text ? `Вы написали: ${text}` : 'Пришлите текст — я умею отвечать только на текст.';
  }
  switch (cmd.name) {
    case 'start': return ANSWERS.start;
    case 'about': return ANSWERS.about;
    case 'help': return ANSWERS.help;
    case 'status':
      return ['🟢 Бот работает (long polling).', '', `Ваш chat id: ${message.chat.id}`, `Время: ${new Date().toISOString()}`].join('\n');
    default: return `Неизвестная команда /${cmd.name}.\n\n${COMMANDS_HELP}`;
  }
}

async function main() {
  const me = await api('getMe');
  if (!me.ok) {
    console.error('getMe не прошёл:', JSON.stringify(me));
    console.error('401 → токен отозван, возьмите новый в BotFather → /mybots → API Token → Revoke.');
    process.exit(1);
  }
  console.log(`Бот: @${me.result.username} (id ${me.result.id})`);

  const del = await api('deleteWebhook', { drop_pending_updates: false });
  console.log('deleteWebhook:', del.ok ? 'ok' : JSON.stringify(del));

  const cmds = await api('setMyCommands', {
    commands: [
      { command: 'start', description: 'Приветствие и список команд' },
      { command: 'about', description: 'О проекте QUASAR' },
      { command: 'help', description: 'Справка' },
      { command: 'status', description: 'Состояние бота' },
    ],
  });
  console.log('setMyCommands:', cmds.ok ? 'ok' : JSON.stringify(cmds));
  console.log('Слушаю сообщения (Ctrl+C — выход)...\n');

  let offset = 0;
  for (;;) {
    let data;
    try {
      data = await api('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'edited_message'] });
    } catch (e) {
      console.error('сеть:', String((e && e.message) || e), '— повтор через 3 с');
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    if (!data.ok) {
      console.error('getUpdates:', JSON.stringify(data));
      if (data.error_code === 409) {
        console.error('409 Conflict — где-то ещё стоит вебхук. Удалите его:');
        console.error(`  curl "https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=false"`);
      }
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }

    const updates = Array.isArray(data.result) ? data.result : [];
    for (const update of updates) {
      offset = update.update_id + 1;
      const message = update.message || update.edited_message;
      if (!message || !message.chat || message.chat.id === undefined) continue;
      const text = buildReply(message);
      const sent = await api('sendMessage', { chat_id: message.chat.id, text, disable_web_page_preview: true });
      console.log(
        `→ chat ${message.chat.id}: ${sent.ok ? 'отправлено' : 'ОШИБКА ' + JSON.stringify(sent)}`
      );
    }
  }
}

main().catch((e) => {
  console.error('fatal:', e);
  process.exit(1);
});
