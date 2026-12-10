// Cloudflare Worker for @Quasar_2026_bot. All credentials are Worker secrets.
const STARS_AMOUNT = 50;
const CACHE_TTL = 60;
const CONTRACTS = [
  [
    "QuasarMasterCore",
    "kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei",
    "Jetton core",
    "Ядро Jetton",
  ],
  [
    "QuasarWallet",
    "kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe",
    "Jetton wallet code",
    "Код кошелька Jetton",
  ],
  [
    "QuasarDeFi",
    "kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY",
    "CPMM / farming",
    "CPMM / фарминг",
  ],
  [
    "QuasarAdminTimelock",
    "kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae",
    "Delayed admin calls",
    "Отложенные admin-вызовы",
  ],
];
const TEXT = {
  ru: {
    menu: "⚡️ <b>QUASAR</b> — тестнет-бот",
    about:
      "QUASAR — предзапусковой прототип Jetton и DeFi для TON. Проект не запущен в production, актуальная версия контрактов не проходила независимый аудит. Не отправляйте реальные средства.",
    help: "Команды: /start, /about, /contracts, /pool, /farm, /stats, /subscribe, /support, /ai <вопрос>, /image <описание>, /tts <текст>, /lang ru|en, /status. Голосовые — распознаю, фото — опишу. Данные блокчейна — только testnet.",
    unavailable: "⚠️ Не удалось получить данные TON testnet. Попробуйте позже.",
    subscribed: "Вы подписаны на ежедневный дайджест. /subscribe ещё раз — отписаться.",
    unsubscribed: "Подписка на дайджест отключена.",
    support: "Поддержать разработку QUASAR",
    paid: "Спасибо за поддержку QUASAR!",
    pool: "<b>Пул QSR/TON</b>",
    farm: "<b>Фарминг</b>",
    stats: "<b>Статистика</b>",
    status: "🟢 Бот работает.",
  },
  en: {
    menu: "⚡️ <b>QUASAR</b> — testnet bot",
    about:
      "QUASAR is a pre-launch TON Jetton and DeFi prototype. It is not in production and the current contracts have not received an independent audit. Do not send real funds.",
    help: "Commands: /start, /about, /contracts, /pool, /farm, /stats, /subscribe, /support, /ai <question>, /image <prompt>, /tts <text>, /lang ru|en, /status. Voice notes get transcribed, photos get described. Blockchain data is testnet-only.",
    unavailable: "⚠️ Could not retrieve TON testnet data. Please try again later.",
    subscribed: "Daily digest subscription enabled. Send /subscribe again to unsubscribe.",
    unsubscribed: "Daily digest subscription disabled.",
    support: "Support QUASAR development",
    paid: "Thank you for supporting QUASAR!",
    pool: "<b>QSR/TON pool</b>",
    farm: "<b>Farming</b>",
    stats: "<b>Statistics</b>",
    status: "🟢 Bot is running.",
  },
};
const t = (lang, key) => (TEXT[lang] || TEXT.ru)[key];
const esc = (s) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const explorer = (address) => `https://testnet.tonscan.org/address/${encodeURIComponent(address)}`;
const inlineKeyboard = (lang) => ({
  inline_keyboard: [
    [
      { text: lang === "en" ? "ℹ️ About" : "ℹ️ О проекте", callback_data: "about" },
      { text: lang === "en" ? "📜 Contracts" : "📜 Контракты", callback_data: "contracts" },
    ],
    [
      { text: lang === "en" ? "💧 Pool" : "💧 Пул", callback_data: "pool" },
      { text: lang === "en" ? "🌾 Farming" : "🌾 Фарминг", callback_data: "farm" },
    ],
    [
      { text: lang === "en" ? "🟢 Status" : "🟢 Статус", callback_data: "status" },
      { text: lang === "en" ? "🆘 Help" : "🆘 Справка", callback_data: "help" },
    ],
    [
      { text: lang === "en" ? "📢 Digest" : "📢 Дайджест", callback_data: "subscribe" },
      { text: lang === "en" ? "⭐️ Support" : "⭐️ Поддержать", callback_data: "support" },
    ],
    [
      {
        text: lang === "en" ? "🇷🇺 Русский" : "🇬🇧 English",
        callback_data: `lang:${lang === "en" ? "ru" : "en"}`,
      },
    ],
  ],
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return apiRoute(request, env, url.pathname);
    if (request.method === "GET") return new Response("ok");
    if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
    if (
      !env.WEBHOOK_SECRET ||
      request.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET
    )
      return new Response("forbidden", { status: 403 });
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("bad request", { status: 400 });
    }
    try {
      await handleUpdate(update, env);
    } catch (error) {
      console.error("update processing failed", error?.message || "unknown error");
      return new Response("processing failed", { status: 500 });
    }
    return new Response("ok");
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(controller.cron === "0 6 * * *" ? sendDigest(env) : monitor(env));
  },
};

