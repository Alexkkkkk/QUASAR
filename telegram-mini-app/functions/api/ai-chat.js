// AI-чат QUASAR для Telegram Mini App (Cloudflare Pages Functions).
// Модель Workers AI вызывается через binding env.AI; ключей в коде нет.
// Если в секретах Pages задан BOT_TOKEN — доступ только после проверки
// подписи Telegram initData (как в bot-status.js); иначе действует
// IP-лимит (режим Web Preview).
const MODEL = "@cf/meta/llama-3.1-8b-instruct";
const MAX_TOKENS = 768;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_HISTORY_MESSAGES = 10;
const AUTH_DATE_MAX_AGE_SECONDS = 86_400;
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_USER = 10;
const MAX_REQUESTS_PER_IP_WINDOW = 30;
const requestWindows = new Map();

const SYSTEM_PROMPT =
  "Ты — AI-ассистент мини-приложения QUASAR (TON Jetton и DeFi прототип, testnet). " +
  "Отвечай кратко (до 150 слов) и дружелюбно; язык ответа — язык вопроса. " +
  "Не давай инвестиционных советов: QUASAR не запущен в mainnet и не проходил независимый " +
  "аудит — напоминай об этом, если вопрос касается денег или переводов. " +
  "Вопросы не о QUASAR, TON или криптовалютах отвечай кратко по существу.";

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function takeRateLimit(key, maxRequests) {
  const now = Date.now();
  let window = requestWindows.get(String(key));
  if (!window || now - window.startedAt >= RATE_WINDOW_MS) {
    window = { startedAt: now, count: 0 };
  }
  if (window.count >= maxRequests) {
    return Math.max(1, Math.ceil((window.startedAt + RATE_WINDOW_MS - now) / 1000));
  }
  window.count += 1;
  requestWindows.set(String(key), window);
  if (requestWindows.size > 500) {
    for (const [id, entry] of requestWindows) {
      if (now - entry.startedAt >= RATE_WINDOW_MS) requestWindows.delete(id);
    }
    while (requestWindows.size > 500) {
      requestWindows.delete(requestWindows.keys().next().value);
    }
  }
  return 0;
}

// Проверка подписи initData: secret = HMAC_SHA256("WebAppData", bot_token),
// hash = HMAC_SHA256(secret, data_check_string).
async function verifyInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const encoder = new TextEncoder();
  try {
    const secretKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode("WebAppData"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const secret = await crypto.subtle.sign("HMAC", secretKey, encoder.encode(botToken));
    const signKey = await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const computed = await crypto.subtle.sign("HMAC", signKey, encoder.encode(dataCheckString));
    if (bytesToHex(computed) !== hash.toLowerCase()) return null;
    const authDate = Number(params.get("auth_date"));
    if (!Number.isSafeInteger(authDate)) return null;
    const ageSeconds = Math.floor(Date.now() / 1000) - authDate;
    if (ageSeconds < -300 || ageSeconds > AUTH_DATE_MAX_AGE_SECONDS) return null;
    let user = null;
    try {
      user = JSON.parse(params.get("user") || "null");
    } catch {
      user = null;
    }
    return { userId: Number.isSafeInteger(user?.id) ? user.id : null, authDate };
  } catch {
    return null;
  }
}

function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item === "object")
    .filter(
      (item) =>
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim().length > 0,
    )
    .slice(-MAX_HISTORY_MESSAGES)
    .map((item) => ({ role: item.role, content: item.content.slice(0, MAX_MESSAGE_LENGTH) }));
}

export async function onRequestPost({ request, env }) {
  if (!env.AI?.run) {
    return jsonResponse(
      {
        error:
          "AI не настроен: добавьте Workers AI binding с именем AI в настройках Pages проекта (Production и Preview).",
      },
      503,
    );
  }
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (clientIp) {
    const ipRetryAfter = takeRateLimit(`ip:${clientIp}`, MAX_REQUESTS_PER_IP_WINDOW);
    if (ipRetryAfter > 0) {
      return jsonResponse(
        { error: "Слишком много запросов с этого адреса. Повторите позже." },
        429,
        { "Retry-After": String(ipRetryAfter) },
      );
    }
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Ожидается JSON-тело запроса." }, 400);
  }
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
  if (!message) {
    return jsonResponse({ error: "Пустой вопрос: напишите текст запроса." }, 400);
  }
  const history = sanitizeHistory(body?.history);
  if (env.BOT_TOKEN) {
    const identity = await verifyInitData(
      request.headers.get("X-Telegram-Init-Data") || "",
      env.BOT_TOKEN,
    );
    if (!identity) {
      return jsonResponse(
        {
          error: "Доступ только через Telegram Mini App: подпись initData не прошла проверку.",
        },
        401,
      );
    }
    if (identity.userId !== null) {
      const retryAfter = takeRateLimit(`user:${identity.userId}`, MAX_REQUESTS_PER_USER);
      if (retryAfter > 0) {
        return jsonResponse({ error: "Слишком частые запросы к AI. Повторите позже." }, 429, {
          "Retry-After": String(retryAfter),
        });
      }
    }
  }
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history,
    { role: "user", content: message },
  ];
  try {
    const result = await env.AI.run(MODEL, { messages, max_tokens: MAX_TOKENS });
    const reply = typeof result === "string" ? result : result?.response;
    if (typeof reply !== "string" || !reply.trim()) throw new Error("пустой ответ модели");
    return jsonResponse({ reply: reply.trim(), model: MODEL });
  } catch (error) {
    console.error("ai-chat failed", error?.message || "");
    return jsonResponse({ error: "AI-модель не ответила. Попробуйте ещё раз позже." }, 502);
  }
}

export function onRequest(context) {
  if (context.request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "POST" });
  }
  return onRequestPost(context);
}
