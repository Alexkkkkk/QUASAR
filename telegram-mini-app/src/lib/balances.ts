import { useEffect, useState } from 'react';

const REQUEST_TIMEOUT_MS = 20_000;
const UNIT = 10n ** 9n;
const REALTIME_WS_URL = import.meta.env.VITE_REALTIME_WS_URL as string | undefined;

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
    const balances = Object.fromEntries(
      Object.entries(payload.balances).filter(
        (entry): entry is [string, AddressBalance] => isAddressBalance(entry[1]),
      ),
    ) as Record<string, AddressBalance>;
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

export interface ChainEvent {
  event_id: string;
  type: 'transactions' | 'actions' | 'account_state_change' | 'jettons_change' | 'trace_invalidated';
  finality?: 'pending' | 'confirmed' | 'finalized';
  trace_external_hash_norm?: string;
  transactions?: Array<Record<string, unknown>>;
  actions?: Array<Record<string, unknown>>;
  account?: string;
  jetton?: Record<string, unknown>;
  received_at?: string;
  [key: string]: unknown;
}

export type FeedStatus = 'connecting' | 'connected' | 'reconnecting' | 'not_configured' | 'error';

export interface AddressBalancesState {
  data: BalancesPayload | null;
  loading: boolean;
  error: string | null;
  events: ChainEvent[];
  feedStatus: FeedStatus;
  feedError: string | null;
}

function parseBalancesPayload(value: unknown): BalancesPayload | null {
  if (typeof value !== 'object' || value === null) return null;
  const payload = value as BalancesPayloadInput;
  if (typeof payload.fetchedAt !== 'string' || Number.isNaN(Date.parse(payload.fetchedAt))
    || typeof payload.balances !== 'object' || payload.balances === null || Array.isArray(payload.balances)) return null;
  const balances = Object.fromEntries(
    Object.entries(payload.balances).filter(
      (entry): entry is [string, AddressBalance] => isAddressBalance(entry[1]),
    ),
  ) as Record<string, AddressBalance>;
  return { balances, fetchedAt: payload.fetchedAt, stale: payload.stale === true };
}

type BalanceStore = {
  state: AddressBalancesState;
  listeners: Set<(state: AddressBalancesState) => void>;
  subscribers: number;
  inFlight: boolean;
  timer?: number;
  socket?: WebSocket;
  reconnectTimer?: number;
  reconnectAttempt: number;
  events: ChainEvent[];
  feedStatus: FeedStatus;
  feedError: string | null;
};

const stores = new Map<string, BalanceStore>();

function storeFor(address?: string): BalanceStore {
  const key = address || '__public__';
  let store = stores.get(key);
  if (!store) {
    store = {
      state: {
        data: null, loading: true, error: null, events: [],
        feedStatus: REALTIME_WS_URL ? 'connecting' : 'not_configured', feedError: null,
      },
      listeners: new Set(),
      subscribers: 0,
      inFlight: false,
      reconnectAttempt: 0,
      events: [],
      feedStatus: REALTIME_WS_URL ? 'connecting' : 'not_configured',
      feedError: null,
    };
    stores.set(key, store);
  }
  return store;
}