async function handleUpdate(update, env) {
  if (update.pre_checkout_query) {
    const query = update.pre_checkout_query;
    const valid = isValidStarsInvoice(query);
    await telegram(env, "answerPreCheckoutQuery", {
      pre_checkout_query_id: query.id,
      ok: valid,
      ...(!valid
        ? {
            error_message:
              "This invoice is invalid or has changed. Please start again with /support.",
          }
        : {}),
    });
    return;
  }
  if (update.inline_query) return inlineQuery(update.inline_query, env);
  const callback = update.callback_query;
  if (callback) {
    await telegram(env, "answerCallbackQuery", { callback_query_id: callback.id });
    const data = callback.data || "";
    const chatId = callback.message?.chat?.id;
    if (!chatId) return;
    const lang = await getLang(env, chatId);
    if (data.startsWith("lang:")) {
      const next = data.slice(5) === "en" ? "en" : "ru";
      await env.CACHE?.put(`lang:${chatId}`, next);
      await editText(callback, t(next, "menu"), inlineKeyboard(next), env);
      return;
    }
    if (data === "subscribe") return toggleSubscription(chatId, env);
    if (data === "support") return support(chatId, env);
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
    const payment = message.successful_payment;
    if (!isValidStarsInvoice(payment) || !payment.telegram_payment_charge_id) {
      console.error("invalid successful Stars payment ignored");
      return;
    }
    const receiptKey = `payment:${payment.telegram_payment_charge_id}`;
    const alreadyProcessed = await env.CACHE?.get(receiptKey);
    if (!alreadyProcessed) {
      await env.CACHE?.put(
        receiptKey,
        JSON.stringify({ amount: payment.total_amount, processedAt: Date.now() }),
      );
      await increment(env, "donations:count");
      await increment(env, "donations:stars", payment.total_amount);
    }
    await telegram(env, "sendMessage", {
      chat_id: chatId,
      text: t(lang, "paid"),
      parse_mode: "HTML",
    });
    return;
  }
  const text = (message.text || "").trim();
  const [rawCommand, ...args] = text.split(/\s+/);
  const command = rawCommand?.startsWith("/")
    ? rawCommand.slice(1).split("@")[0].toLowerCase()
    : "";
  if (command === "lang") {
    const next = args[0] === "en" ? "en" : "ru";
    await env.CACHE?.put(`lang:${chatId}`, next);
    await send(env, chatId, t(next, "menu"), inlineKeyboard(next));
    return;
  }
  if (command === "subscribe") return toggleSubscription(chatId, env);
  if (command === "support") return support(chatId, env);
  if (command === "ai" || command === "ask") return aiChatCommand(env, chatId, args.join(" "), lang);
  if (command === "image" || command === "draw") return aiImageCommand(env, chatId, args.join(" "), lang);
  if (command === "tts" || command === "voice") return aiTtsCommand(env, chatId, args.join(" "), lang);
  if (message.voice || message.audio) return aiTranscribe(env, message, lang);
  if (message.photo) return aiVisionMessage(env, message, lang);
  const output = await render(
    command || (text === "/start" ? "start" : ""),
    chatId,
    lang,
    env,
    args,
  );
  if (output) {
    await send(env, chatId, output, command === "start" ? inlineKeyboard(lang) : undefined);
    return;
  }
  if (command === "broadcast") {
    if (!env.ADMIN_ID || String(chatId) !== String(env.ADMIN_ID))
      return send(env, chatId, lang === "en" ? "Access denied." : "Доступ запрещён.");
    const announcement = text.replace(/^\/broadcast(?:@\S+)?\s*/, "").trim();
    return broadcast(env, chatId, announcement, lang);
  }
  if (command) return send(env, chatId, t(lang, "help"));
  await send(
    env,
    chatId,
    `${lang === "en" ? "You wrote" : "Вы написали"}: ${esc(text || "(empty message)")}`,
    undefined,
    "HTML",
  );
}

