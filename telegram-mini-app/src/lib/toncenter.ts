import { CONTRACTS, QSR_DECIMALS } from '../data/contracts';

const DEFI_ADDRESS = CONTRACTS.find((contract) => contract.name === 'QuasarDeFi')!.address;
const UNIT = 10n ** BigInt(QSR_DECIMALS);
const SNAPSHOT_STORAGE_KEY = `quasar:protocol-snapshot:testnet:${DEFI_ADDRESS}:v2`;
const REQUEST_TIMEOUT_MS = 15_000;

export interface ProtocolSnapshot {
  lpSupply: bigint;
  tonReserve: bigint;
  qsrReserve: bigint;
  farmStaked: bigint;
  fetchedAt: Date;
  stale: boolean;
  staleReason?: string;
}

type SnapshotPayload = {
  lpSupply?: unknown;
  tonReserve?: unknown;
  qsrReserve?: unknown;
  farmStaked?: unknown;
  fetchedAt?: unknown;
  stale?: unknown;
  staleReason?: unknown;
  error?: unknown;
  hint?: unknown;
};

let inFlightSnapshot: Promise<ProtocolSnapshot> | null = null;

function parseSnapshot(payload: SnapshotPayload): ProtocolSnapshot {
  if (typeof payload.lpSupply !== 'string'
    || typeof payload.tonReserve !== 'string'
    || typeof payload.qsrReserve !== 'string'
    || typeof payload.farmStaked !== 'string'
    || typeof payload.fetchedAt !== 'string') {
    throw new Error('Сервер вернул неполный снимок данных QUASAR');
  }
  const fetchedAt = new Date(payload.fetchedAt);
  if (Number.isNaN(fetchedAt.getTime())) throw new Error('Сервер вернул некорректное время снимка');
  return {
    lpSupply: BigInt(payload.lpSupply),
    tonReserve: BigInt(payload.tonReserve),
    qsrReserve: BigInt(payload.qsrReserve),
    farmStaked: BigInt(payload.farmStaked),
    fetchedAt,
    stale: payload.stale === true,
    staleReason: typeof payload.staleReason === 'string' ? payload.staleReason : undefined,
  };
}

async function loadProtocolSnapshot(): Promise<ProtocolSnapshot> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch('/api/protocol-snapshot', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('Сервер данных QUASAR не ответил за 15 секунд');
      }
      throw error;
    }

    let payload: SnapshotPayload;
    try {
      payload = await response.json() as SnapshotPayload;
    } catch {
      throw new Error(`Сервер данных QUASAR вернул HTTP ${response.status} без JSON-ответа`);
    }
    if (!response.ok) {
      const message = typeof payload.error === 'string' ? payload.error : `Ошибка сервера данных: HTTP ${response.status}`;
      const hint = typeof payload.hint === 'string' ? payload.hint : '';
      throw new Error(hint ? `${message}. ${hint}` : message);
    }
    return parseSnapshot(payload);
  } finally {
    window.clearTimeout(timeout);
  }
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
      stale: true,
      staleReason: 'Сохранено на устройстве; проверяю обновления сети',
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
