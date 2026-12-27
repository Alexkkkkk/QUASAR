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
    help: "Команды: /start, /about, /help, /status, /contracts, /pool, /farm, /stats, /subscribe, /support, /growth, /invite <кампания>, /content <тема>, /question <тема>, /publish, /cancelcontent, /ai <вопрос>, /image <описание>, /tts <text>, /lang ru|en. Инструменты роста доступны администраторам группы. Голосовые — распознаю, фото — опишу. Данные блокчейна — только testnet.",
    unavailable: "⚠️ Не удалось получить данные TON testnet. Попробуйте позже.",
    subscribed: "Вы подписаны на ежедневный дайджест. /subscribe ещё раз — отписаться.",
    unsubscribed: "Подписка на дайджест отключена.",
    support: "Поддержать разработку QUASAR",
    paid: "Спасибо за поддержку QUASAR!",
    pool: "<b>Пул QSR/TON</b>",
    farm: "<b>Фарминг</b>",
    stats: "<b>Статистика</b>",
    status: "🟢 Бот работает.",
    aiUsage:
      "🤖 Спросите AI: /ai <вопрос> — или просто напишите вопрос обычным сообщением. Ассистент работает на Workers AI и отвечает кратко.",
    aiError: "🤖 AI-слой сейчас недоступен. Попробуйте позже или напишите /help.",
  },
  en: {
    menu: "⚡️ <b>QUASAR</b> — testnet bot",
    about:
      "QUASAR is a pre-launch TON Jetton and DeFi prototype. It is not in production and the current contracts have not received an independent audit. Do not send real funds.",
    help: "Commands: /start, /about, /help, /status, /contracts, /pool, /farm, /stats, /subscribe, /support, /growth, /invite <campaign>, /content <topic>, /question <topic>, /publish, /cancelcontent, /ai <question>, /image <prompt>, /tts <text>, /lang ru|en. Growth tools are available to group admins. Voice notes get transcribed, photos get described. Blockchain data is testnet-only.",
    unavailable: "⚠️ Could not retrieve TON testnet data. Please try again later.",
    subscribed: "Daily digest subscription enabled. Send /subscribe again to unsubscribe.",
    unsubscribed: "Daily digest subscription disabled.",
    support: "Support QUASAR development",
    paid: "Thank you for supporting QUASAR!",
    pool: "<b>QSR/TON pool</b>",
    farm: "<b>Farming</b>",
    stats: "<b>Statistics</b>",
    status: "🟢 Bot is running.",
    aiUsage:
      "🤖 Ask the AI: /ai <question> — or just type your question as a regular message. The assistant runs on Workers AI and answers briefly.",
    aiError: "🤖 The AI layer is unavailable right now. Try again later or send /help.",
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
    [{ text: lang === "en" ? "🤖 Ask AI" : "🤖 Спросить AI", callback_data: "ai-hint" }],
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
  if (update.chat_member) return trackChatMember(update.chat_member, env);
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
    if (data === "ai-hint") {
      await send(
        env,
        chatId,
        lang === "en"
          ? "🤖 Send your question in the next message and I will pass it to AI."
          : "🤖 Напишите свой вопрос следующим сообщением — я передам его AI.",
      );
      return;
    }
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
    await recordPayment(env, payment, chatId);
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
  const isGroupChat = message.chat.type === "group" || message.chat.type === "supergroup";
  if (isGroupChat && message.new_chat_members?.length) {
    for (const member of message.new_chat_members) {
      if (member?.id && !member.is_bot) {
        await trackGroupJoin(env, chatId, { status: "member", user: member }, null);
        await welcomeGroupMember(env, chatId, member, lang);
      }
    }
  }
  if (["growth", "invite", "content", "question", "publish", "cancelcontent"].includes(command)) {
    if (!isGroupChat) {
      return send(env, chatId, lang === "en"
        ? "Use this command inside your QUASAR group."
        : "Используйте эту команду внутри группы QUASAR.");
    }
    return handleGroupCommand(env, message, command, args, lang);
  }
  if (command === "lang") {
    const next = args[0] === "en" ? "en" : "ru";
    await env.CACHE?.put(`lang:${chatId}`, next);
    await send(env, chatId, t(next, "menu"), inlineKeyboard(next));
    return;
  }
  if (command === "subscribe") return toggleSubscription(chatId, env);
  if (command === "support") return support(chatId, env);
  if (command === "ai" || command === "ask")
    return aiChatCommand(env, chatId, args.join(" "), lang);
  if (command === "image" || command === "draw")
    return aiImageCommand(env, chatId, args.join(" "), lang);
  if (command === "tts" || command === "voice")
    return aiTtsCommand(env, chatId, args.join(" "), lang);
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
  // Never let ordinary group conversation trigger unsolicited AI replies.
  if (text && !isGroupChat) return aiChatCommand(env, chatId, text, lang);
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
    const donations = await donationTotals(env);
    return lang === "en"
      ? `${t(lang, "stats")}\nActive users (24h): <b>${active}</b>\nUsers tracked: <b>${users}</b>\nMessages processed: <b>${total}</b>\nStars donations: <b>${donations.count}</b> (${donations.stars} Stars)`
      : `${t(lang, "stats")}\nАктивны за 24 ч: <b>${active}</b>\nВсего пользователей: <b>${users}</b>\nОбработано сообщений: <b>${total}</b>\nДонатов Stars: <b>${donations.count}</b> (${donations.stars} Stars)`;
  }
  if (command === "ai-hint") return t(lang, "aiUsage");
  return null;
}