async function render(command, chatId, lang, env) {
  if (command === "start") return t(lang, "menu");
  if (command === "about")
    return `${t(lang, "about")}\n\n<a href="https://github.com/Alexkkkkk/QUASAR">GitHub</a>`;
  if (command === "help") return t(lang, "help");
  if (command === "contracts")
    return `<b>📜 ${lang === "en" ? "Contracts" : "Контракты"} — TON testnet</b>\n\n${CONTRACTS.map(
      ([name, address, role, ruRole]) => {
        return `<b>${name}</b> — ${lang === "en" ? role : ruRole}\n<code>${address}</code>\n<a href="${explorer(address)}">TonScan</a>`;
      },
    ).join("\n\n")}`;
  if (command === "pool") return (await getInfo(env, "poolInfo", lang)) || t(lang, "unavailable");
  if (command === "farm") return (await getInfo(env, "farmInfo", lang)) || t(lang, "unavailable");
  if (command === "status" || command === "id")
    return `${t(lang, "status")}\n\n${lang === "en" ? "Your chat id" : "Ваш chat id"}: <code>${chatId}</code>\nUTC: ${new Date().toISOString()}`;
  if (command === "stats") {
    const active = await activeUsers24h(env);
    const total = (await env.CACHE?.get("messages:total")) || "0";
    const users = (await env.CACHE?.get("users:total")) || "0";
    const donations = (await env.CACHE?.get("donations:count")) || "0";
    return lang === "en"
      ? `${t(lang, "stats")}\nActive users (24h): <b>${active}</b>\nUsers tracked: <b>${users}</b>\nMessages processed: <b>${total}</b>\nStars donations: <b>${donations}</b>`
      : `${t(lang, "stats")}\nАктивны за 24 ч: <b>${active}</b>\nВсего пользователей: <b>${users}</b>\nОбработано сообщений: <b>${total}</b>\nДонатов Stars: <b>${donations}</b>`;
  }
  return null;
}

