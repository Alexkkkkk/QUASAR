import { CONTRACTS, QSR_DECIMALS } from '../data/contracts';

const TESTNET_RPC = 'https://testnet.toncenter.com/api/v2/jsonRPC';
const DEFI_ADDRESS = CONTRACTS.find((contract) => contract.name === 'QuasarDeFi')!.address;
const UNIT = 10n ** BigInt(QSR_DECIMALS);
const MIN_REQUEST_INTERVAL_MS = 1_100;
const INITIAL_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 60_000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1_000;
const REQUEST_TIMEOUT_MS = 12_000;
const SNAPSHOT_STORAGE_KEY = `quasar:protocol-snapshot:testnet:${DEFI_ADDRESS}:v1`;

export interface ProtocolSnapshot {
  lpSupply: bigint;
  tonReserve: bigint;
  qsrReserve: bigint;
  farmStaked: bigint;
  fetchedAt: Date;
}

export class ToncenterRateLimitError extends Error {
  constructor(public readonly retryAfterMs: number) {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1_000));
    super(`Toncenter ограничил частоту запросов (HTTP 429). Повтор через ${seconds} сек.`);
    this.name = 'ToncenterRateLimitError';
  }
}

type ToncenterStackItem = [string, string] | { value?: unknown };
type ToncenterPayload = {
  code?: number;
  ok?: boolean;
  error?: { code?: number; message?: string };
  result?: string | {
    description?: string;
    exit_code?: number;
    stack?: unknown;
  };
};

let lastRequestStartedAt = 0;
let cooldownUntil = 0;
let consecutiveRateLimits = 0;
let inFlightSnapshot: Promise<ProtocolSnapshot> | null = null;

function readInteger(item: ToncenterStackItem | undefined, method: string): bigint {
  if (item === undefined) throw new Error(`${method}: ответ не содержит ожидаемое поле`);
  const raw = Array.isArray(item) ? item[1] : item.value;
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'bigint') {
    return BigInt(raw);
  }
  throw new Error(`${method}: некорректное числовое значение`);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function retryAfterFromHeader(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function rateLimitError(retryAfterMs: number): ToncenterRateLimitError {
  const boundedDelay = Math.min(MAX_RETRY_AFTER_MS, Math.max(INITIAL_BACKOFF_MS, retryAfterMs));
  cooldownUntil = Math.max(cooldownUntil, Date.now() + boundedDelay);
  return new ToncenterRateLimitError(cooldownUntil - Date.now());
}

async function waitForRequestSlot(): Promise<void> {
  const cooldown = cooldownUntil - Date.now();
  if (cooldown > 0) throw new ToncenterRateLimitError(cooldown);

  const spacing = MIN_REQUEST_INTERVAL_MS - (Date.now() - lastRequestStartedAt);
  if (spacing > 0) await delay(spacing);

  const remainingCooldown = cooldownUntil - Date.now();
  if (remainingCooldown > 0) throw new ToncenterRateLimitError(remainingCooldown);
  lastRequestStartedAt = Date.now();
}

async function runGetter(method: 'poolInfo' | 'farmInfo'): Promise<ToncenterStackItem[]> {
  await waitForRequestSlot();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(TESTNET_RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          id: `quasar-${method}`,
          jsonrpc: '2.0',
          method: 'runGetMethod',
          params: { address: DEFI_ADDRESS, method, stack: [] },
        }),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('Toncenter не ответил за 12 секунд');
      }
      throw error;
    }

    let payload: ToncenterPayload = {};
    try {
      payload = await response.json() as ToncenterPayload;
    } catch {
      if (response.status !== 429) throw new Error(`Toncenter вернул HTTP ${response.status} без JSON-ответа`);
    }

    const isRateLimited = response.status === 429
      || payload.code === 429
      || payload.error?.code === 429
      || payload.result === 'Ratelimit exceed';

    if (isRateLimited) {
      const fallback = Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * 2 ** consecutiveRateLimits);
      consecutiveRateLimits += 1;
      throw rateLimitError(Math.max(fallback, retryAfterFromHeader(response.headers.get('Retry-After')) ?? 0));
    }

    const result = typeof payload.result === 'object' && payload.result !== null ? payload.result : null;
    if (!response.ok || !Array.isArray(result?.stack) || result.exit_code !== 0) {
      throw new Error(payload.error?.message ?? result?.description ?? `HTTP ${response.status}`);
    }

    return result.stack as ToncenterStackItem[];
  } finally {
    window.clearTimeout(timeout);
  }
}

async function loadProtocolSnapshot(): Promise<ProtocolSnapshot> {
  // Toncenter's unauthenticated limit is 1 request/second. Keep the two getters
  // sequential and leave a safety margin instead of bursting with Promise.all.
  const pool = await runGetter('poolInfo');
  const farm = await runGetter('farmInfo');
  consecutiveRateLimits = 0;
  return {
    lpSupply: readInteger(pool[0], 'poolInfo'),
    tonReserve: readInteger(pool[1], 'poolInfo'),
    qsrReserve: readInteger(pool[2], 'poolInfo'),
    farmStaked: readInteger(farm[0], 'farmInfo'),
    fetchedAt: new Date(),
  };
}

export function fetchProtocolSnapshot(): Promise<ProtocolSnapshot> {
  if (inFlightSnapshot) return inFlightSnapshot;
  const request = loadProtocolSnapshot().finally(() => {
    if (inFlightSnapshot === request) inFlightSnapshot = null;
  });
  inFlightSnapshot = request;
  return request;
}

export function readCachedProtocolSnapshot(): ProtocolSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const serialized = window.localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!serialized) return null;
    const value = JSON.parse(serialized) as Record<string, unknown>;
    if (typeof value.lpSupply !== 'string'
      || typeof value.tonReserve !== 'string'
      || typeof value.qsrReserve !== 'string'
      || typeof value.farmStaked !== 'string'
      || typeof value.fetchedAt !== 'string') return null;
    const fetchedAt = new Date(value.fetchedAt);
    if (Number.isNaN(fetchedAt.getTime())) return null;
    return {
      lpSupply: BigInt(value.lpSupply),
      tonReserve: BigInt(value.tonReserve),
      qsrReserve: BigInt(value.qsrReserve),
      farmStaked: BigInt(value.farmStaked),
      fetchedAt,
    };
  } catch {
    return null;
  }
}

export function cacheProtocolSnapshot(snapshot: ProtocolSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify({
      lpSupply: snapshot.lpSupply.toString(),
      tonReserve: snapshot.tonReserve.toString(),
      qsrReserve: snapshot.qsrReserve.toString(),
      farmStaked: snapshot.farmStaked.toString(),
      fetchedAt: snapshot.fetchedAt.toISOString(),
    }));
  } catch {
    // Storage can be unavailable in Telegram's webview; live reads still work.
  }
}

export function formatCoins(raw: bigint): string {
  const whole = raw / UNIT;
  const fractional = (raw % UNIT).toString().padStart(QSR_DECIMALS, '0').slice(0, 4).replace(/0+$/, '');
  const formattedWhole = whole.toLocaleString('ru-RU');
  return fractional ? `${formattedWhole},${fractional}` : formattedWhole;
}
