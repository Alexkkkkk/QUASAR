import { useCallback, useEffect, useState } from 'react';
import { fetchProtocolSnapshot, formatCoins, type ProtocolSnapshot } from '../lib/toncenter';

interface Metric {
  label: string;
  value: string;
  unit: string;
  accent: string;
}

export function ProtocolPanel() {
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchProtocolSnapshot();
      setSnapshot(next);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось прочитать данные testnet');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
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
          <span>{loading ? 'Читаю…' : 'Обновить'}</span>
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
        <p className="rpc-status error-status" role="status">Не удалось получить live-данные: {error}. Проверьте соединение или откройте контракт в TonScan.</p>
      ) : (
        <p className="rpc-status" role="status">
          {snapshot ? `Обновлено ${snapshot.fetchedAt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} · значения получены из getter-методов.` : 'Ожидание ответа TON testnet RPC…'}
        </p>
      )}
      <div className="read-only-footer">
        <span>poolInfo · farmInfo</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только чтение</span>
      </div>
    </section>
  );
}