async function getInfo(env, method, lang) {
  const key = `getter:${method}`;
  try {
    const cached = await env.CACHE?.get(key, "json");
    if (cached && cached.expiresAt > Date.now())
      return formatGetter(method, cached.stack, lang, true);
    const response = await fetch("https://testnet.toncenter.com/api/v2/runGetMethod", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(env.TONCENTER_API_KEY ? { "X-API-Key": env.TONCENTER_API_KEY } : {}),
      },
      body: JSON.stringify({ address: CONTRACTS[2][1], method, stack: [] }),
    });
    if (!response.ok) throw new Error(`toncenter http ${response.status}`);
    const result = await response.json();
    if (!result.ok || result.result?.exit_code !== 0) throw new Error("getter failed");
    const stack = result.result.stack || [];
    const expectedItems = method === "poolInfo" ? 3 : 6;
    if (stack.length !== expectedItems)
      throw new Error(`${method} returned ${stack.length} stack items; expected ${expectedItems}`);
    const value = { stack, expiresAt: Date.now() + CACHE_TTL * 1000 };
    await env.CACHE?.put(key, JSON.stringify(value), { expirationTtl: CACHE_TTL });
    return formatGetter(method, stack, lang, false);
  } catch (error) {
    console.error("getter request failed", method, error?.message || "");
    return null;
  }
}
function intFromStack(item) {
  const v = Array.isArray(item) && item[0] === "num" ? item[1] : undefined;
  if (typeof v !== "string" && typeof v !== "number")
    throw new Error("getter stack contains a non-numeric item");
  return BigInt(v);
}
function formatUnits(value, decimals = 9) {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""}`;
}
function formatGetter(method, stack, lang, cached) {
  const vals = stack.map(intFromStack);
  const label = method === "poolInfo" ? t(lang, "pool") : t(lang, "farm");
  const heading = `${label}${cached ? (lang === "en" ? " (cached, 60 s)" : " (из кэша, 60 с)") : ""}`;
  if (method === "poolInfo")
    return `${heading}\n${lang === "en" ? "LP supply" : "Выпуск LP"}: <code>${formatUnits(vals[0] || 0n)}</code>\n${lang === "en" ? "TON reserve" : "Резерв TON"}: <code>${formatUnits(vals[1] || 0n)}</code>\n${lang === "en" ? "QSR reserve" : "Резерв QSR"}: <code>${formatUnits(vals[2] || 0n)}</code>`;
  const date = (seconds) => {
    const value = Number(seconds);
    return Number.isSafeInteger(value) && value > 0
      ? new Date(value * 1000).toISOString()
      : lang === "en"
        ? "not set"
        : "не задано";
  };
  const labels =
    lang === "en"
      ? [
          "LP staked",
          "Reward rate",
          "Last update",
          "Accrued reward per LP",
          "Farm start",
          "Farm end",
        ]
      : [
          "В стейке LP",
          "Скорость наград",
          "Обновлено",
          "Накопленная награда на LP",
          "Начало фарминга",
          "Конец фарминга",
        ];
  return `${heading}\n${labels[0]}: <code>${formatUnits(vals[0] || 0n)}</code> (${vals[0] || 0n} raw)\n${labels[1]}: <code>${formatUnits(vals[1] || 0n)}</code> QSR/s (${vals[1] || 0n} raw)\n${labels[2]}: <code>${esc(date(vals[2] || 0n))}</code> (${vals[2] || 0n} Unix)\n${labels[3]}: <code>${formatUnits(vals[3] || 0n)}</code> QSR/LP (${vals[3] || 0n} raw, scale 1e9)\n${labels[4]}: <code>${esc(date(vals[4] || 0n))}</code> (${vals[4] || 0n} Unix)\n${labels[5]}: <code>${esc(date(vals[5] || 0n))}</code> (${vals[5] || 0n} Unix)`;
}

function isValidStarsInvoice(payment) {
  return (
    payment?.invoice_payload === "quasar-support-v1" &&
    payment?.currency === "XTR" &&
    Number(payment?.total_amount) === STARS_AMOUNT
  );
}

async function toggleSubscription(chatId, env) {
  if (!env.CACHE) return send(env, chatId, "KV storage is not configured.");
  const key = `sub:${chatId}`;
  const exists = await env.CACHE.get(key);
  if (exists) {
    await env.CACHE.delete(key);
    return send(env, chatId, t(await getLang(env, chatId), "unsubscribed"));
  }
  await env.CACHE.put(key, JSON.stringify({ chatId, createdAt: Date.now() }));
  await send(env, chatId, t(await getLang(env, chatId), "subscribed"));
}
async function support(chatId, env) {
  const lang = await getLang(env, chatId);
  return telegram(env, "sendInvoice", {
    chat_id: chatId,
    title: lang === "en" ? "QUASAR support" : "Поддержка QUASAR",
    description: t(lang, "support"),
    payload: "quasar-support-v1",
    currency: "XTR",
    prices: [{ label: lang === "en" ? "Support" : "Поддержка", amount: STARS_AMOUNT }],
  });
}
async function sendDigest(env) {
  if (!env.CACHE) return;
  const keys = await listAllKeys(env, "sub:");
  if (!keys.length) return;
  await getInfo(env, "poolInfo", "en");
  if (!env.TONCENTER_API_KEY) await new Promise((resolve) => setTimeout(resolve, 1100));
  await getInfo(env, "farmInfo", "en");
  const poolRaw = await env.CACHE.get("getter:poolInfo", "json");
  const farmRaw = await env.CACHE.get("getter:farmInfo", "json");
  const stats = {
    ru: await render("stats", 0, "ru", env),
    en: await render("stats", 0, "en", env),
  };
  for (const item of keys) {
    const chatId = Number(item.name.slice(4));
    const lang = await getLang(env, chatId);
    const pool =
      poolRaw?.expiresAt > Date.now()
        ? formatGetter("poolInfo", poolRaw.stack, lang, false)
        : t(lang, "unavailable");
    const farm =
      farmRaw?.expiresAt > Date.now()
        ? formatGetter("farmInfo", farmRaw.stack, lang, false)
        : t(lang, "unavailable");
    try {
      await send(
        env,
        chatId,
        `<b>${lang === "en" ? "QUASAR daily digest" : "Ежедневный дайджест QUASAR"}</b>\n${pool}\n\n${farm}\n\n${stats[lang] || ""}`,
      );
    } catch {
      console.warn("digest delivery failed");
    }
  }
}
async function monitor(env) {
  if (!env.ADMIN_ID || !env.CACHE) return;
  const pool = await getInfo(env, "poolInfo", "en");
  if (!env.TONCENTER_API_KEY) await new Promise((resolve) => setTimeout(resolve, 1100));
  const farm = await getInfo(env, "farmInfo", "en");
  const current = pool && farm ? JSON.stringify([pool, farm]) : "error";
  const old = await env.CACHE.get("monitor:last");
  if (old !== current) {
    await env.CACHE.put("monitor:last", current);
    const status =
      current === "error"
        ? "TONcenter getter failure"
        : old === "error"
          ? "TONcenter recovered; getters are responding again"
          : "On-chain pool/farm values changed";
    await send(
      env,
      Number(env.ADMIN_ID),
      `⚠️ <b>QUASAR monitor</b>\n${status}\n${current === "error" ? "" : `${pool}\n\n${farm}`}`,
    );
  }
}
async function track(env, message) {
  if (!env.CACHE) return;
  const chatId = message.chat.id;
  const key = `user:${chatId}`;
  const now = Date.now();
  const record = await env.CACHE.get(key, "json");
  if (!record) await increment(env, "users:total");
  await env.CACHE.put(
    key,
    JSON.stringify({
      firstSeen: record?.firstSeen || now,
      lastSeen: now,
      messages: (record?.messages || 0) + 1,
    }),
  );
  await increment(env, "messages:total");
  await increment(env, `active:${new Date().toISOString().slice(0, 10)}`);
}
async function activeUsers24h(env) {
  if (!env.CACHE) return 0;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const listing = await listAllKeys(env, "user:");
  let count = 0;
  for (const key of listing) {
    const record = await env.CACHE.get(key.name, "json");
    if (record?.lastSeen >= cutoff) count++;
  }
  return count;
}
async function listAllKeys(env, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await env.CACHE.list({ prefix, ...(cursor ? { cursor } : {}) });
    keys.push(...page.keys);
    cursor = page.list_complete === false ? page.cursor : undefined;
  } while (cursor);
  return keys;
}
async function increment(env, key, by = 1) {
  if (!env.CACHE) return;
  const n = Number((await env.CACHE.get(key)) || 0) + by;
  const options = key.startsWith("active:") ? { expirationTtl: 172800 } : undefined;
  await env.CACHE.put(key, String(n), options);
}
async function broadcast(env, adminChat, text, lang) {
  if (!text)
    return send(
      env,
      adminChat,
      lang === "en"
        ? "Usage: /broadcast <announcement>"
        : "Использование: /broadcast <текст объявления>",
    );
  const entries = await listAllKeys(env, "user:");
  let sent = 0;
  let failed = 0;
  for (const entry of entries) {
    const id = Number(entry.name.slice(5));
    try {
      await send(env, id, esc(text), undefined, "HTML");
      sent++;
    } catch {
      failed++;
    }
  }
  await send(
    env,
    adminChat,
    lang === "en"
      ? `Broadcast finished. Sent: ${sent}; failures: ${failed}.`
      : `Рассылка завершена. Отправлено: ${sent}, ошибок: ${failed}.`,
  );
}
async function inlineQuery(query, env) {
  const lang = query.from?.id ? await getLang(env, query.from.id) : "ru";
  const needle = (query.query || "").toLowerCase().trim();
  const matches = CONTRACTS.filter(
    ([name, address, role, ruRole]) =>
      !needle || `${name} ${address} ${role} ${ruRole}`.toLowerCase().includes(needle),
  ).slice(0, 10);
  const results = matches.map(([name, address, role, ruRole]) => {
    const localizedRole = lang === "en" ? role : ruRole;
    return {
      type: "article",
      id: name,
      title: name,
      description: `${localizedRole} · ${address}`,
      input_message_content: {
        message_text: `<b>${name}</b> — ${esc(localizedRole)}\n<code>${address}</code>\n<a href="${explorer(address)}">TonScan</a>`,
        parse_mode: "HTML",
      },
      url: explorer(address),
      hide_url: false,
    };
  });
  return telegram(env, "answerInlineQuery", {
    inline_query_id: query.id,
    results,
    cache_time: 30,
    is_personal: true,
  });
}
async function send(env, chatId, text, replyMarkup, parseMode = "HTML") {
  return telegram(env, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: parseMode,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    disable_web_page_preview: true,
  });
}
async function editText(callback, text, replyMarkup, env) {
  return telegram(env, "editMessageText", {
    chat_id: callback.message.chat.id,
    message_id: callback.message.message_id,
    text,
    parse_mode: "HTML",
    reply_markup: replyMarkup,
    disable_web_page_preview: true,
  });
}
async function telegram(env, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Telegram API ${method}: ${response.status}`);
  const result = await response.json();
  if (!result.ok) throw new Error(`Telegram API ${method} returned ok=false`);
  return result;
}
async function getLang(env, chatId) {
  return (await env.CACHE?.get(`lang:${chatId}`)) === "en" ? "en" : "ru";
}

