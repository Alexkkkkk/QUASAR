// QUASAR Telegram bot worker (Cloudflare Workers).
// Security: every Telegram webhook call must carry X-Telegram-Bot-Api-Secret-Token
// equal to the WEBHOOK_SECRET configured via `wrangler secret put WEBHOOK_SECRET`.
// BOT_TOKEN is read from the secret store too; never hardcode either value.

const API = (token) => `https://api.telegram.org/bot${token}`;

async function send(token, chatId, text) {
  const res = await fetch(`${API(token)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  return res.json();
}

const ANSWERS = {
  start: `👋 <b>QUASAR bot</b>\n\nБот тестнет-статуса проекта QUASAR (TON).\nКоманды: /about /help /status`,
  about: `<b>QUASAR</b> — Jetton и DeFi прототип на TON (поколение Tolk/Acton).\n• Подтверждён в TON testnet: только QuasarMasterCore.\n• Wallet/DeFi/AdminTimelock — деплой-скрипты готовы, broadcast отдельно одобряется.\n• Репозиторий: github.com/Alexkkkkk/QUASAR`,
  help: `<b>Команды</b>\n/start — стартовое сообщение\n/about — о проекте\n/status — текущий статус testnet\n/help — эта справка`,
  status: `📡 <b>Статус QUASAR testnet</b>\n• Сеть: TON testnet\n• QuasarMasterCore: <code>kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei</code>\n• Полная репетиция on-chain: ожидает отдельно одобренного broadcast\n• Подробности: docs/RELEASE_GATES_STATUS.md`,
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'quasar-bot' });
    }
    if (request.method !== 'POST' || url.pathname !== '/webhook') {
      return new Response('not found', { status: 404 });
    }

    // 1. Secret check — reject anything Telegram itself would not send.
    const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    if (!env.WEBHOOK_SECRET || got !== env.WEBHOOK_SECRET) {
      return new Response('forbidden', { status: 403 });
    }

    // 2. Parse the update; always answer 200 so Telegram does not retry-storm.
    let update;
    try { update = await request.json(); } catch { return Response.json({ ok: true }); }
    try {
      const msg = update.message;
      if (msg?.text?.startsWith('/')) {
        const cmd = msg.text.slice(1).split(/[@\s]/)[0];
        const reply = ANSWERS[cmd] ?? 'Неизвестная команда. /help';
        await send(env.BOT_TOKEN, msg.chat.id, reply);
      }
    } catch (e) {
      console.error('update handling failed', e);
    }
    return Response.json({ ok: true });
  },
};
