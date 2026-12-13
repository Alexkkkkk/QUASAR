import { CONTRACTS } from '../../src/data/contracts';

const RPC_URL = 'https://testnet.toncenter.com/api/v2/jsonRPC';
const V3_JETTON_WALLETS_URL = 'https://testnet.toncenter.com/api/v3/jetton/wallets';
const MASTER_ADDRESS = CONTRACTS.find((contract) => contract.name === 'QuasarMasterCore').address;
const CONTRACT_ADDRESSES = CONTRACTS.map((contract) => contract.address);
const FRESH_TTL_SECONDS = 15;
const STALE_TTL_SECONDS = 3_600;
const MIN_RPC_INTERVAL_MS = 1_100;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_EXTRA_ADDRESSES = 4;
const ADDRESS_PATTERN = /^[A-Za-z0-9_-]{48}$/;
const CACHE_PREFIX = '/__quasar-cache/address-balances/v1';

let inFlightTask = null;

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

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cacheKey(requestUrl, suffix) {
  return new Request(new URL(`${CACHE_PREFIX}${suffix}`, requestUrl).toString(), { method: 'GET' });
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

function hashKeyPart(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}

const RATE_LIMIT_RETRY_MS = 3_000;

// Возвращает сырой result из v2 jsonRPC. Важно: `getAddressBalance` отвечает
// простой десятичной строкой, а не getter-стеком, поэтому проверять
// Array.isArray(result.stack) здесь нельзя — иначе любой успешный ответ
// падал с «Toncenter HTTP 200» и в UI печаталось «н/д».
async function rpcCall(method, params, apiKey, attempt = 0) {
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
        method,
        params,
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
      // Без TONCENTER_API_KEY публичный лимит Toncenter частый: одна повторная
      // попытка после короткой паузы спасает часть адресов от «н/д».
      if (attempt === 0) {
        await delay(RATE_LIMIT_RETRY_MS);
        return rpcCall(method, params, apiKey, attempt + 1);
      }
      throw new RpcError('Toncenter временно ограничил частоту запросов (HTTP 429)', 429, retryAfter);
    }

    const result = payload?.result;
    if (!response.ok || result === undefined || result === null) {
      throw new RpcError(payload?.error?.message ?? `Toncenter HTTP ${response.status}`);
    }
    return result;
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

// Поддерживаем оба формата ответа Toncenter:
//  • getAddressBalance  → "1394067367" (строка)
//  • getAddressInformation → { balance: "1394067367", state, code, ... }
//  • runGetMethod-стек → [{ type: 'num', value: '...' }]
function extractNumber(result, method) {
  let value;
  if (typeof result === 'string' || typeof result === 'number' || typeof result === 'bigint') {
    value = result;
  } else if (Array.isArray(result)) {
    const item = result[0];
    value = Array.isArray(item) ? item[1] : item?.value;
  } else if (result && typeof result === 'object') {
    value = result.balance ?? result.value;
  }
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    throw new RpcError(`${method}: некорректный числовой ответ`);
  }
  return BigInt(value).toString();
}

async function getTonBalance(address, apiKey) {
  try {
    const result = await rpcCall('getAddressBalance', { address }, apiKey);
    return extractNumber(result, 'getAddressBalance');
  } catch (error) {
    // Фолбэк: некоторые зеркала v2 поддерживают только getAddressInformation.
    if (!(error instanceof RpcError) || error.status === 429) throw error;
    const result = await rpcCall('getAddressInformation', { address }, apiKey);
    return extractNumber(result, 'getAddressInformation');
  }
}

async function getQsrBalance(ownerAddress, apiKey) {
  const url = new URL(V3_JETTON_WALLETS_URL);
  url.searchParams.set('owner_address', ownerAddress);
  url.searchParams.set('jetton_address', MASTER_ADDRESS);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: apiKey ? { 'X-API-Key': apiKey } : {},
      signal: controller.signal,
    });
    if (!response.ok) throw new RpcError(`Toncenter v3 вернул HTTP ${response.status}`);
    const payload = await response.json();
    const balance = payload?.jetton_wallets?.[0]?.balance;
    return typeof balance === 'string' ? balance : null;
  } finally {
    clearTimeout(timeout);
  }
}

async function loadBalances(extraAddresses, apiKey) {
  const addresses = [...new Set([...CONTRACT_ADDRESSES, ...extraAddresses])];
  const balances = {};
  for (const [index, address] of addresses.entries()) {
    if (index > 0) await delay(MIN_RPC_INTERVAL_MS);
    const entry = { ton: null, qsr: null };
    try {
      entry.ton = await getTonBalance(address, apiKey);
    } catch (error) {
      entry.error = error instanceof Error ? error.message : 'Ошибка RPC';
    }
    if (extraAddresses.includes(address)) {
      await delay(MIN_RPC_INTERVAL_MS);
      try {
        entry.qsr = await getQsrBalance(address, apiKey);
      } catch {
        // Баланс QSR не критичен: интерфейс покажет только TON.
      }
    }
    balances[address] = entry;
  }
  return { balances, fetchedAt: new Date().toISOString() };
}

export async function onRequestGet({ request, env }) {
  const cache = caches.default;
  const extraAddresses = [...new Set(new URL(request.url).searchParams.getAll('address'))]
    .filter((address) => ADDRESS_PATTERN.test(address))
    .slice(0, MAX_EXTRA_ADDRESSES);
  const keyPart = extraAddresses.length ? `-${hashKeyPart(extraAddresses.join(','))}` : '';
  const freshKey = cacheKey(request.url, `/fresh${keyPart}`);
  const staleKey = cacheKey(request.url, `/stale${keyPart}`);

  const fresh = await getCached(cache, freshKey);
  if (fresh) {
    return new Response(fresh.body, {
      status: fresh.status,
      headers: { ...Object.fromEntries(fresh.headers), 'X-Balance-Cache': 'HIT' },
    });
  }

  const staleResponse = await getCached(cache, staleKey);
  let stalePayload = null;
  if (staleResponse) {
    try { stalePayload = await staleResponse.json(); } catch { stalePayload = null; }
  }

  try {
    const payload = await loadBalances(extraAddresses, env?.TONCENTER_API_KEY);
    await Promise.all([
      storeCached(cache, freshKey, payload, FRESH_TTL_SECONDS),
      storeCached(cache, staleKey, payload, STALE_TTL_SECONDS),
    ]);
    return jsonResponse(payload, 200, {
      'Cache-Control': 'public, max-age=0, s-maxage=5',
      'X-Balance-Cache': 'MISS',
    });
  } catch (error) {
    if (stalePayload) {
      return jsonResponse({ ...stalePayload, stale: true }, 200, {
        'Cache-Control': 'public, max-age=0, s-maxage=5',
        'X-Balance-Cache': 'STALE',
      });
    }
    const status = error instanceof RpcError ? error.status : 502;
    const retryAfter = error instanceof RpcError ? error.retryAfterSeconds : 10;
    return jsonResponse({
      error: error instanceof Error ? error.message : 'Не удалось прочитать балансы TON testnet',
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