function connectRealtime(store: BalanceStore, walletAddress?: string): void {
  if (!REALTIME_WS_URL || store.socket || store.subscribers === 0) return;
  try {
    const url = new URL('/ws', REALTIME_WS_URL);
    if (walletAddress) url.searchParams.set('address', walletAddress);
    const socket = new WebSocket(url);
    store.socket = socket;
    socket.onopen = () => {
      store.reconnectAttempt = 0;
      publish(store, { ...store.state, feedStatus: 'connected', feedError: null });
    };
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(String(event.data)) as Record<string, unknown> & { type?: string; data?: unknown; error?: string };
        if (message.type === 'snapshot') {
          const data = parseBalancesPayload(message.data);
          if (data) publish(store, { ...store.state, data, loading: false, error: null });
        } else if (message.type === 'event_snapshot' && Array.isArray(message.events)) {
          const events = message.events.filter((item: unknown): item is ChainEvent =>
            typeof item === 'object' && item !== null && typeof (item as ChainEvent).event_id === 'string'
          ).slice(0, 60);
          publish(store, { ...store.state, events });
        } else if (message.type === 'chain_event' && typeof message.event === 'object' && message.event !== null) {
          const next = message.event as ChainEvent;
          if (next.type === 'trace_invalidated' && next.trace_external_hash_norm) {
            publish(store, {
              ...store.state,
              events: [next, ...store.state.events.filter((item) => item.trace_external_hash_norm !== next.trace_external_hash_norm)].slice(0, 60),
            });
          } else if (typeof next.event_id === 'string') {
            const events = [next, ...store.state.events.filter((item) => item.event_id !== next.event_id)].slice(0, 60);
            publish(store, { ...store.state, events });
          }
        } else if (message.type === 'feed_status') {
          const status = message.status;
          const allowed: FeedStatus[] = ['connecting', 'connected', 'reconnecting', 'not_configured', 'error'];
          if (typeof status === 'string' && allowed.includes(status as FeedStatus)) {
            publish(store, {
              ...store.state,
              feedStatus: status as FeedStatus,
              feedError: typeof message.error === 'string' ? message.error : null,
            });
          }
        } else if (message.type === 'error' && typeof message.error === 'string') {
          publish(store, { ...store.state, loading: false, error: message.error });
        }
      } catch {
        publish(store, { ...store.state, loading: false, feedStatus: 'error', feedError: 'Получено некорректное realtime-сообщение' });
      }
    };
    socket.onclose = () => {
      if (store.socket === socket) store.socket = undefined;
      if (store.subscribers === 0 || store.reconnectTimer !== undefined) return;
      publish(store, { ...store.state, feedStatus: 'reconnecting' });
      const delay = Math.min(1_000 * (2 ** store.reconnectAttempt), 30_000);
      store.reconnectAttempt += 1;
      store.reconnectTimer = window.setTimeout(() => {
        store.reconnectTimer = undefined;
        connectRealtime(store, walletAddress);
      }, delay);
    };
    socket.onerror = () => socket.close();
  } catch {
    // HTTP polling remains the fallback when realtime transport is unavailable.
  }
}

function publish(store: BalanceStore, state: AddressBalancesState): void {
  store.state = state;
  store.listeners.forEach((listener) => listener(state));
}

async function refreshStore(store: BalanceStore, walletAddress?: string): Promise<void> {
  if (store.inFlight || document.visibilityState === 'hidden') return;
  store.inFlight = true;
  publish(store, { ...store.state, loading: store.state.data === null });
  try {
    const data = await fetchAddressBalances(walletAddress);
    publish(store, { ...store.state, data, loading: false, error: null });
  } catch (reason) {
    publish(store, {
      ...store.state,
      data: store.state.data,
      loading: false,
      error: reason instanceof Error ? reason.message : 'Не удалось загрузить балансы',
    });
  } finally {
    store.inFlight = false;
  }
}

export function useAddressBalances(
  enabled: boolean,
  walletAddress?: string,
  pollIntervalMs = 0,
  refreshKey = 0,
): AddressBalancesState {
  const [state, setState] = useState<AddressBalancesState>(() => storeFor(walletAddress).state);

  useEffect(() => {
    if (!enabled) {
      setState({
        data: null, loading: false, error: null, events: [],
        feedStatus: 'not_configured', feedError: null,
      });
      return;
    }

    const store = storeFor(walletAddress);
    const listener = (next: AddressBalancesState) => setState(next);
    store.listeners.add(listener);
    store.subscribers += 1;
    setState(store.state);

    void refreshStore(store, walletAddress);
    connectRealtime(store, walletAddress);
    if (pollIntervalMs > 0 && store.timer === undefined) {
      store.timer = window.setInterval(() => {
        void refreshStore(store, walletAddress);
      }, pollIntervalMs);
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshStore(store, walletAddress);
    };
    const onOnline = () => void refreshStore(store, walletAddress);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnline);

    return () => {
      store.listeners.delete(listener);
      store.subscribers = Math.max(0, store.subscribers - 1);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
      if (store.subscribers === 0) {
        if (store.timer !== undefined) {
          window.clearInterval(store.timer);
          store.timer = undefined;
        }
        if (store.reconnectTimer !== undefined) {
          window.clearTimeout(store.reconnectTimer);
          store.reconnectTimer = undefined;
        }
        store.socket?.close();
        store.socket = undefined;
      }
    };
  }, [enabled, walletAddress, pollIntervalMs, refreshKey]);

  return state;
}
