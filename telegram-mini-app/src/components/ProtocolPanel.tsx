import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cacheProtocolSnapshot,
  fetchProtocolSnapshot,
  formatCoins,
  readCachedProtocolSnapshot,
  type ProtocolSnapshot,
} from '../lib/toncenter';
import { AiInsightLine } from './AiInsightLine';

const AUTO_REFRESH_INTERVAL_MS = 30_000;

interface Metric {
  label: string;
  value: string;
  unit: string;
  accent: string;
}

function formatUpdatedAt(date: Date): string {
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function ProtocolPanel() {
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot | null>(() => readCachedProtocolSnapshot());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => readCachedProtocolSnapshot() === null);
  const refreshInProgress = useRef(false);
  const lastAttemptAt = useRef(0);

  const refresh = useCallback(async (automatic = false) => {
    if (refreshInProgress.current) return;
    const now = Date.now();
    if (automatic && now - lastAttemptAt.current < AUTO_REFRESH_INTERVAL_MS) return;

    lastAttemptAt.current = now;
    refreshInProgress.current = true;
    setLoading(true);
    try {
      const next = await fetchProtocolSnapshot();
      cacheProtocolSnapshot(next);
      setSnapshot(next);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось прочитать данные testnet');
    } finally {
      refreshInProgress.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(true);
    }, AUTO_REFRESH_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refresh(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refresh]);

  const metrics: Metric[] = snapshot ? [
    { label: 'Резерв пула', value: formatCoins(snapshot.tonReserve), unit: 'TON', accent: 'cyan' },
    { label: 'Резерв QSR', value: formatCoins(snapshot.qsrReserve), unit: 'QSR', accent: 'violet' },
    { label: 'LP supply', value: snapshot.lpSupply.toLocaleString('ru-RU'), unit: 'raw', accent: 'blue' },
    { label: 'В фарминге', value: formatCoins(snapshot.farmStaked), unit: 'QSR', accent: 'gold' },
  ] : [
    { label: 'Резерв пула', value: '—', unit: 'TON', accent: 'cyan' },
    { label: 'Резерв QSR', value: '—', unit: 'QSR', accent: 'violet' },
    { label: 'LP supply', value: '—', unit: 'raw', accent: 'blue' },
    { label: 'В фарминге', value: '—', unit: 'QSR', accent: 'gold' },
  ];

  return (
    <section className="panel protocol-panel" aria-label="Данные QUASAR из testnet">
      <div className="protocol-panel-head">
        <div>
          <span className="live-read-dot" />
          <span className="card-kicker">LIVE TESTNET READ</span>
        </div>
        <button type="button" className="refresh-button" onClick={() => void refresh()} disabled={loading} aria-label="Обновить данные протокола">
          <svg className={loading ? 'refresh-icon spinning' : 'refresh-icon'} viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M16.4 8A6.5 6.5 0 0 0 5.2 4.9L3.7 6.4M3.7 6.4V3.7M3.7 6.4h2.7M3.6 12a6.5 6.5 0 0 0 11.2 3.1l1.5-1.5m0 0v2.7m0-2.7h-2.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{loading ? 'Сверяю…' : 'Обновить'}</span>
        </button>
      </div>
      <div className="metrics-grid">
        {metrics.map((metric) => (
          <div className="metric-card" key={metric.label}>
            <span className="metric-label">{metric.label}</span>
            <div className="metric-value-line">
              <strong className={`metric-value ${metric.accent}`}>{metric.value}</strong>
              <span className="metric-unit">{metric.unit}</span>
            </div>
          </div>
        ))}
      </div>
      {error ? (
        <p className="rpc-status error-status" role="status">
          {snapshot ? `Последние успешные данные от ${formatUpdatedAt(snapshot.fetchedAt)}. ` : 'Нет успешного ответа от testnet. '}
          {error} Следующая автоматическая проверка — не позднее чем через 30 сек.
        </p>
      ) : snapshot?.stale ? (
        <p className="rpc-status error-status" role="status">
          Данные из кэша на {formatUpdatedAt(snapshot.fetchedAt)}. {snapshot.staleReason ?? 'Получить более свежий снимок пока не удалось.'}
          {loading ? ' Проверяю обновления…' : ' Повторная проверка — автоматически.'}
        </p>
      ) : (
        <p className="rpc-status" role="status">
          {snapshot ? `Обновлено ${formatUpdatedAt(snapshot.fetchedAt)} · проверка каждые 30 сек.` : 'Ожидание ответа TON testnet RPC…'}
          {loading && snapshot ? ' Проверяю новые данные…' : ''}
        </p>
      )}
      <AiInsightLine
        label="AI · Состояние протокола"
        metrics={snapshot ? {
          kind: 'protocol',
          tonReserve: formatCoins(snapshot.tonReserve),
          qsrReserve: formatCoins(snapshot.qsrReserve),
          lpSupply: snapshot.lpSupply.toLocaleString('ru-RU'),
          farmStaked: formatCoins(snapshot.farmStaked),
          stale: snapshot.stale,
          error: error ?? '',
        } : null}
        intervalMs={120_000}
      />
      <div className="read-only-footer">
        <span>poolInfo · farmInfo</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только чтение</span>
      </div>
    </section>
  );
}
