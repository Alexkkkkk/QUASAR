// Cloudflare Worker for @Quasar_2026_bot. All credentials are Worker secrets.
const NETWORK = 'testnet';
const STARS_AMOUNT = 50;
const CACHE_TTL = 60;
const COMMANDS = [
  ['start', 'Открыть меню / Open menu'], ['about', 'О проекте / About QUASAR'],
  ['contracts', 'Адреса контрактов / Contract addresses'], ['pool', 'Данные пула / Pool data'],
  ['farm', 'Данные фарминга / Farm data'], ['stats', 'Статистика / Statistics'],
  ['subscribe', 'Дайджест / Daily digest'], ['support', 'Поддержать / Support'],
  ['lang', 'Язык / Language'], ['help', 'Справка / Help'], ['status', 'Состояние / Status'],
];
const CONTRACTS = [
  ['QuasarMasterCore', 'kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei', 'Jetton core'],
  ['QuasarWallet', 'kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe', 'Jetton wallet code'],
  ['QuasarDeFi', 'kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY', 'CPMM / farming'],
  ['QuasarAdminTimelock', 'kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae', 'Delayed admin calls'],
];
const TEXT = {
  ru: {
    menu: '⚡️ <b>QUASAR</b> — тестнет-бот', about: 'QUASAR — предзапусковой прототип Jetton и DeFi для TON. Проект не запущен в production, актуальная версия контрактов не проходила независимый аудит. Не отправляйте реальные средства.',
    help: 'Команды: /start, /about, /contracts, /pool, /farm, /stats, /subscribe, /support, /lang ru|en, /status. Данные блокчейна — только testnet.',
    unavailable: '⚠️ Не удалось получить данные TON testnet. Попробуйте позже.', subscribed: 'Вы подписаны на ежедневный дайджест. /subscribe ещё раз — отписаться.', unsubscribed: 'Подписка на дайджест отключена.', support: 'Поддержать разработку QUASAR', paid: 'Спасибо за поддержку QUASAR!',
    pool: '<b>Пул QSR/TON</b>', farm: '<b>Фарминг</b>', stats: '<b>Статистика</b>', status: '🟢 Бот работает.',
  },
  en: {
    menu: '⚡️ <b>QUASAR</b> — testnet bot', about: 'QUASAR is a pre-launch TON Jetton and DeFi prototype. It is not in production and the current contracts have not received an independent audit. Do not send real funds.',
    help: 'Commands: /start, /about, /contracts, /pool, /farm, /stats, /subscribe, /support, /lang ru|en, /status. Blockchain data is testnet-only.',
    unavailable: '⚠️ Could not retrieve TON testnet data. Please try again later.', subscribed: 'Daily digest subscription enabled. Send /subscribe again to unsubscribe.', unsubscribed: 'Daily digest subscription disabled.', support: 'Support QUASAR development', paid: 'Thank you for supporting QUASAR!',
    pool: '<b>QSR/TON pool</b>', farm: '<b>Farming</b>', stats: '<b>Statistics</b>', status: '🟢 Bot is running.',
  },
};
const t = (lang, key) => (TEXT[lang] || TEXT.ru)[key];
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const explorer = (address) => `https://testnet.tonscan.org/address/${encodeURIComponent(address)}`;
const inlineKeyboard = (lang) => ({ inline_keyboard: [
  [{ text: 'ℹ️ О проекте', callback_data: 'about' }, { text: '📜 Контракты', callback_data: 'contracts' }],
  [{ text: '💧 Пул', callback_data: 'pool' }, { text: '🌾 Фарминг', callback_data: 'farm' }],
  [{ text: '🟢 Статус', callback_data: 'status' }, { text: '🆘 Справка', callback_data: 'help' }],
  [{ text: '📢 Дайджест', callback_data: 'subscribe' }, { text: '⭐️ Поддержать', callback_data: 'support' }],
  [{ text: lang === 'en' ? '🇷🇺 Русский' : '🇬🇧 English', callback_data: `lang:${lang === 'en' ? 'ru' : 'en'}` }],
] });

