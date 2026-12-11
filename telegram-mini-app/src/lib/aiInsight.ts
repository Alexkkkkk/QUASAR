import { useCallback, useEffect, useRef, useState } from 'react';
import { getInitData } from './telegram';

const API_BASE = 'https://quasar-bot.quasar-kander.workers.dev';

export interface AiInsightState {
  text: string;
  generatedAt: string | null;
}

interface UseAiInsightResult {
  insight: AiInsightState | null;
  busy: boolean;
  error: string;
  refresh: () => Promise<void>;
  telegramAvailable: boolean;
}

/**
 * Shared AI-layer hook: periodically sends the latest live metrics snapshot
 * to the Workers AI endpoint and returns the generated summary. Polling is
 * paused while the mini-app is hidden, same as the rest of the dashboard.
 * The interval cadence is independent of how often metrics update, so data
 * polls never multiply AI requests.
 */
export function useAiInsight(metrics: Record<string, unknown> | null, intervalMs = 90_000): UseAiInsightResult {
  const [insight, setInsight] = useState<AiInsightState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const firedOnce = useRef(false);
  const metricsRef = useRef(metrics);
  metricsRef.current = metrics;
  const telegramAvailable = Boolean(getInitData());
  const hasMetrics = metrics !== null;

  const request = useCallback(async () => {
    const current = metricsRef.current;
    if (inFlight.current || !telegramAvailable || !current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE}/api/ai/insights`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Telegram-Init-Data': getInitData() ?? '',
        },
        body: JSON.stringify({ metrics: current }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String((data as { error?: string }).error || 'AI-слой недоступен'));
      setInsight({
        text: String((data as { insight?: string }).insight || 'AI не вернул сводку.'),
        generatedAt: typeof (data as { generatedAt?: string }).generatedAt === 'string'
          ? (data as { generatedAt: string }).generatedAt
          : new Date().toISOString(),
      });
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Неизвестная ошибка AI-слоя');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [telegramAvailable]);

  // Steady cadence per surface (60–120 s), regardless of data-poll frequency.
  useEffect(() => {
    if (!telegramAvailable) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && metricsRef.current) void request();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [telegramAvailable, request, intervalMs]);

  // First summary as soon as the first live metrics arrive.
  useEffect(() => {
    if (!telegramAvailable || !hasMetrics || firedOnce.current) return;
    firedOnce.current = true;
    void request();
  }, [hasMetrics, telegramAvailable, request]);

  return { insight, busy, error, refresh: request, telegramAvailable };
}