// ---------------------------------------------------------------------------
// AI layers (Cloudflare Workers AI): LLM chat, image gen, STT, TTS, vision
// ---------------------------------------------------------------------------
const AI_MODELS = {
  chat: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  image: "@cf/black-forest-labs/flux-1-schnell",
  stt: "@cf/openai/whisper",
  tts: "@cf/microsoft/melotts",
  vision: "@cf/meta/llama-3.2-11b-vision-instruct",
};

const AI_SYSTEM =
  "Ты — QUASAR AI, встроенный ассистент DeFi-протокола QUASAR (TON, testnet). " +
  "Отвечай кратко и по делу, дружелюбно, на языке пользователя. " +
  "Помни: проект на testnet и не проходил аудит — предупреждай об этом, когда речь идёт о деньгах или транзакциях.";

const CORS_HEADERS = {
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

function jsonResponse(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "access-control-allow-origin": origin, ...CORS_HEADERS },
  });
}

async function apiRoute(request, env, path) {
  const origin = request.headers.get("origin") || "";
  const respond = (data, status = 200) => jsonResponse(data, status, origin || "*");
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: { "access-control-allow-origin": origin || "*", ...CORS_HEADERS } });
  if (!env.AI) return respond({ error: "Workers AI binding (env.AI) is not configured" }, 503);
  if (origin) {
    const allowed = String(env.ALLOWED_ORIGINS || "https://quasar-mini-app.pages.dev")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const ok = allowed.some((item) => origin === item || origin.endsWith(".pages.dev"));
    if (!ok) return respond({ error: "origin not allowed" }, 403);
  }
  if (request.method === "GET" && (path === "/api/health" || path === "/api/ai/models"))
    return respond({ ok: true, ai: true, models: AI_MODELS });
  if (request.method !== "POST") return respond({ error: "method not allowed" }, 405);
  let body;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "invalid JSON body" }, 400);
  }
  try {
    if (path === "/api/ai/chat") return respond(await aiChatApi(body, env));
    if (path === "/api/ai/image") return respond(await aiImageApi(body, env));
    if (path === "/api/ai/tts") return respond(await aiTtsApi(body, env));
    if (path === "/api/ai/vision") return respond(await aiVisionApi(body, env));
    return respond({ error: "not found" }, 404);
  } catch (error) {
    console.error("ai api failed", error?.message || error);
    return respond({ error: String(error?.message || "ai request failed") }, 500);
  }
}

