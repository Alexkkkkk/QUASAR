// Серверный мониторинг бота QUASAR для Mini App.
// BOT_TOKEN живёт только в секретах Cloudflare Pages и никогда не попадает в
// клиент. Доступ к эндпоинту выдаётся только после проверки подписи Telegram
// initData (HMAC-SHA256, https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
const WORKER_HEALTH_URL = 'https://quasar-bot.quasar-kander.workers.dev/';
const TELEGRAM_API_BASE = 'https://api.telegram.org';
const AUTH_DATE_MAX_AGE_SECONDS = 86_400;
const UPSTREAM_TIMEOUT_MS = 10_000;

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Проверка подписи initData: secret = HMAC_SHA256("WebAppData", bot_token),
// hash = HMAC_SHA256(secret, data_check_string).
async function verifyInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const encoder = new TextEncoder();
  try {
    const secretKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode('WebAppData'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const secret = await crypto.subtle.sign('HMAC', secretKey, encoder.encode(botToken));
    const signKey = await crypto.subtle.importKey(
      'raw',
      secret,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const computed = await crypto.subtle.sign('HMAC', signKey, encoder.encode(dataCheckString));
    if (bytesToHex(computed) !== hash.toLowerCase()) return null;
    const authDate = Number(params.get('auth_date'));
    if (!Number.isSafeInteger(authDate)) return null;
    const ageSeconds = Math.floor(Date.now() / 1000) - authDate;
    if (ageSeconds < -300 || ageSeconds > AUTH_DATE_MAX_AGE_SECONDS) return null;
    let user = null;
    try {
      user = JSON.parse(params.get('user') || 'null');
    } catch {
      user = null;
    }
    return { userId: typeof user?.id === 'number' ? user.id : null, authDate };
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
      error: error instanceof DOMException && error.name === 'AbortError'
        ? 'нет ответа за 10 секунд'
        : error instanceof Error
          ? error.message
          : 'сетевая ошибка',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function telegramCall(botToken, method) {
  const response = await fetchJson(`${TELEGRAM_API_BASE}/bot${botToken}/${method}`, { method: 'GET' });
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
    return jsonResponse({
      error: 'Мониторинг не настроен: BOT_TOKEN отсутствует в секретах Cloudflare Pages.',
    }, 503);
  }
  const identity = await verifyInitData(request.headers.get('X-Telegram-Init-Data') || '', env.BOT_TOKEN);
  if (!identity) {
    return jsonResponse({
      error: 'Доступ только через Telegram Mini App: подпись initData не прошла проверку.',
    }, 401);
  }

  const [bot, webhook, worker] = await Promise.all([
    telegramCall(env.BOT_TOKEN, 'getMe'),
    telegramCall(env.BOT_TOKEN, 'getWebhookInfo'),
    fetchJson(WORKER_HEALTH_URL, { method: 'GET' }),
  ]);

  const hook = webhook.ok ? webhook.result : null;
  const lastErrorDate = typeof hook?.last_error_date === 'number' ? hook.last_error_date : null;

  return jsonResponse({
    checkedAt: new Date().toISOString(),
    auth: { userId: identity.userId, initDataAgeSeconds: Math.floor(Date.now() / 1000) - identity.authDate },
    bot: bot.ok
      ? { ok: true, id: bot.result.id, username: bot.result.username, latencyMs: bot.latencyMs }
      : { ok: false, error: bot.error },
    webhook: webhook.ok
      ? {
          ok: true,
          url: hook.url || null,
          pendingUpdateCount: typeof hook.pending_update_count === 'number' ? hook.pending_update_count : null,
          lastErrorMessage: hook.last_error_message || null,
          lastErrorDate: lastErrorDate ? new Date(lastErrorDate * 1000).toISOString() : null,
          maxConnections: typeof hook.max_connections === 'number' ? hook.max_connections : null,
          allowedUpdates: Array.isArray(hook.allowed_updates) ? hook.allowed_updates : null,
          latencyMs: webhook.latencyMs,
        }
      : { ok: false, error: webhook.error },
    worker: worker.ok
      ? { ok: true, url: WORKER_HEALTH_URL, response: 'ok', latencyMs: worker.latencyMs }
      : { ok: false, url: WORKER_HEALTH_URL, error: worker.error || `HTTP ${worker.status}` },
  });
}

export function onRequest(context) {
  if (context.request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
  }
  return onRequestGet(context);
}