export default {
  async fetch(request, env) {
    if (request.method === 'GET') return new Response('ok');
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
    if (!env.WEBHOOK_SECRET || request.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
    let update;
    try { update = await request.json(); } catch { return new Response('bad request', { status: 400 }); }
    try { await handleUpdate(update, env); } catch (error) { console.error('update processing failed', error?.message || 'unknown error'); }
    return new Response('ok');
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(controller.cron === '0 6 * * *' ? sendDigest(env) : monitor(env));
  },
};

async function handleUpdate(update, env) {
  if (update.pre_checkout_query) {
    await telegram(env, 'answerPreCheckoutQuery', { pre_checkout_query_id: update.pre_checkout_query.id, ok: true });
    return;
  }
  if (update.inline_query) return inlineQuery(update.inline_query, env);
  const callback = update.callback_query;
  if (callback) {
    await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id });
    const data = callback.data || '';
    const chatId = callback.message?.chat?.id;
    if (!chatId) return;
    const lang = await getLang(env, chatId);
    if (data.startsWith('lang:')) {
      const next = data.slice(5) === 'en' ? 'en' : 'ru';
      await env.CACHE?.put(`lang:${chatId}`, next);
      await editText(callback, t(next, 'menu'), inlineKeyboard(next), env);
      return;
    }
    if (data === 'subscribe') return toggleSubscription(chatId, env, true);
    if (data === 'support') return support(chatId, env, true);
    const text = await render(data, chatId, lang, env);
    if (text) await editText(callback, text, inlineKeyboard(lang), env);
    return;
  }
  const message = update.message;
  if (!message?.chat?.id) return;
  const chatId = message.chat.id;
  const lang = await getLang(env, chatId);
  await track(env, message);
  if (message.successful_payment) {
    await increment(env, 'donations:count');
    await increment(env, 'donations:stars', Number(message.successful_payment.total_amount) || STARS_AMOUNT);
    await telegram(env, 'sendMessage', { chat_id: chatId, text: t(lang, 'paid'), parse_mode: 'HTML' });
    return;
  }
  const text = (message.text || '').trim();
  const [rawCommand, ...args] = text.split(/\s+/);
  const command = rawCommand?.startsWith('/') ? rawCommand.slice(1).split('@')[0].toLowerCase() : '';
  if (command === 'lang') {
    const next = args[0] === 'en' ? 'en' : 'ru'; await env.CACHE?.put(`lang:${chatId}`, next);
    await send(env, chatId, t(next, 'menu'), inlineKeyboard(next)); return;
  }
  if (command === 'subscribe') return toggleSubscription(chatId, env, false);
  if (command === 'support') return support(chatId, env, false);
  const output = await render(command || (text === '/start' ? 'start' : ''), chatId, lang, env, args);
  if (output) { await send(env, chatId, output, command === 'start' ? inlineKeyboard(lang) : undefined); return; }
  if (command === 'broadcast') {
    if (!env.ADMIN_ID || String(chatId) !== String(env.ADMIN_ID)) return send(env, chatId, 'Доступ запрещён.');
    const announcement = text.replace(/^\/broadcast(?:@\S+)?\s*/, '').trim();
    return broadcast(env, chatId, announcement);
  }
  if (command) return send(env, chatId, t(lang, 'help'));
  await send(env, chatId, `Вы написали: ${esc(text || '(пустое сообщение)')}`, undefined, 'HTML');
}

async function render(command, chatId, lang, env) {
  if (command === 'start') return t(lang, 'menu');
  if (command === 'about') return `${t(lang, 'about')}\n\n<a href="https://github.com/Alexkkkkk/QUASAR">GitHub</a>`;
  if (command === 'help') return t(lang, 'help');
  if (command === 'contracts') return `<b>📜 ${lang === 'en' ? 'Contracts' : 'Контракты'} — TON testnet</b>\n\n${CONTRACTS.map(([name, address, role]) => `<b>${name}</b> — ${role}\n<code>${address}</code>\n<a href="${explorer(address)}">TonScan</a>`).join('\n\n')}`;
  if (command === 'pool') return (await getInfo(env, 'poolInfo', lang)) || t(lang, 'unavailable');
  if (command === 'farm') return (await getInfo(env, 'farmInfo', lang)) || t(lang, 'unavailable');
  if (command === 'status' || command === 'id') return `${t(lang, 'status')}\n\n${lang === 'en' ? 'Your chat id' : 'Ваш chat id'}: <code>${chatId}</code>\nUTC: ${new Date().toISOString()}`;
  if (command === 'stats') {
    const active = await activeUsers24h(env);
    const total = await env.CACHE?.get('messages:total') || '0';
    const users = await env.CACHE?.get('users:total') || '0';
    const donations = await env.CACHE?.get('donations:count') || '0';
    return lang === 'en' ? `${t(lang, 'stats')}\nActive users (24h): <b>${active}</b>\nUsers tracked: <b>${users}</b>\nMessages processed: <b>${total}</b>\nStars donations: <b>${donations}</b>` : `${t(lang, 'stats')}\nАктивны за 24 ч: <b>${active}</b>\nВсего пользователей: <b>${users}</b>\nОбработано сообщений: <b>${total}</b>\nДонатов Stars: <b>${donations}</b>`;
  }
  return null;
}