async function llm(env, messages, maxTokens = 1024) {
  const result = await env.AI.run(AI_MODELS.chat, { messages, max_tokens: maxTokens });
  return String(result?.response || result?.result?.response || "").trim();
}

async function aiChatApi(body, env) {
  const prompt = String(body?.prompt ?? body?.message ?? "").trim();
  if (!prompt) return { error: "prompt is required" };
  const history = Array.isArray(body?.messages)
    ? body.messages.filter(
        (m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string",
      )
    : [];
  const messages = [
    { role: "system", content: AI_SYSTEM },
    ...history.slice(-10),
    { role: "user", content: prompt },
  ];
  return { reply: await llm(env, messages) };
}

async function aiImageApi(body, env) {
  const prompt = String(body?.prompt || "").trim();
  if (!prompt) return { error: "prompt is required" };
  const result = await env.AI.run(AI_MODELS.image, { prompt: prompt.slice(0, 900), steps: 4 });
  const b64 = result?.image;
  if (!b64) return { error: "model returned no image" };
  return { image: `data:image/jpeg;base64,${b64}` };
}

async function aiTtsApi(body, env) {
  const text = String(body?.text || "").trim();
  if (!text) return { error: "text is required" };
  const result = await env.AI.run(AI_MODELS.tts, { text: text.slice(0, 900), lang: "en" });
  const b64 = result?.audio;
  if (!b64) return { error: "model returned no audio" };
  return { audio: `data:audio/mpeg;base64,${b64}` };
}

async function aiVisionApi(body, env) {
  const imageUrl = String(body?.image_url || "").trim();
  if (!imageUrl) return { error: "image_url is required" };
  const bytes = await fetchImageBytes(imageUrl);
  const result = await env.AI.run(AI_MODELS.vision, {
    messages: [
      {
        role: "user",
        content: { image: Array.from(bytes), prompt: "Опиши кратко, что изображено на картинке." },
      },
    ],
    max_tokens: 512,
  });
  return { reply: String(result?.response || "").trim() };
}

async function fetchImageBytes(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("invalid image_url");
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("only http(s) image_url supported");
  const response = await fetch(parsed, { headers: { "user-agent": "quasar-ai-vision" } });
  if (!response.ok) throw new Error(`image fetch http ${response.status}`);
  const type = response.headers.get("content-type") || "";
  if (!type.startsWith("image/")) throw new Error(`not an image: ${type}`);
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.length > 4_000_000) throw new Error("image too large (max 4 MB)");
  return buffer;
}

