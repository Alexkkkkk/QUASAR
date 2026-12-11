import { useCallback, useEffect, useRef, useState } from 'react';
import { CONTRACTS } from '../data/contracts';
import { fetchProtocolSnapshot, formatCoins, type ProtocolSnapshot } from '../lib/toncenter';
import { fetchAddressBalances, type BalancesPayload } from '../lib/balances';
import { getInitData } from '../lib/telegram';

const API_BASE = 'https://quasar-bot.quasar-kander.workers.dev';
const SNAPSHOT_INTERVAL_MS = 30_000;
const INSIGHT_INTERVAL_MS = 60_000;

interface InsightState {
  text: string;
  generatedAt: string | null;
}

function buildMetricsPayload(snapshot: ProtocolSnapshot | null, balances: BalancesPayload | null) {
  if (!snapshot && !balances) return null;
  const contractBalances: Record<string, { ton: string | null; qsr: string | null; error?: string }> = {};
  for (const contract of CONTRACTS) {
    const entry = balances?.balances[contract.address];
    if (entry) contractBalances[contract.name] = { ton: entry.ton, qsr: entry.qsr, error: entry.error };
  }
  const walletEntry = balances
    ? Object.entries(balances.balances).find(([address]) => !CONTRACTS.some((c) => c.address === address))
    : undefined;
  if (walletEntry) contractBalances['User wallet'] = walletEntry[1];

  return {
    fetchedAt: (snapshot?.fetchedAt ?? (balances ? new Date(balances.fetchedAt) : null))?.toISOString() ?? '',
    tonReserve: snapshot ? formatCoins(snapshot.tonReserve) : '',
    qsrReserve: snapshot ? formatCoins(snapshot.qsrReserve) : '',
    lpSupply: snapshot ? snapshot.lpSupply.toLocaleString('ru-RU') : '',
    farmStaked: snapshot ? formatCoins(snapshot.farmStaked) : '',
    stale: snapshot?.stale === true || balances?.stale === true,
    balances: contractBalances,
  };
}

// Локальная сводка по живым метрикам: работает даже там, где LLM-слой недоступен
// (веб-превью, лимит запросов, воркер без Workers AI) — панель не остаётся пустой.
function buildLocalDigest(snapshot: ProtocolSnapshot | null, balances: BalancesPayload | null): string {
  const parts: string[] = [];
  if (snapshot) {
    parts.push(`LP ${snapshot.lpSupply.toLocaleString('ru-RU')}`);
    parts.push(`резерв пула ${formatCoins(snapshot.tonReserve)} TON / ${formatCoins(snapshot.qsrReserve)} QSR`);
    parts.push(`в фарминге ${formatCoins(snapshot.farmStaked)} QSR`);
    if (snapshot.stale) parts.push('данные из кэша');
  }
  if (balances) {
    const entries = Object.values(balances.balances);
    const read = entries.filter((entry) => entry.ton !== null).length;
    parts.push(`балансы прочитаны у ${read} из ${entries.length} адресов`);
    if (balances.stale) parts.push('балансы из кэша');
  }
  return parts.join(' · ');
}

export function AiInsights() {
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot | null>(null);
  const [balances, setBalances] = useState<BalancesPayload | null>(null);
  const [insight, setInsight] = useState<InsightState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const telegramAvailable = Boolean(getInitData());

  // Свежие метрики складываем в ref, чтобы колбэк запроса не менял identity
  // на каждом опросе и не пересоздавал интервал (иначе 60-секундный таймер
  // сбрасывался каждые 30 секунд и AI-слой не обновлялся по расписанию).
  const latest = useRef<{ snapshot: ProtocolSnapshot | null; balances: BalancesPayload | null }>({
    snapshot: null,
    balances: null,
  });
  latest.current = { snapshot, balances };

  const requestInsight = useCallback(async () => {
    if (inFlight.current || !telegramAvailable) return;
    const metrics = buildMetricsPayload(latest.current.snapshot, latest.current.balances);
    if (!metrics) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE}/api/ai/insights`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Telegram-Init-Data': getInitData() ?? '',
        },
        body: JSON.stringify({ metrics }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = String((data as { error?: string }).error || 'AI-слой недоступен');
        throw new Error(`HTTP ${response.status}: ${detail}`);
      }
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

  // Live on-chain reads: protocol snapshot + contract balances, polled like the rest of the dashboard.
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchProtocolSnapshot().then((value) => { if (!cancelled) setSnapshot(value); }).catch(() => {});
      fetchAddressBalances().then((value) => { if (!cancelled) setBalances(value); }).catch(() => {});
    };
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, SNAPSHOT_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // AI layer reacts to fresh data: regenerate the insight when metrics change.
  // Колбэк стабилен, поэтому интервал живёт до размонтирования.
  useEffect(() => {
    if (!telegramAvailable) return;
    void requestInsight();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void requestInsight();
    }, INSIGHT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [requestInsight, telegramAvailable]);

  const digest = buildLocalDigest(snapshot, balances);
  const liveValues = Boolean(snapshot || balances);

  return (
    <section className="panel ai-insights-panel" aria-label="AI-аналитика QUASAR в реальном времени">
      <div className="protocol-panel-head">
        <div>
          <span className={`live-read-dot${busy ? ' pulse' : ''}`} />
          <span className="card-kicker">AI LAYER · LIVE METRICS</span>
        </div>
        <button
          type="button"
          className="refresh-button"
          onClick={() => void requestInsight()}
          disabled={busy || !telegramAvailable}
          aria-label="Обновить AI-сводку"
        >
          <span>{busy ? 'Анализирую…' : 'Обновить'}</span>
        </button>
      </div>

      {insight ? (
        <p className="ai-insight-text" role="status" aria-live="polite">
          {insight.text}
        </p>
      ) : liveValues ? (
        <p className={`ai-insight-text${digest ? '' : ' muted'}`} role="status" aria-live="polite">
          {digest || 'Метрики получены, разбор формируется…'}
        </p>
      ) : (
        <p className="ai-insight-text muted" role="status">
          AI-слой читает живые метрики TON testnet…
        </p>
      )}

      {!telegramAvailable && (
        <p className="ai-insight-note" role="status">
          Развёрнутый LLM-разбор доступен внутри Telegram. Выше — локальная сводка по тем же он-чейн метрикам.
        </p>
      )}

      {error && <p className="ai-error" role="status">⚠️ {error} Повтор — кнопкой «Обновить» или автоматически через 60 сек.</p>}

      <div className="read-only-footer">
        <span>llama-3.3-70b · poolInfo · getAddressBalance</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только чтение</span>
      </div>
    </section>
  );
}
