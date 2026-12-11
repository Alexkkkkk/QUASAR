import { useEffect, useState } from 'react';
import { CONTRACTS } from '../data/contracts';
import { fetchProtocolSnapshot, formatCoins, type ProtocolSnapshot } from '../lib/toncenter';
import { fetchAddressBalances, type BalancesPayload } from '../lib/balances';
import { useAiInsight } from '../lib/aiInsight';

const SNAPSHOT_INTERVAL_MS = 30_000;
const INSIGHT_INTERVAL_MS = 60_000;

export function buildMetricsPayload(snapshot: ProtocolSnapshot | null, balances: BalancesPayload | null) {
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
    kind: 'protocol',
    fetchedAt: (snapshot?.fetchedAt ?? (balances ? new Date(balances.fetchedAt) : null))?.toISOString() ?? '',
    tonReserve: snapshot ? formatCoins(snapshot.tonReserve) : '',
    qsrReserve: snapshot ? formatCoins(snapshot.qsrReserve) : '',
    lpSupply: snapshot ? snapshot.lpSupply.toLocaleString('ru-RU') : '',
    farmStaked: snapshot ? formatCoins(snapshot.farmStaked) : '',
    stale: snapshot?.stale === true || balances?.stale === true,
    balances: contractBalances,
  };
}

export function AiInsights() {
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot | null>(null);
  const [balances, setBalances] = useState<BalancesPayload | null>(null);
  const metrics = buildMetricsPayload(snapshot, balances);
  const { insight, busy, error, refresh, telegramAvailable } = useAiInsight(metrics, INSIGHT_INTERVAL_MS);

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
          onClick={() => void refresh()}
          disabled={busy || !telegramAvailable}
          aria-label="Обновить AI-сводку"
        >
          <span>{busy ? 'Анализирую…' : 'Обновить'}</span>
        </button>
      </div>

      {!telegramAvailable ? (
        <p className="ai-insight-text muted" role="status">
          AI-аналитика работает внутри Telegram: откройте mini-app через Telegram, чтобы AI-слой читал живые метрики testnet.
        </p>
      ) : insight ? (
        <p className="ai-insight-text" role="status" aria-live="polite">
          {insight.text}
        </p>
      ) : (
        <p className="ai-insight-text muted" role="status">
          {busy || !snapshot ? 'AI-слой читает живые метрики TON testnet…' : 'Ожидание первой AI-сводки…'}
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
