import { useCallback, useEffect, useRef, useState } from 'react';
import { QSR_DECIMALS } from '../../data/contracts';
import { fetchProtocolSnapshot } from '../toncenter';
import { fetchAddressBalances } from '../balances';
import {
  buildAiLayerState,
  pushSample,
  type AiLayerState,
  type MetricSample,
} from './signals';

const UNIT = 10n ** BigInt(QSR_DECIMALS);
const POLL_INTERVAL_MS = 30_000;
const HISTORY_STORAGE_KEY = 'quasar:ai-layer:history:v1';

function toNumber(raw: bigint): number {
  return Number(raw) / Number(UNIT);
}

function loadHistory(): Record<string, MetricSample[]> {
  if (typeof window === 'undefined') return {};
  try {
    const serialized = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!serialized) return {};
    const parsed = JSON.parse(serialized) as Record<string, MetricSample[]>;
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function saveHistory(history: Record<string, MetricSample[]>) {
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
  } catch {
    // localStorage может быть недоступен в webview Telegram — живые чтения это не ломает.
  }
}

export interface AiLayerHook {
  state: AiLayerState | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  lastPolledAt: Date | null;
}

/**
 * Собственный AI-слой QUASAR: опрашивает живые данные testnet (protocol
 * snapshot + балансы контрактов) каждые 30 секунд, накапливает историю
 * метрик и локально считает сигналы, тренды, аномалии и прогноз.
 * Никаких API-ключей, LLM-токенов и внешних AI-сервисов.
 */
export function useAiLayer(): AiLayerHook {
  const [state, setState] = useState<AiLayerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastPolledAt, setLastPolledAt] = useState<Date | null>(null);
  const historyRef = useRef<Record<string, MetricSample[]>>(loadHistory());
  const inFlight = useRef(false);

  const poll = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const results = await Promise.allSettled([
        fetchProtocolSnapshot(),
        fetchAddressBalances(),
      ]);
      const snapshot = results[0].status === 'fulfilled' ? results[0].value : null;
      const balances = results[1].status === 'fulfilled' ? results[1].value : null;
      if (results[0].status === 'rejected' && results[1].status === 'rejected') {
        const reason = results[0].reason;
        setError(reason instanceof Error ? reason.message : 'Не удалось прочитать данные testnet');
      } else {
        setError(null);
      }

      if (snapshot) {
        const t = snapshot.fetchedAt.getTime();
        historyRef.current = {
          ...historyRef.current,
          tonReserve: pushSample(historyRef.current.tonReserve ?? [], toNumber(snapshot.tonReserve), t),
          qsrReserve: pushSample(historyRef.current.qsrReserve ?? [], toNumber(snapshot.qsrReserve), t),
          lpSupply: pushSample(historyRef.current.lpSupply ?? [], toNumber(snapshot.lpSupply), t),
          farmStaked: pushSample(historyRef.current.farmStaked ?? [], toNumber(snapshot.farmStaked), t),
        };
        saveHistory(historyRef.current);
      }

      setState(buildAiLayerState(snapshot, balances, historyRef.current));
      setLastPolledAt(new Date());
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void poll();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void poll();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [poll]);

  return { state, loading, error, refresh: () => void poll(), lastPolledAt };
}
