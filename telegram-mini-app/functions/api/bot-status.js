// Серверный мониторинг бота QUASAR для Mini App.
// BOT_TOKEN живёт только в секретах Cloudflare Pages и никогда не попадает в
// клиент. Доступ к эндпоинту выдаётся только после проверки подписи Telegram
// initData (HMAC-SHA256, https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
const DEFAULT_WORKER_HEALTH_URL = "https://quasar-bot.quasar-kander.workers.dev/";
const TELEGRAM_API_BASE = "https://api.telegram.org";
const AUTH_DATE_MAX_AGE_SECONDS = 86_400;
const UPSTREAM_TIMEOUT_MS = 10_000;
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 6;
const MAX_REQUESTS_PER_IP_WINDOW = 30;
const requestWindows = new Map();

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

function allowedAdminIds(value) {
  return new Set(
    String(value || "")
      .split(/[\s,]+/)
      .filter((id) => /^\d+$/.test(id)),
  );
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

function hostOf(url) {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function redactUrls(value) {
  return typeof value === "string"
    ? value.replace(/https?:\/\/[^\s"'<>]+/gi, "[URL hidden]").slice(0, 240)
    : null;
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

async function fetchJson(url, init) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    return { ok: response.ok, status: response.status, payload, latencyMs: Date.now() - startedAt };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      payload: null,
      latencyMs: Date.now() - startedAt,
      error:
        error instanceof DOMException && error.name === "AbortError"
          ? "нет ответа за 10 секунд"
          : error instanceof Error
            ? error.message
            : "сетевая ошибка",
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function telegramCall(botToken, method) {
  const response = await fetchJson(`${TELEGRAM_API_BASE}/bot${botToken}/${method}`, {
    method: "GET",
  });
  if (!response.ok || !response.payload?.ok) {
    return {
      ok: false,
      latencyMs: response.latencyMs,
      error: response.error
        ? response.error
        : response.payload?.description || `Telegram API ${method}: HTTP ${response.status}`,
    };
  }
  return { ok: true, latencyMs: response.latencyMs, result: response.payload.result };
}

export async function onRequestGet({ request, env }) {
  if (!env.BOT_TOKEN) {
    return jsonResponse(
      {
        error: "Мониторинг не настроен: BOT_TOKEN отсутствует в секретах Cloudflare Pages.",
      },
      503,
    );
  }
  const admins = allowedAdminIds(env.BOT_STATUS_ADMIN_IDS);
  if (admins.size === 0) {
    return jsonResponse(
      {
        error: "Мониторинг не настроен: задайте BOT_STATUS_ADMIN_IDS в секретах Cloudflare Pages.",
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
  if (identity.userId === null || !admins.has(String(identity.userId))) {
    return jsonResponse({ error: "Доступ к мониторингу разрешён только операторам QUASAR." }, 403);
  }
  const retryAfter = takeRateLimit(`user:${identity.userId}`, MAX_REQUESTS_PER_WINDOW);
  if (retryAfter > 0) {
    return jsonResponse({ error: "Слишком частые запросы мониторинга. Повторите позже." }, 429, {
      "Retry-After": String(retryAfter),
    });
  }

  const workerHealthUrl = env.WORKER_HEALTH_URL || DEFAULT_WORKER_HEALTH_URL;
  const [bot, webhook, worker] = await Promise.all([
    telegramCall(env.BOT_TOKEN, "getMe"),
    telegramCall(env.BOT_TOKEN, "getWebhookInfo"),
    fetchJson(workerHealthUrl, { method: "GET" }),
  ]);

  const hook = webhook.ok ? webhook.result : null;
  const lastErrorDate = typeof hook?.last_error_date === "number" ? hook.last_error_date : null;

  return jsonResponse({
    checkedAt: new Date().toISOString(),
    bot: bot.ok
      ? { ok: true, username: bot.result.username, latencyMs: bot.latencyMs }
      : { ok: false, error: redactUrls(bot.error) },
    webhook: webhook.ok
      ? {
          ok: true,
          urlHost: hostOf(hook.url),
          pendingUpdateCount:
            typeof hook.pending_update_count === "number" ? hook.pending_update_count : null,
          lastErrorMessage: redactUrls(hook.last_error_message),
          lastErrorDate: lastErrorDate ? new Date(lastErrorDate * 1000).toISOString() : null,
          maxConnections: typeof hook.max_connections === "number" ? hook.max_connections : null,
          allowedUpdates: Array.isArray(hook.allowed_updates) ? hook.allowed_updates : null,
          latencyMs: webhook.latencyMs,
        }
      : { ok: false, error: redactUrls(webhook.error) },
    worker: worker.ok
      ? { ok: true, response: "ok", latencyMs: worker.latencyMs }
      : { ok: false, error: redactUrls(worker.error || `HTTP ${worker.status}`) },
  });
}

export function onRequest(context) {
  if (context.request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "GET" });
  }
  return onRequestGet(context);
}