async function aiChatCommand(env, chatId, prompt, lang) {
  if (!prompt)
    return send(
      env,
      chatId,
      lang === "en" ? "Usage: <code>/ai &lt;question&gt;</code>" : "Использование: <code>/ai &lt;вопрос&gt;</code>",
    );
  const key = `aihist:${chatId}`;
  const history = (await env.CACHE?.get(key, "json")) || [];
  const messages = [
    { role: "system", content: AI_SYSTEM },
    ...history.slice(-8),
    { role: "user", content: prompt },
  ];
  let reply;
  try {
    reply = await llm(env, messages);
  } catch (error) {
    return send(env, chatId, `⚠️ AI: ${esc(String(error?.message || "unavailable"))}`);
  }
  history.push({ role: "user", content: prompt }, { role: "assistant", content: reply });
  await env.CACHE?.put(key, JSON.stringify(history.slice(-10)), { expirationTtl: 86400 });
  return send(env, chatId, esc(reply));
}

async function aiImageCommand(env, chatId, prompt, lang) {
  if (!prompt)
    return send(
      env,
      chatId,
      lang === "en" ? "Usage: <code>/image &lt;prompt&gt;</code>" : "Использование: <code>/image &lt;описание&gt;</code>",
    );
  const notice = await send(env, chatId, lang === "en" ? "🎨 Generating image…" : "🎨 Генерирую изображение…");
  try {
    const result = await env.AI.run(AI_MODELS.image, { prompt: prompt.slice(0, 900), steps: 4 });
    if (!result?.image) throw new Error("model returned no image");
    const bytes = Uint8Array.from(atob(result.image), (ch) => ch.charCodeAt(0));
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", `🎨 ${esc(prompt.slice(0, 180))}`);
    form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "quasar-ai.jpg");
    const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`, {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw new Error(`sendPhoto http ${response.status}`);
  } catch (error) {
    await send(
      env,
      chatId,
      `⚠️ ${lang === "en" ? "Image generation failed" : "Не удалось создать изображение"}: ${esc(String(error?.message || ""))}`,
    );
  }
  if (notice?.result?.message_id)
    await telegram(env, "deleteMessage", { chat_id: chatId, message_id: notice.result.message_id }).catch(() => {});
}

async function aiTtsCommand(env, chatId, text, lang) {
  if (!text)
    return send(
      env,
      chatId,
      lang === "en" ? "Usage: <code>/tts &lt;text&gt;</code>" : "Использование: <code>/tts &lt;текст&gt;</code>",
    );
  try {
    const result = await env.AI.run(AI_MODELS.tts, { text: text.slice(0, 900), lang: "en" });
    if (!result?.audio) throw new Error("model returned no audio");
    const bytes = Uint8Array.from(atob(result.audio), (ch) => ch.charCodeAt(0));
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("title", "QUASAR AI · TTS");
    form.append("audio", new Blob([bytes], { type: "audio/mpeg" }), "quasar-tts.mp3");
    const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendAudio`, {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw new Error(`sendAudio http ${response.status}`);
  } catch (error) {
    await send(env, chatId, `⚠️ TTS: ${esc(String(error?.message || ""))}`);
  }
}

