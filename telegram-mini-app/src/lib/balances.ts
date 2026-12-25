import { useEffect, useState } from 'react';

const REQUEST_TIMEOUT_MS = 20_000;
const UNIT = 10n ** 9n;

export interface AddressBalance {
  ton: string | null;
  qsr: string | null;
  error?: string;
}

export interface BalancesPayload {
  balances: Record<string, AddressBalance>;
  fetchedAt: string;
  stale?: boolean;
}

type BalancesPayloadInput = {
  balances?: unknown;
  fetchedAt?: unknown;
  stale?: unknown;
};

function isAddressBalance(value: unknown): value is AddressBalance {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const validAmount = (amount: unknown) => amount === null
    || (typeof amount === 'string' && /^\d+$/.test(amount));
  return validAmount(candidate.ton) && validAmount(candidate.qsr)
    && (candidate.error === undefined || typeof candidate.error === 'string');
}

export async function fetchAddressBalances(walletAddress?: string): Promise<BalancesPayload> {
  const url = new URL('/api/address-balances', window.location.origin);
  if (walletAddress) url.searchParams.set('address', walletAddress);

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('Сервер балансов не ответил за 20 секунд');
      }
      throw error;
    }

    const payload = await response.json().catch(() => null) as BalancesPayloadInput | null;
    if (!response.ok) {
      const message = typeof payload?.balances === 'undefined' && typeof payload === 'object' && payload !== null
        ? String((payload as Record<string, unknown>).error ?? `HTTP ${response.status}`)
        : `Ошибка сервера балансов: HTTP ${response.status}`;
      throw new Error(message);
    }
    if (typeof payload?.fetchedAt !== 'string' || Number.isNaN(Date.parse(payload.fetchedAt))
      || typeof payload?.balances !== 'object' || payload.balances === null || Array.isArray(payload.balances)) {
      throw new Error('Сервер вернул неполные данные балансов');
    }
    const balances: Record<string, AddressBalance> = {};
    for (const [address, value] of Object.entries(payload.balances)) {
      if (isAddressBalance(value)) balances[address] = value;
    }
    return { balances, fetchedAt: payload.fetchedAt, stale: payload.stale === true };
  } finally {
    window.clearTimeout(timeout);
  }
}

export function formatTonAmount(raw: string): string {
  const value = BigInt(raw);
  const whole = value / UNIT;
  const fractional = (value % UNIT).toString().padStart(9, '0').slice(0, 4).replace(/0+$/, '');
  const formattedWhole = whole.toLocaleString('ru-RU');
  return fractional ? `${formattedWhole},${fractional}` : formattedWhole;
}

export interface AddressBalancesState {
  data: BalancesPayload | null;
  loading: boolean;
  error: string | null;
}

export function useAddressBalances(
  enabled: boolean,
  walletAddress?: string,
  pollIntervalMs = 0,
  refreshKey = 0,
): AddressBalancesState {
  const [state, setState] = useState<AddressBalancesState>({ data: null, loading: enabled, error: null });

  useEffect(() => {
    if (!enabled) {
      setState({ data: null, loading: false, error: null });
      return;
    }

    let cancelled = false;
    let inFlight = false;

    const load = async () => {
      if (cancelled || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      setState((previous) => ({ ...previous, loading: previous.data === null }));
      try {
        const payload = await fetchAddressBalances(walletAddress);
        if (!cancelled) setState({ data: payload, loading: false, error: null });
      } catch (reason) {
        if (!cancelled) {
          setState((previous) => ({
            data: previous.data,
            loading: false,
            error: reason instanceof Error ? reason.message : 'Не удалось загрузить балансы',
          }));
        }
      } finally {
        inFlight = false;
      }
    };

    void load();
    const timer = pollIntervalMs > 0
      ? window.setInterval(() => void load(), pollIntervalMs)
      : undefined;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const onOnline = () => void load();

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled, walletAddress, pollIntervalMs, refreshKey]);

  return state;
}
