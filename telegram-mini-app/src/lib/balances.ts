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
    || (typeof amount === 'string' && /^\\d+$/.test(amount));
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
    if (typeof payload?.fetchedAt !== 'string' || typeof payload?.balances !== 'object' || payload.balances === null) {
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
    const load = () => {
      setState((previous) => ({ ...previous, loading: previous.data === null }));
      fetchAddressBalances(walletAddress)
        .then((payload) => {
          if (!cancelled) setState({ data: payload, loading: false, error: null });
        })
        .catch((reason: unknown) => {
          if (!cancelled) {
            setState((previous) => ({
              data: previous.data,
              loading: false,
              error: reason instanceof Error ? reason.message : 'Не удалось загрузить балансы',
            }));
          }
        });
    };
    load();
    if (pollIntervalMs > 0) {
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') load();
      }, pollIntervalMs);
      return () => {
        cancelled = true;
        window.clearInterval(timer);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [enabled, walletAddress, pollIntervalMs, refreshKey]);

  return state;
}