async function aiTranscribe(env, message, lang) {
  const chatId = message.chat.id;
  const file = message.voice || message.audio;
  if (!file?.file_id) return;
  try {
    const info = await telegram(env, "getFile", { file_id: file.file_id });
    const response = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${info.result.file_path}`);
    if (!response.ok) throw new Error(`file download http ${response.status}`);
    const audio = new Uint8Array(await response.arrayBuffer());
    if (audio.length > 20_000_000) throw new Error("audio too large (max 20 MB)");
    const result = await env.AI.run(AI_MODELS.stt, { audio });
    const text = String(result?.text || "").trim();
    await send(
      env,
      chatId,
      text ? `🎙 ${esc(text)}` : lang === "en" ? "🤷 Could not transcribe this recording." : "🤷 Не удалось распознать речь.",
    );
  } catch (error) {
    await send(env, chatId, `⚠️ STT: ${esc(String(error?.message || ""))}`);
  }
}

async function aiVisionMessage(env, message, lang) {
  const chatId = message.chat.id;
  const photos = message.photo || [];
  const largest = photos[photos.length - 1];
  if (!largest?.file_id) return;
  try {
    const info = await telegram(env, "getFile", { file_id: largest.file_id });
    const response = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${info.result.file_path}`);
    if (!response.ok) throw new Error(`file download http ${response.status}`);
    const image = new Uint8Array(await response.arrayBuffer());
    const result = await env.AI.run(AI_MODELS.vision, {
      messages: [
        { role: "user", content: { image: Array.from(image), prompt: "Опиши кратко, что изображено на картинке." } },
      ],
      max_tokens: 512,
    });
    const reply = String(result?.response || "").trim();
    await send(
      env,
      chatId,
      reply ? `👁 ${esc(reply)}` : lang === "en" ? "🤷 Could not describe this photo." : "🤷 Не удалось описать фото.",
    );
  } catch (error) {
    await send(env, chatId, `⚠️ Vision: ${esc(String(error?.message || ""))}`);
  }
}
