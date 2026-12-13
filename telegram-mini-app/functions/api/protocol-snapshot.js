import { CONTRACTS } from '../../src/data/contracts';

const RPC_URL = 'https://testnet.toncenter.com/api/v2/jsonRPC';
const DEFI_ADDRESS = CONTRACTS.find((contract) => contract.name === 'QuasarDeFi').address;
const FRESH_TTL_SECONDS = 20;
const STALE_TTL_SECONDS = 86_400;
const MIN_RPC_INTERVAL_MS = 1_150;
const REQUEST_TIMEOUT_MS = 12_000;
const FRESH_CACHE_KEY = '/__quasar-cache/protocol-snapshot/fresh-v1';
const STALE_CACHE_KEY = '/__quasar-cache/protocol-snapshot/stale-v1';

let inFlightSnapshot = null;

class RpcError extends Error {
  constructor(message, status = 502, retryAfterSeconds = 5) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function cacheKey(requestUrl, keyPath) {
  return new Request(new URL(keyPath, requestUrl).toString(), { method: 'GET' });
}

async function getCached(cache, key) {
  try {
    return await cache.match(key);
  } catch {
    return undefined;
  }
}

async function storeCached(cache, key, body, ttlSeconds) {
  try {
    await cache.put(key, new Response(JSON.stringify(body), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${ttlSeconds}`,
      },
    }));
  } catch {
    // Cache API is a performance layer; live reads must still work without it.
  }
}

async function runGetterOnce(method, apiKey) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(RPC_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'X-API-Key': apiKey } : {}),
      },
      signal: controller.signal,
      body: JSON.stringify({
        id: `quasar-${method}`,
        jsonrpc: '2.0',
        method: 'runGetMethod',
        params: { address: DEFI_ADDRESS, method, stack: [] },
      }),
    });

    let payload;
    try {
      payload = await response.json();
    } catch {
      if (response.status === 429) throw new RpcError('Toncenter ограничил частоту запросов (HTTP 429)', 429, 10);
      throw new RpcError(`Toncenter вернул HTTP ${response.status} без JSON-ответа`);
    }

    const throttled = response.status === 429
      || payload?.code === 429
      || payload?.error?.code === 429
      || payload?.result === 'Ratelimit exceed';
    if (throttled) {
      const retryHeader = Number(response.headers.get('Retry-After'));
      const retryAfter = Number.isFinite(retryHeader) && retryHeader > 0 ? Math.ceil(retryHeader) : 10;
      throw new RpcError('Toncenter временно ограничил частоту запросов (HTTP 429)', 429, retryAfter);
    }

    const result = payload?.result;
    if (!response.ok || !Array.isArray(result?.stack) || result.exit_code !== 0) {
      throw new RpcError(payload?.error?.message ?? result?.description ?? `Toncenter HTTP ${response.status}`);
    }
    return result.stack;
  } catch (error) {
    if (error instanceof RpcError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new RpcError('Toncenter не ответил за 12 секунд', 504, 10);
    }
    throw new RpcError(error instanceof Error ? error.message : 'Ошибка подключения к Toncenter');
  } finally {
    clearTimeout(timeout);
  }
}

async function runGetter(method, apiKey) {
  try {
    return await runGetterOnce(method, apiKey);
  } catch (error) {
    if (!(error instanceof RpcError) || error.status !== 429) throw error;
    await new Promise((resolve) => setTimeout(resolve, Math.max(5_000, error.retryAfterSeconds * 1_000)));
    return runGetterOnce(method, apiKey);
  }
}

function readInteger(item, method) {
  if (item === undefined) throw new RpcError(`${method}: в ответе нет ожидаемого значения`);
  const value = Array.isArray(item) ? item[1] : item?.value;
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    throw new RpcError(`${method}: некорректный числовой ответ`);
  }
  return BigInt(value).toString();
}

async function loadSnapshot(apiKey) {
  const pool = await runGetter('poolInfo', apiKey);
  await new Promise((resolve) => setTimeout(resolve, MIN_RPC_INTERVAL_MS));
  const farm = await runGetter('farmInfo', apiKey);
  return {
    lpSupply: readInteger(pool[0], 'poolInfo'),
    tonReserve: readInteger(pool[1], 'poolInfo'),
    qsrReserve: readInteger(pool[2], 'poolInfo'),
    farmStaked: readInteger(farm[0], 'farmInfo'),
    fetchedAt: new Date().toISOString(),
    stale: false,
  };
}

async function getFreshSnapshot(apiKey) {
  if (inFlightSnapshot) return inFlightSnapshot;
  const task = loadSnapshot(apiKey).finally(() => {
    if (inFlightSnapshot === task) inFlightSnapshot = null;
  });
  inFlightSnapshot = task;
  return task;
}

export async function onRequestGet({ request, env }) {
  const cache = caches.default;
  const freshKey = cacheKey(request.url, FRESH_CACHE_KEY);
  const staleKey = cacheKey(request.url, STALE_CACHE_KEY);

  const fresh = await getCached(cache, freshKey);
  if (fresh) {
    return new Response(fresh.body, {
      status: fresh.status,
      headers: { ...Object.fromEntries(fresh.headers), 'X-Protocol-Cache': 'HIT' },
    });
  }

  const staleResponse = await getCached(cache, staleKey);
  let staleSnapshot = null;
  if (staleResponse) {
    try { staleSnapshot = await staleResponse.json(); } catch { staleSnapshot = null; }
  }

  try {
    const snapshot = await getFreshSnapshot(env?.TONCENTER_API_KEY);
    await Promise.all([
      storeCached(cache, freshKey, snapshot, FRESH_TTL_SECONDS),
      storeCached(cache, staleKey, snapshot, STALE_TTL_SECONDS),
    ]);
    return jsonResponse(snapshot, 200, {
      'Cache-Control': 'public, max-age=0, s-maxage=5',
      'X-Protocol-Cache': 'MISS',
    });
  } catch (error) {
    if (staleSnapshot) {
      return jsonResponse({
        ...staleSnapshot,
        stale: true,
        staleReason: error instanceof Error ? error.message : 'Временная ошибка RPC',
      }, 200, {
        'Cache-Control': 'public, max-age=0, s-maxage=5',
        'X-Protocol-Cache': 'STALE',
      });
    }

    const status = error instanceof RpcError ? error.status : 502;
    const retryAfter = error instanceof RpcError ? error.retryAfterSeconds : 10;
    return jsonResponse({
      error: error instanceof Error ? error.message : 'Не удалось прочитать данные TON testnet',
      ...(status === 429 ? {
        hint: 'Если HTTP 429 повторяется, задайте TONCENTER_API_KEY как Secret для Cloudflare Pages Functions. Не добавляйте ключ во frontend.',
      } : {}),
      retryAfterSeconds: retryAfter,
    }, status === 429 ? 503 : status, {
      'Cache-Control': 'no-store',
      'Retry-After': String(retryAfter),
    });
  }
}

export function onRequest(context) {
  if (context.request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
  }
  return onRequestGet(context);
}
