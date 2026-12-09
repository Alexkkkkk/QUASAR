// Cloudflare Worker для @Quasar_2026_bot — версия 2 (исправленная).
// Секреты живут ТОЛЬКО в переменных воркера:
//   wrangler secret put BOT_TOKEN
//   wrangler secret put WEBHOOK_SECRET
// В коде токенов нет.

const COMMANDS_HELP = [
  '/start — приветствие',
  '/about — о проекте QUASAR',
  '/help — справка',
  '/status — состояние бота',
].join('\n');

const ANSWERS = {
  start: [
    '⚡️ QUASAR бот',
    '',
    'Я работаю на Cloudflare Workers через вебхук — без стороннего сервера.',
    '',
    'Команды:',
    COMMANDS_HELP,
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
    COMMANDS_HELP,
    '',
    'На любое другое сообщение я отвечу эхом.',
  ].join('\n'),
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

// Сравнение секрета без раннего выхода.
function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ИСПРАВЛЕНО: команда распознаётся и с суффиксом @botname, и с payload после пробела
// (/start@Quasar_2026_bot, /start ref123 — раньше не срабатывало вообще).
function parseCommand(text) {
  const t = String(text || '').trim();
  if (!t.startsWith('/')) return null;
  const parts = t.split(/\s+/);
  const name = parts[0].slice(1).split('@')[0].toLowerCase();
  return { name, payload: parts.slice(1).join(' ') };
}

function buildReply(message) {
  const chatId = message.chat.id;
  const cmd = parseCommand(message.text);

  if (!cmd) {
    const text = String(message.text || '').trim();
    return text
      ? `Вы написали: ${text}`
      : 'Вы прислали сообщение без текста — я умею отвечать только на текст.';
  }

  switch (cmd.name) {
    case 'start':
      return ANSWERS.start;
    case 'about':
      return ANSWERS.about;
    case 'help':
      return ANSWERS.help;
    case 'status':
      return [
        '🟢 Бот работает.',
        '',
        `Ваш chat id: ${chatId}`,
        'Хостинг: Cloudflare Workers (вебхук).',
        `Время на сервере: ${new Date().toISOString()}`,
      ].join('\n');
    default:
      return `Неизвестная команда /${cmd.name}.\n\n${COMMANDS_HELP}`;
  }
}

async function callTelegram(token, method, body) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return data;
    return { ok: res.ok, http_status: res.status };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // ИСПРАВЛЕНО: health-check отдаёт JSON с состоянием конфигурации —
    // видно, заданы ли секреты, при этом сами значения никогда не отдаются.
    if (request.method === 'GET' || request.method === 'HEAD') {
      return json({
        ok: true,
        service: 'quasar-bot',
        path: url.pathname,
        tokenConfigured: Boolean(env.BOT_TOKEN),
        webhookSecretConfigured: Boolean(env.WEBHOOK_SECRET),
        now: new Date().toISOString(),
      });
    }

    if (request.method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);

    // ИСПРАВЛЕНО: отсутствие секрета — явная ошибка, а не «тихий» 403.
    if (!env.WEBHOOK_SECRET) {
      return json({ ok: false, error: 'WEBHOOK_SECRET не задан в секретах воркера' }, 500);
    }
    const provided = request.headers.get('x-telegram-bot-api-secret-token') || '';
    if (!sameSecret(provided, env.WEBHOOK_SECRET)) {
      return new Response('forbidden', { status: 403 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      // 200: не заставляем Telegram повторять заведомо битый апдейт.
      return json({ ok: true, skipped: 'invalid json' });
    }
    if (!update || typeof update !== 'object') return json({ ok: true, skipped: 'empty update' });

    const message = update.message || update.edited_message;
    if (!message || !message.chat || message.chat.id === undefined) {
      return json({ ok: true, skipped: 'no message' });
    }

    if (!env.BOT_TOKEN) {
      return json({ ok: false, error: 'BOT_TOKEN не задан в секретах воркера' }, 500);
    }

    const reply = buildReply(message);
    const result = await callTelegram(env.BOT_TOKEN, 'sendMessage', {
      chat_id: message.chat.id,
      text: reply,
      disable_web_page_preview: true,
    });

    // ИСПРАВЛЕНО: раньше ошибка sendMessage (например 401 от Telegram)
    // молча проглатывалась и воркер отвечал "ok" — теперь причина видна.
    if (!result || result.ok !== true) {
      console.error('sendMessage failed:', JSON.stringify(result));
      return json({ ok: false, telegram: result }, 200);
    }

    return json({ ok: true, sent_to: message.chat.id });
  },
};