async function getInfo(env, method, lang) {
  const key = `getter:${method}`;
  try {
    const cached = await env.CACHE?.get(key, "json");
    if (cached && cached.expiresAt > Date.now()) {
      try {
        return formatGetter(method, cached.stack, lang, true, cached.fetchedAt);
      } catch (error) {
        // Do not let a malformed cached stack keep the monitor in an error state
        // until its TTL expires; discard it and fetch a fresh getter response.
        await env.CACHE?.delete?.(key);
        console.error("getter cache invalid", method, error?.message || "");
      }
    }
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
    const fetchedAt = new Date().toISOString();
    // Validate every stack item before caching it. Length alone does not prove
    // that Toncenter returned a usable getter value.
    const formatted = formatGetter(method, stack, lang, false, fetchedAt);
    const value = { stack, fetchedAt, expiresAt: Date.now() + CACHE_TTL * 1000 };
    await env.CACHE?.put(key, JSON.stringify(value), { expirationTtl: CACHE_TTL });
    return formatted;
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
function formatGetter(method, stack, lang, cached, fetchedAt = null) {
  const vals = stack.map(intFromStack);
  const label = method === "poolInfo" ? t(lang, "pool") : t(lang, "farm");
  const fetchedTime = typeof fetchedAt === "string" && Number.isFinite(Date.parse(fetchedAt)) ? fetchedAt : null;
  const ageSeconds = fetchedTime ? Math.max(0, Math.floor((Date.now() - Date.parse(fetchedTime)) / 1000)) : null;
  const provenance = fetchedTime
    ? (lang === "en" ? `\nGetter: OK · fetched ${fetchedTime} · age ${ageSeconds}s` : `\nGetter: OK · получено ${fetchedTime} · возраст ${ageSeconds} с`)
    : (lang === "en" ? "\nGetter: OK · fetch time unavailable" : "\nGetter: OK · время получения неизвестно");
  const heading = `${label}${cached ? (lang === "en" ? " (cached)" : " (из кэша)") : ""}${provenance}`;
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
          "Farm accounting update",
          "Accrued reward per LP",
          "Farm start",
          "Farm end",
        ]
      : [
          "В стейке LP",
          "Скорость наград",
          "Обновление учёта фарминга",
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
        ? formatGetter("poolInfo", poolRaw.stack, lang, false, poolRaw.fetchedAt)
        : t(lang, "unavailable");
    const farm =
      farmRaw?.expiresAt > Date.now()
        ? formatGetter("farmInfo", farmRaw.stack, lang, false, farmRaw.fetchedAt)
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

const GROUP_MEMBER_STATUSES = new Set(["creator", "administrator", "member"]);
function isGroupChat(chat) {
  return chat?.type === "group" || chat?.type === "supergroup";
}
function isTelegramMember(member) {
  return GROUP_MEMBER_STATUSES.has(member?.status) ||
    (member?.status === "restricted" && member?.is_member === true);
}
async function trackGroupMessage(env, message) {
  if (!env.CACHE) return;
  const chatId = message.chat.id;
  const now = Date.now();
  const key = `group:${chatId}`;
  const record = (await env.CACHE.get(key, "json")) || {};
  await env.CACHE.put(key, JSON.stringify({
    firstSeen: record.firstSeen || now,
    lastActivityAt: now,
    messages: (record.messages || 0) + 1,
  }));
  const sender = message.from;
  if (sender?.id && !sender.is_bot) {
    await env.CACHE.put(`gactivity:${chatId}:${sender.id}`, JSON.stringify({
      userId: sender.id,
      lastSeen: now,
    }), { expirationTtl: 30 * 24 * 60 * 60 });
  }
}
async function trackGroupJoin(env, chatId, member, inviteLink) {
  const user = member?.user || member;
  if (!env.CACHE || !user?.id) return { joined: false };
  const key = `gmember:${chatId}:${user.id}`;
  const previous = await env.CACHE.get(key, "json");
  const now = Date.now();
  const active = member?.status ? isTelegramMember(member) : true;
  if (!active) {
    if (previous?.active) {
      await env.CACHE.put(key, JSON.stringify({ ...previous, active: false, leftAt: now }), { expirationTtl: 90 * 24 * 60 * 60 });
      return { joined: false, left: true };
    }
    return { joined: false };
  }
  const rawSource = inviteLink?.name || "direct";
  const source = String(rawSource).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "direct";
  // Telegram may deliver the service message and chat_member update in either
  // order. If the service message created a "direct" record first, enrich it
  // with the campaign attribution when the authoritative chat_member arrives.
  if (previous?.active) {
    if (source !== "direct" && previous.source === "direct") {
      await env.CACHE.put(
        key,
        JSON.stringify({ ...previous, source }),
        { expirationTtl: 90 * 24 * 60 * 60 },
      );
      return { joined: false, attributed: true, source };
    }
    return { joined: false };
  }
  await env.CACHE.put(key, JSON.stringify({
    userId: user.id,
    firstJoinAt: previous?.firstJoinAt || now,
    lastJoinAt: now,
    leftAt: null,
    active: true,
    joins: (previous?.joins || 0) + 1,
    source,
  }), { expirationTtl: 90 * 24 * 60 * 60 });
  await increment(env, `group:${chatId}:joins:${new Date(now).toISOString().slice(0, 10)}`);
  await increment(env, `group:${chatId}:source:${source}`);
  return { joined: true, source };
}
async function welcomeGroupMember(env, chatId, member, lang = "ru") {
  if (!env.CACHE || !member?.id) return;
  const key = `gmember:${chatId}:${member.id}`;
  const record = await env.CACHE.get(key, "json");
  if (!record?.active || record.welcomeSentAt) return;
  const name = esc(member.first_name || (lang === "en" ? "there" : "друг"));
  const message = lang === "en"
    ? `👋 Welcome, <b>${name}</b>! This is the QUASAR community. Explore /about, /contracts and /help. QUASAR is a pre-launch TON testnet prototype; never send real funds.`
    : `👋 Добро пожаловать, <b>${name}</b>! Это сообщество QUASAR. Начните с /about, /contracts и /help. QUASAR — предзапусковой прототип TON в testnet; не отправляйте реальные средства.`;
  await send(env, chatId, message);
  await env.CACHE.put(
    key,
    JSON.stringify({ ...record, welcomeSentAt: Date.now() }),
    { expirationTtl: 90 * 24 * 60 * 60 },
  );
}
async function trackChatMember(update, env) {
  if (!isGroupChat(update.chat) || !update.new_chat_member?.user?.id) return;
  const chatId = update.chat.id;
  const member = update.new_chat_member;
  const result = await trackGroupJoin(env, chatId, member, update.invite_link);
  if (isTelegramMember(member)) {
    const lang = await getLang(env, chatId);
    await welcomeGroupMember(env, chatId, member.user, lang);
  }
  return result;
}
async function isGroupAdmin(env, chatId, userId) {
  if (!userId) return false;
  try {
    const result = await telegram(env, "getChatMember", { chat_id: chatId, user_id: userId });
    return ["creator", "administrator"].includes(result.result?.status);
  } catch {
    return false;
  }
}
async function handleGroupCommand(env, message, command, args, lang) {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  if (!(await isGroupAdmin(env, chatId, userId))) {
    return send(env, chatId, lang === "en" ? "Only group admins can use this command." : "Эта команда доступна только администраторам группы.");
  }
  if (command === "growth") return groupGrowthReport(env, chatId, lang);
  if (command === "invite") return createGroupInvite(env, chatId, args.join("-"), lang);
  if (command === "content" || command === "question") {
    return createGroupDraft(env, chatId, userId, args.join(" "), command, lang);
  }
  if (command === "publish") return publishGroupDraft(env, chatId, lang);
  if (command === "cancelcontent") {
    await env.CACHE?.delete(`group:draft:${chatId}`);
    return send(env, chatId, lang === "en" ? "Pending draft deleted." : "Черновик удалён.");
  }
}
async function createGroupInvite(env, chatId, campaign, lang) {
  if (!env.CACHE) return send(env, chatId, lang === "en" ? "Storage is unavailable." : "Хранилище недоступно.");
  const name = String(campaign || `organic-${new Date().toISOString().slice(0, 10)}`)
    .toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/-+/g, "-").slice(0, 32);
  try {
    const result = await telegram(env, "createChatInviteLink", {
      chat_id: chatId,
      name,
      expire_date: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
      member_limit: 100,
    });
    const link = result.result?.invite_link;
    if (!link) throw new Error("Telegram returned no invite link");
    await env.CACHE.put(`ginvite:${chatId}:${encodeURIComponent(link)}`, JSON.stringify({
      name, link, createdAt: Date.now(),
    }), { expirationTtl: 31 * 24 * 60 * 60 });
    return send(env, chatId, lang === "en"
      ? `🔗 Campaign invite (<b>${esc(name)}</b>, up to 100 joins):\n<code>${esc(link)}</code>\nSource attribution is tracked when Telegram sends membership updates.`
      : `🔗 Приглашение кампании (<b>${esc(name)}</b>, до 100 вступлений):\n<code>${esc(link)}</code>\nИсточник будет учитываться по событиям вступления Telegram.`);
  } catch (error) {
    console.error("group invite creation failed", error?.message || "unknown error");
    return send(env, chatId, lang === "en" ? "Could not create an invite link. Check that the bot is an admin." : "Не удалось создать ссылку. Проверьте, что бот назначен администратором группы.");
  }
}
async function groupGrowthReport(env, chatId, lang) {
  if (!env.CACHE) return send(env, chatId, lang === "en" ? "Storage is unavailable." : "Хранилище недоступно.");
  let members = "n/a";
  try {
    const result = await telegram(env, "getChatMemberCount", { chat_id: chatId });
    if (Number.isFinite(Number(result.result))) members = String(Number(result.result));
  } catch {
    // Keep the report useful when Telegram temporarily rejects the count request.
  }
  const memberKeys = await listAllKeys(env, `gmember:${chatId}:`);
  let joins = 0;
  let activeTracked = 0;
  const sources = new Map();
  for (const item of memberKeys) {
    const record = await env.CACHE.get(item.name, "json");
    joins += Number(record?.joins) || 0;
    if (record?.active) activeTracked++;
    if (record?.source) sources.set(record.source, (sources.get(record.source) || 0) + 1);
  }
  const activityKeys = await listAllKeys(env, `gactivity:${chatId}:`);
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let active7d = 0;
  for (const item of activityKeys) {
    const record = await env.CACHE.get(item.name, "json");
    if (record?.lastSeen >= cutoff) active7d++;
  }
  const group = (await env.CACHE.get(`group:${chatId}`, "json")) || {};
  const topSources = [...sources.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const sourceText = topSources.length
    ? topSources.map(([source, count]) => `• ${esc(source)}: ${count}`).join("\n")
    : (lang === "en" ? "No attributed joins yet." : "Пока нет переходов с метками.");
  return send(env, chatId, lang === "en"
    ? `📈 <b>QUASAR group growth</b>\nMembers now: <b>${members}</b>\nTracked active members: <b>${activeTracked}</b>\nTracked joins: <b>${joins}</b>\nActive authors (7d): <b>${active7d}</b>\nMessages tracked: <b>${Number(group.messages) || 0}</b>\n\n<b>Invite sources</b>\n${sourceText}`
    : `📈 <b>Рост группы QUASAR</b>\nУчастников сейчас: <b>${members}</b>\nОтслеживаемых активных: <b>${activeTracked}</b>\nВступлений учтено: <b>${joins}</b>\nАктивных авторов (7 дней): <b>${active7d}</b>\nСообщений учтено: <b>${Number(group.messages) || 0}</b>\n\n<b>Источники приглашений</b>\n${sourceText}`);
}
async function createGroupDraft(env, chatId, userId, topic, kind, lang) {
  if (!env.AI || !env.CACHE) return send(env, chatId, lang === "en" ? "AI or storage is unavailable." : "AI или хранилище недоступны.");
  if (!(await enforceBotAiLimit(env, chatId, lang, "group-content", 3))) return;
  const subject = String(topic || (kind === "question" ? "TON, QUASAR и разработка сообщества" : "обновление проекта QUASAR"))
    .trim().slice(0, 300);
  const system = lang === "en"
    ? "You are the QUASAR community editor. Write accurate, engaging Telegram community content. QUASAR is a pre-launch TON Jetton/DeFi prototype on testnet, not production, and unaudited. Never promise returns, imply an investment opportunity, invent metrics, claim mainnet launch, or ask for funds/seed phrases. Use plain text, concise paragraphs, and a friendly tone."
    : "Ты редактор сообщества QUASAR. Пиши точные и интересные публикации для Telegram. QUASAR — предзапусковой прототип TON Jetton/DeFi в testnet, не production и без независимого аудита. Не обещай доходность, не называй проект инвестицией, не выдумывай метрики, не утверждай, что mainnet запущен, не проси деньги, seed-фразы или приватные ключи. Пиши простым текстом, короткими абзацами, дружелюбно.";
  const instruction = kind === "question"
    ? (lang === "en" ? `Create one thoughtful discussion question for the group about: ${subject}. Add one short context sentence. Maximum 500 characters.` : `Создай один содержательный вопрос для обсуждения в группе на тему: ${subject}. Добавь одно короткое пояснение. До 500 символов.`)
    : (lang === "en" ? `Draft a useful Telegram post about: ${subject}. Include a clear hook and one question inviting genuine replies. Maximum 1200 characters.` : `Подготовь полезный пост для Telegram на тему: ${subject}. Добавь сильное начало и один вопрос, приглашающий к реальному обсуждению. До 1200 символов.`);
  try {
    const generated = await llm(env, [
      { role: "system", content: system },
      { role: "user", content: instruction },
    ]);
    const draft = String(generated || "").trim().slice(0, 2500);
    if (!draft) throw new Error("AI returned an empty draft");
    await env.CACHE.put(`group:draft:${chatId}`, JSON.stringify({
      text: draft, kind, topic: subject, createdAt: Date.now(), createdBy: userId,
    }), { expirationTtl: 24 * 60 * 60 });
    return send(env, chatId, lang === "en"
      ? `📝 <b>Unpublished draft</b> — ${kind === "question" ? "discussion prompt" : "post"}\n\n${esc(draft)}\n\nReview it, then send /publish to post or /cancelcontent to discard. Draft expires in 24 hours.`
      : `📝 <b>Черновик, ещё не опубликован</b> — ${kind === "question" ? "вопрос для обсуждения" : "пост"}\n\n${esc(draft)}\n\nПроверьте текст, затем отправьте /publish для публикации или /cancelcontent для отмены. Черновик хранится 24 часа.`);
  } catch (error) {
    console.error("group content generation failed", error?.message || "unknown error");
    return send(env, chatId, lang === "en" ? "Could not generate a draft. Try again later." : "Не удалось создать черновик. Попробуйте позже.");
  }
}
async function publishGroupDraft(env, chatId, lang) {
  const draft = await env.CACHE?.get(`group:draft:${chatId}`, "json");
  if (!draft?.text) return send(env, chatId, lang === "en" ? "There is no pending draft." : "Нет ожидающего черновика.");
  await send(env, chatId, esc(draft.text));
  await env.CACHE.delete(`group:draft:${chatId}`);
  return send(env, chatId, lang === "en" ? "✅ Draft published." : "✅ Черновик опубликован.");
}

async function track(env, message) {
  if (!env.CACHE) return;
  if (message.chat.type === "group" || message.chat.type === "supergroup") {
    return trackGroupMessage(env, message);
  }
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
const PAYMENT_PREFIX = "payment:";
const LEGACY_DONATIONS_COUNT = "donations:count";
const LEGACY_DONATIONS_STARS = "donations:stars";

// Один платёж Telegram Stars = один ключ `payment:<charge_id>`. Повторная доставка
// того же update пишет тот же ключ, поэтому дубликат физически не может создать
// вторую запись: дедупликация держится на адресации ключа, а не на чтении перед
// записью, которое на KV неатомарно. Счётчики донатов больше не ведутся
// read-modify-write парой, а выводятся из этих записей.
async function recordPayment(env, payment, chatId) {
  if (!env.CACHE) return { duplicate: false, recorded: false };
  const chargeId = String(payment.telegram_payment_charge_id);
  const receiptKey = `${PAYMENT_PREFIX}${chargeId}`;
  if (await env.CACHE.get(receiptKey)) return { duplicate: true, recorded: false };
  await env.CACHE.put(
    receiptKey,
    JSON.stringify({
      chargeId,
      amount: Number(payment.total_amount) || 0,
      currency: payment.currency || "",
      chatId,
      processedAt: Date.now(),
    }),
  );
  return { duplicate: false, recorded: true };
}

async function donationTotals(env) {
  if (!env.CACHE) return { count: 0, stars: 0, source: "none" };
  const records = await listAllKeys(env, PAYMENT_PREFIX);
  if (records.length) {
    let stars = 0;
    for (const key of records) {
      const record = await env.CACHE.get(key.name, "json");
      stars += Number(record?.amount) || 0;
    }
    return { count: records.length, stars, source: "ledger" };
  }
  const legacy = {
    count: Number((await env.CACHE.get(LEGACY_DONATIONS_COUNT)) || 0),
    stars: Number((await env.CACHE.get(LEGACY_DONATIONS_STARS)) || 0),
  };
  return { ...legacy, source: legacy.count ? "legacy" : "empty" };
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
// AI layers (Cloudflare Workers AI): protected Mini App API and bot features.
// ---------------------------------------------------------------------------
const AI_MODELS = {
  chat: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  image: "@cf/black-forest-labs/flux-1-schnell",
  stt: "@cf/openai/whisper",
  tts: "@cf/deepgram/aura-2-en",
  vision: "@cf/qwen/qwen3.8-27b",
};
const AI_MAX_TOKENS = 768;
const AI_MAX_MESSAGE_LENGTH = 1000;
const AI_MAX_BODY_BYTES = 16_000;
const AI_RATE_WINDOW_MS = 60_000;
const AI_RATE_WINDOWS = new Map();
const AI_SYSTEM_PROMPTS = {
  ru: "Ты — AI-ассистент QUASAR, прототипа TON Jetton и DeFi в testnet. Отвечай кратко и дружелюбно на языке пользователя. Не давай инвестиционных советов. Напоминай, что mainnet не запущен и независимого аудита нет, если речь о деньгах или переводах.",
  en: "You are the QUASAR AI assistant for a TON Jetton and DeFi prototype on testnet. Be concise and friendly in the user's language. Do not give investment advice. Mention that mainnet is not launched and there has been no independent audit when discussing money or transfers.",
};
const AI_INSIGHTS_PROMPT =
  "Ты — аналитический AI-слой QUASAR. Тебе передают живые метрики TON testnet: резервы CPMM-пула, LP supply, объём в фарме и балансы контрактов (только чтение). Дай краткую сводку на русском (до 5 строк): что происходит с протоколом прямо сейчас, есть ли аномалии (нулевые резервы, ошибки RPC, устаревшие данные) и что это значит. Не давай инвестиционных советов. Закончи одной фразой-напоминанием, что это testnet без аудита.";
const CORS_HEADERS = {
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-telegram-init-data",
  "access-control-max-age": "86400",
};

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function allowedOrigins(env) {
  const configured = String(env.ALLOWED_ORIGINS || "https://quasar-mini-app.pages.dev");
  return new Set(
    configured
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

function takeAiRateLimit(key, maxRequests) {
  const now = Date.now();
  let window = AI_RATE_WINDOWS.get(key);
  if (!window || now - window.startedAt >= AI_RATE_WINDOW_MS) {
    window = { startedAt: now, count: 0 };
  }
  if (window.count >= maxRequests) {
    return Math.max(1, Math.ceil((window.startedAt + AI_RATE_WINDOW_MS - now) / 1000));
  }
  window.count += 1;
  AI_RATE_WINDOWS.set(key, window);
  if (AI_RATE_WINDOWS.size > 2000) {
    for (const [id, entry] of AI_RATE_WINDOWS) {
      if (now - entry.startedAt >= AI_RATE_WINDOW_MS) AI_RATE_WINDOWS.delete(id);
    }
    while (AI_RATE_WINDOWS.size > 2000) AI_RATE_WINDOWS.delete(AI_RATE_WINDOWS.keys().next().value);
  }
  return 0;
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function verifyTelegramInitData(initData, botToken) {
  if (typeof initData !== "string" || !initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const seen = new Set();
  for (const [key] of params) {
    if (seen.has(key)) return null;
    seen.add(key);
  }
  const hash = params.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  try {
    const encoder = new TextEncoder();
    const secretKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode("WebAppData"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const secret = await crypto.subtle.sign("HMAC", secretKey, encoder.encode(botToken));
    const signingKey = await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const digest = await crypto.subtle.sign("HMAC", signingKey, encoder.encode(dataCheckString));
    const computed = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    if (!constantTimeEqual(computed, hash.toLowerCase())) return null;
    const authDate = Number(params.get("auth_date"));
    const ageSeconds = Math.floor(Date.now() / 1000) - authDate;
    if (!Number.isSafeInteger(authDate) || ageSeconds < -300 || ageSeconds > 86_400) return null;
    let user;
    try {
      user = JSON.parse(params.get("user") || "null");
    } catch {
      return null;
    }
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    return { userId: user.id };
  } catch {
    return null;
  }
}

async function readBodyLimited(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      const error = new Error("request body too large");
      error.status = 413;
      throw error;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

async function apiRoute(request, env, path) {
  const origin = request.headers.get("origin") || "";
  const origins = allowedOrigins(env);
  if (request.method === "GET" && path === "/api/health") {
    const headers =
      origin && origins.has(origin)
        ? { "access-control-allow-origin": origin, vary: "Origin" }
        : {};
    return jsonResponse({ ok: true, ai: Boolean(env.AI?.run) }, 200, headers);
  }
  if (!origin || !origins.has(origin)) {
    return jsonResponse({ error: "origin not allowed" }, 403);
  }
  const cors = {
    ...CORS_HEADERS,
    "access-control-allow-origin": origin,
    vary: "Origin",
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const respond = (data, status = 200, extra = {}) =>
    jsonResponse(data, status, { ...cors, ...extra });
  if (request.method !== "POST")
    return respond({ error: "method not allowed" }, 405, { allow: "POST, OPTIONS" });
  if (path !== "/api/ai/chat" && path !== "/api/ai/image" && path !== "/api/ai/insights")
    return respond({ error: "not found" }, 404);
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > AI_MAX_BODY_BYTES) return respond({ error: "request body too large" }, 413);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return respond({ error: "content-type must be application/json" }, 415);
  }
  if (!env.BOT_TOKEN) return respond({ error: "AI authentication is not configured" }, 503);
  const identity = await verifyTelegramInitData(
    request.headers.get("x-telegram-init-data") || "",
    env.BOT_TOKEN,
  );
  if (!identity) return respond({ error: "Open the Mini App in Telegram to use AI." }, 401);

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const ipRetry = takeAiRateLimit(`api:ip:${ip}`, 30);
  if (ipRetry)
    return respond({ error: "Too many AI requests from this network. Try again later." }, 429, {
      "retry-after": String(ipRetry),
    });
  const userRetry = takeAiRateLimit(`api:user:${identity.userId}`, 10);
  if (userRetry)
    return respond({ error: "AI request limit reached. Try again in a minute." }, 429, {
      "retry-after": String(userRetry),
    });
  if (path === "/api/ai/image") {
    const imageRetry = takeAiRateLimit(`api:image:${identity.userId}`, 3);
    if (imageRetry)
      return respond({ error: "Image generation limit reached. Try again in a minute." }, 429, {
        "retry-after": String(imageRetry),
      });
  }
  if (path === "/api/ai/insights") {
    const insightRetry = takeAiRateLimit(`api:insights:${identity.userId}`, 6);
    if (insightRetry)
      return respond({ error: "AI insights limit reached. Try again in a minute." }, 429, {
        "retry-after": String(insightRetry),
      });
  }
  if (!env.AI?.run) return respond({ error: "Workers AI is not configured." }, 503);

  let body;
  try {
    const raw = await readBodyLimited(request, AI_MAX_BODY_BYTES);
    body = JSON.parse(raw);
  } catch (error) {
    return respond(
      { error: error?.status === 413 ? "request body too large" : "invalid JSON body" },
      error?.status || 400,
    );
  }
  try {
    if (path === "/api/ai/chat") return respond(await aiChatApi(body, env));
    if (path === "/api/ai/insights") return respond(await aiInsightsApi(body, env));
    return respond(await aiImageApi(body, env));
  } catch (error) {
    if (error?.status === 400) return respond({ error: error.message }, 400);
    console.error("ai api failed", error?.message || "unknown error");
    return respond({ error: "AI service is temporarily unavailable." }, 502);
  }
}

function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && (item.role === "user" || item.role === "assistant"))
    .filter((item) => typeof item.content === "string" && item.content.trim())
    .slice(-8)
    .map((item) => ({
      role: item.role,
      content: item.content.trim().slice(0, AI_MAX_MESSAGE_LENGTH),
    }));
}

async function llm(env, messages) {
  const result = await env.AI.run(AI_MODELS.chat, { messages, max_tokens: AI_MAX_TOKENS });
  const response =
    typeof result === "string" ? result : result?.response || result?.result?.response;
  if (typeof response !== "string" || !response.trim()) throw new Error("empty AI response");
  return response.trim();
}

async function aiChatApi(body, env) {
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) throw Object.assign(new Error("prompt is required"), { status: 400 });
  if (prompt.length > AI_MAX_MESSAGE_LENGTH)
    throw Object.assign(new Error("prompt too long"), { status: 400 });
  const messages = [
    { role: "system", content: AI_SYSTEM_PROMPTS.ru },
    ...sanitizeHistory(body?.messages),
    { role: "user", content: prompt },
  ];
  return { reply: await llm(env, messages) };
}

async function aiImageApi(body, env) {
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) throw Object.assign(new Error("prompt is required"), { status: 400 });
  if (prompt.length > 900) throw Object.assign(new Error("prompt too long"), { status: 400 });
  const result = await env.AI.run(AI_MODELS.image, { prompt, steps: 4 });
  if (typeof result?.image !== "string" || !result.image)
    throw new Error("model returned no image");
  return { image: `data:image/jpeg;base64,${result.image}` };
}

function sanitizeMetrics(raw) {
  if (typeof raw !== "object" || raw === null) return "";
  const pick = (value, max = 120) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";
  const lines = [
    `Snapshot time: ${pick(raw.fetchedAt) || "unknown"} (UTC)`,
    `Pool TON reserve: ${pick(raw.tonReserve) || "н/д"}`,
    `Pool QSR reserve: ${pick(raw.qsrReserve) || "н/д"}`,
    `LP supply: ${pick(raw.lpSupply) || "н/д"}`,
    `Farming staked QSR: ${pick(raw.farmStaked) || "н/д"}`,
    `Data stale: ${raw.stale === true ? "yes" : "no"}`,
  ];
  if (typeof raw.balances === "object" && raw.balances !== null) {
    for (const [name, entry] of Object.entries(raw.balances).slice(0, 8)) {
      if (typeof entry !== "object" || entry === null) continue;
      lines.push(
        `${name}: TON=${pick(entry.ton, 40) || "н/д"} QSR=${pick(entry.qsr, 40) || "н/д"}${
          entry.error ? ` error=${pick(entry.error, 80)}` : ""
        }`,
      );
    }
  }
  return lines.join("\n");
}

async function aiInsightsApi(body, env) {
  const metrics = sanitizeMetrics(body?.metrics);
  if (!metrics)
    throw Object.assign(new Error("metrics payload is required"), { status: 400 });
  const messages = [
    { role: "system", content: AI_INSIGHTS_PROMPT },
    { role: "user", content: metrics },
  ];
  const insight = await llm(env, messages);
  return { insight, generatedAt: new Date().toISOString() };
}

async function enforceBotAiLimit(env, chatId, lang, operation, maxPerMinute) {
  const generalRetry = takeAiRateLimit(`bot:all:${chatId}`, 12);
  const operationRetry = takeAiRateLimit(`bot:${operation}:${chatId}`, maxPerMinute);
  const retry = Math.max(generalRetry, operationRetry);
  if (!retry) return true;
  await send(
    env,
    chatId,
    lang === "en"
      ? "AI request limit reached. Please try again in a minute."
      : "Слишком много запросов к AI. Попробуйте через минуту.",
  );
  return false;
}

async function aiChatCommand(env, chatId, prompt, lang) {
  const value = String(prompt || "")
    .trim()
    .slice(0, AI_MAX_MESSAGE_LENGTH);
  if (!value) {
    return send(
      env,
      chatId,
      lang === "en"
        ? "Usage: <code>/ai &lt;question&gt;</code>"
        : "Использование: <code>/ai &lt;вопрос&gt;</code>",
    );
  }
  if (!(await enforceBotAiLimit(env, chatId, lang, "chat", 10))) return;
  const key = `aihist:${chatId}`;
  const history = (await env.CACHE?.get(key, "json")) || [];
  let reply;
  try {
    reply = await llm(env, [
      { role: "system", content: AI_SYSTEM_PROMPTS[lang] || AI_SYSTEM_PROMPTS.ru },
      ...sanitizeHistory(history),
      { role: "user", content: value },
    ]);
  } catch (error) {
    console.error("bot AI chat failed", error?.message || "unknown error");
    return send(
      env,
      chatId,
      lang === "en"
        ? "🤖 AI is temporarily unavailable. Try again later."
        : "🤖 AI временно недоступен. Попробуйте позже.",
    );
  }
  history.push({ role: "user", content: value }, { role: "assistant", content: reply });
  await env.CACHE?.put(key, JSON.stringify(history.slice(-8)), { expirationTtl: 86400 });
  return send(env, chatId, esc(reply));
}

async function aiImageCommand(env, chatId, prompt, lang) {
  const value = String(prompt || "").trim();
  if (!value) {
    return send(
      env,
      chatId,
      lang === "en"
        ? "Usage: <code>/image &lt;prompt&gt;</code>"
        : "Использование: <code>/image &lt;описание&gt;</code>",
    );
  }
  if (!(await enforceBotAiLimit(env, chatId, lang, "image", 3))) return;
  const notice = await send(
    env,
    chatId,
    lang === "en" ? "🎨 Generating image…" : "🎨 Генерирую изображение…",
  );
  try {
    const result = await env.AI.run(AI_MODELS.image, { prompt: value.slice(0, 900), steps: 4 });
    if (typeof result?.image !== "string" || !result.image)
      throw new Error("model returned no image");
    const bytes = Uint8Array.from(atob(result.image), (character) => character.charCodeAt(0));
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", `🎨 ${esc(value.slice(0, 180))}`);
    form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "quasar-ai.jpg");
    const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`, {
      method: "POST",
      body: form,
    });
    const resultBody = await response.json().catch(() => null);
    if (!response.ok || !resultBody?.ok)
      throw new Error("Telegram could not send the generated image");
  } catch (error) {
    console.error("bot AI image failed", error?.message || "unknown error");
    await send(
      env,
      chatId,
      lang === "en"
        ? "⚠️ Image generation is temporarily unavailable."
        : "⚠️ Генерация изображения временно недоступна.",
    );
  }
  if (notice?.result?.message_id) {
    await telegram(env, "deleteMessage", {
      chat_id: chatId,
      message_id: notice.result.message_id,
    }).catch(() => {});
  }
}

async function aiAudioBytes(result) {
  if (typeof ReadableStream !== "undefined" && result instanceof ReadableStream) {
    return new Uint8Array(await new Response(result).arrayBuffer());
  }
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  if (ArrayBuffer.isView(result))
    return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
  if (typeof result?.audio === "string" && result.audio) {
    return Uint8Array.from(atob(result.audio), (character) => character.charCodeAt(0));
  }
  throw new Error("TTS model returned no audio");
}

async function aiTtsCommand(env, chatId, text, lang) {
  const value = String(text || "").trim();
  if (!value) {
    return send(
      env,
      chatId,
      lang === "en"
        ? "Usage: <code>/tts &lt;text&gt;</code> (English only)"
        : "Синтез речи сейчас поддерживает английский: отправьте /lang en, затем /tts &lt;text&gt;.",
    );
  }
  if (lang !== "en")
    return send(
      env,
      chatId,
      "Синтез речи сейчас поддерживает английский: отправьте /lang en, затем /tts &lt;text&gt;.",
    );
  if (!(await enforceBotAiLimit(env, chatId, lang, "tts", 3))) return;
  try {
    const result = await env.AI.run(AI_MODELS.tts, {
      text: value.slice(0, 900),
      speaker: "luna",
      encoding: "mp3",
    });
    const bytes = await aiAudioBytes(result);
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("title", "QUASAR AI · TTS");
    form.append("audio", new Blob([bytes], { type: "audio/mpeg" }), "quasar-tts.mp3");
    const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendAudio`, {
      method: "POST",
      body: form,
    });
    const resultBody = await response.json().catch(() => null);
    if (!response.ok || !resultBody?.ok) throw new Error("Telegram could not send generated audio");
  } catch (error) {
    console.error("bot AI TTS failed", error?.message || "unknown error");
    await send(env, chatId, "⚠️ TTS is temporarily unavailable.");
  }
}

async function readResponseBytes(response, maxBytes) {
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > maxBytes) throw new Error("file too large");
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error("file too large");
    return bytes;
  }
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new Error("file too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function telegramFile(env, fileId, maxBytes) {
  const info = await telegram(env, "getFile", { file_id: fileId });
  const filePath = info.result?.file_path;
  if (
    typeof filePath !== "string" ||
    !filePath ||
    filePath.startsWith("/") ||
    filePath.includes("..")
  ) {
    throw new Error("Telegram returned an invalid file path");
  }
  const response = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`);
  if (!response.ok) throw new Error("Telegram file download failed");
  return readResponseBytes(response, maxBytes);
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

async function aiTranscribe(env, message, lang) {
  const chatId = message.chat.id;
  const file = message.voice || message.audio;
  if (!file?.file_id) return;
  if (!(await enforceBotAiLimit(env, chatId, lang, "stt", 5))) return;
  try {
    const audio = await telegramFile(env, file.file_id, 20_000_000);
    const result = await env.AI.run(AI_MODELS.stt, { audio });
    const transcription = String(result?.text || "").trim();
    await send(
      env,
      chatId,
      transcription
        ? `🎙 ${esc(transcription)}`
        : lang === "en"
          ? "🤷 Could not transcribe this recording."
          : "🤷 Не удалось распознать речь.",
    );
  } catch (error) {
    console.error("bot AI transcription failed", error?.message || "unknown error");
    await send(
      env,
      chatId,
      lang === "en"
        ? "⚠️ Speech transcription is temporarily unavailable."
        : "⚠️ Распознавание речи временно недоступно.",
    );
  }
}

async function aiVisionMessage(env, message, lang) {
  const chatId = message.chat.id;
  const largest = (message.photo || []).at(-1);
  if (!largest?.file_id) return;
  if (!(await enforceBotAiLimit(env, chatId, lang, "vision", 5))) return;
  try {
    const image = await telegramFile(env, largest.file_id, 4_000_000);
    const imageUrl = `data:image/jpeg;base64,${bytesToBase64(image)}`;
    const result = await env.AI.run(AI_MODELS.vision, {
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                lang === "en"
                  ? "Briefly describe this image."
                  : "Кратко опиши, что изображено на этой картинке.",
            },
            { type: "image_url", image_url: { url: imageUrl } },
          ],
        },
      ],
      max_tokens: 512,
      reasoning_effort: "low",
    });
    const reply = String(result?.response || "").trim();
    await send(
      env,
      chatId,
      reply
        ? `👁 ${esc(reply)}`
        : lang === "en"
          ? "🤷 Could not describe this photo."
          : "🤷 Не удалось описать фото.",
    );
  } catch (error) {
    console.error("bot AI vision failed", error?.message || "unknown error");
    await send(
      env,
      chatId,
      lang === "en"
        ? "⚠️ Image description is temporarily unavailable."
        : "⚠️ Описание изображения временно недоступно.",
    );
  }
}