async function getInfo(env, method, lang) {
  const key = `getter:${method}`;
  try {
    const cached = await env.CACHE?.get(key, 'json');
    if (cached && cached.expiresAt > Date.now()) return formatGetter(method, cached.stack, lang, true);
    const url = new URL('https://testnet.toncenter.com/api/v2/runGetMethod');
    url.searchParams.set('address', CONTRACTS[2][1]); url.searchParams.set('method', method);
    const response = await fetch(url, { method: 'GET', headers: env.TONCENTER_API_KEY ? { 'X-API-Key': env.TONCENTER_API_KEY } : {} });
    if (!response.ok) throw new Error(`toncenter http ${response.status}`);
    const result = await response.json();
    if (!result.ok || result.result?.exit_code !== 0) throw new Error('getter failed');
    const stack = result.result.stack || [];
    const value = { stack, expiresAt: Date.now() + CACHE_TTL * 1000 };
    await env.CACHE?.put(key, JSON.stringify(value), { expirationTtl: CACHE_TTL });
    return formatGetter(method, stack, lang, false);
  } catch (error) { console.error('getter request failed', method, error?.message || ''); return null; }
}
function intFromStack(item) {
  const v = Array.isArray(item) ? item[1] : item?.value;
  if (typeof v === 'string') return BigInt(v.startsWith('0x') ? v : v);
  if (typeof v === 'number') return BigInt(Math.trunc(v));
  return 0n;
}
function formatUnits(value, decimals = 9) {
  const scale = 10n ** BigInt(decimals); const whole = value / scale; const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''}`;
}
function formatGetter(method, stack, lang, cached) {
  const vals = stack.map(intFromStack);
  const label = method === 'poolInfo' ? t(lang, 'pool') : t(lang, 'farm');
  const heading = `${label}${cached ? (lang === 'en' ? ' (cached, 60 s)' : ' (из кэша, 60 с)') : ''}`;
  if (method === 'poolInfo') return `${heading}\nTON reserve: <code>${formatUnits(vals[0] || 0n)}</code>\nQSR reserve: <code>${formatUnits(vals[1] || 0n)}</code>\nLP supply: <code>${formatUnits(vals[2] || 0n)}</code>`;
  return `${heading}\n${vals.map((v, i) => `${lang === 'en' ? 'Field' : 'Поле'} ${i + 1}: <code>${formatUnits(v)}</code> QSR (<code>${v}</code> raw)`).join('\n')}`;
}

async function toggleSubscription(chatId, env, edit) {
  if (!env.CACHE) return send(env, chatId, 'KV storage is not configured.');
  const key = `sub:${chatId}`; const exists = await env.CACHE.get(key);
  if (exists) { await env.CACHE.delete(key); return send(env, chatId, t(await getLang(env, chatId), 'unsubscribed')); }
  await env.CACHE.put(key, JSON.stringify({ chatId, createdAt: Date.now() }));
  await send(env, chatId, t(await getLang(env, chatId), 'subscribed'));
}
async function support(chatId, env) {
  return telegram(env, 'sendInvoice', { chat_id: chatId, title: 'QUASAR support', description: t(await getLang(env, chatId), 'support'), payload: 'quasar-support-v1', currency: 'XTR', prices: [{ label: 'Support', amount: STARS_AMOUNT }] });
}
async function sendDigest(env) {
  if (!env.CACHE) return;
  const keys = await env.CACHE.list({ prefix: 'sub:' });
  for (const item of keys.keys) {
    const chatId = Number(item.name.slice(4)); const lang = await getLang(env, chatId);
    const [pool, farm, stats] = await Promise.all([getInfo(env, 'poolInfo', lang), getInfo(env, 'farmInfo', lang), render('stats', chatId, lang, env)]);
    await send(env, chatId, `<b>QUASAR daily digest</b>\n${pool || t(lang, 'unavailable')}\n\n${farm || t(lang, 'unavailable')}\n\n${stats || ''}`);
  }
}
async function monitor(env) {
  if (!env.ADMIN_ID || !env.CACHE) return;
  const [pool, farm] = await Promise.all([getInfo(env, 'poolInfo', 'en'), getInfo(env, 'farmInfo', 'en')]);
  const current = pool && farm ? JSON.stringify([pool, farm]) : 'error';
  const old = await env.CACHE.get('monitor:last');
  if (old !== current) {
    await env.CACHE.put('monitor:last', current);
    const status = current === 'error' ? 'TONcenter getter failure or recovery' : 'On-chain pool/farm values changed';
    await send(env, Number(env.ADMIN_ID), `⚠️ <b>QUASAR monitor</b>\n${status}\n${current === 'error' ? '' : `${pool}\n\n${farm}`}`);
  }
}
async function track(env, message) {
  if (!env.CACHE) return;
  const chatId = message.chat.id; const key = `user:${chatId}`; const now = Date.now();
  const record = await env.CACHE.get(key, 'json');
  if (!record) await increment(env, 'users:total');
  await env.CACHE.put(key, JSON.stringify({ firstSeen: record?.firstSeen || now, lastSeen: now, messages: (record?.messages || 0) + 1 }));
  await increment(env, 'messages:total');
  await increment(env, `active:${new Date().toISOString().slice(0, 10)}`);
}
async function activeUsers24h(env) {
  if (!env.CACHE) return 0;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const listing = await env.CACHE.list({ prefix: 'user:' });
  let count = 0;
  for (const entry of listing.keys) {
    const record = await env.CACHE.get(entry.name, 'json');
    if (record?.lastSeen >= cutoff) count++;
  }
  return count;
}
async function increment(env, key, by = 1) {
  if (!env.CACHE) return;
  const n = Number(await env.CACHE.get(key) || 0) + by;
  const options = key.startsWith('active:') ? { expirationTtl: 172800 } : undefined;
  await env.CACHE.put(key, String(n), options);
}
async function broadcast(env, adminChat, text) {
  if (!text) return send(env, adminChat, 'Usage: /broadcast <announcement>');
  const entries = await env.CACHE.list({ prefix: 'user:' }); let sent = 0; let failed = 0;
  for (const entry of entries.keys) {
    const id = Number(entry.name.slice(5));
    try { await send(env, id, esc(text), undefined, 'HTML'); sent++; } catch { failed++; }
  }
  await send(env, adminChat, `Рассылка завершена. Отправлено: ${sent}, ошибок: ${failed}.`);
}
async function inlineQuery(query, env) {
  const needle = (query.query || '').toLowerCase().trim();
  const matches = CONTRACTS.filter(([name, address, role]) => !needle || `${name} ${address} ${role}`.toLowerCase().includes(needle)).slice(0, 10);
  const results = matches.map(([name, address, role]) => ({ type: 'article', id: name, title: name, description: `${role} · ${address}`, input_message_content: { message_text: `<b>${name}</b> — ${esc(role)}\n<code>${address}</code>\n<a href="${explorer(address)}">TonScan</a>`, parse_mode: 'HTML' }, url: explorer(address), hide_url: false }));
  return telegram(env, 'answerInlineQuery', { inline_query_id: query.id, results, cache_time: 30, is_personal: true });
}
async function send(env, chatId, text, replyMarkup, parseMode = 'HTML') {
  return telegram(env, 'sendMessage', { chat_id: chatId, text, parse_mode: parseMode, ...(replyMarkup ? { reply_markup: replyMarkup } : {}), disable_web_page_preview: true });
}
async function editText(callback, text, replyMarkup, env) {
  return telegram(env, 'editMessageText', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text, parse_mode: 'HTML', reply_markup: replyMarkup, disable_web_page_preview: true });
}
async function telegram(env, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Telegram API ${method}: ${response.status}`);
  const result = await response.json();
  if (!result.ok) throw new Error(`Telegram API ${method} returned ok=false`);
  return result;
}
async function getLang(env, chatId) { return (await env.CACHE?.get(`lang:${chatId}`)) === 'en' ? 'en' : 'ru'; }
