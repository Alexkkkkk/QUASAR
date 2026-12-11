import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CONTRACTS } from '../data/contracts';
import { fetchProtocolSnapshot, type ProtocolSnapshot } from '../lib/toncenter';
import { fetchAddressBalances, type BalancesPayload } from '../lib/balances';
import { getInitData } from '../lib/telegram';
import { analyzeAuto, createRemoteProvider, analyzeMetrics, type AnalyzeResult, type MetricsPayload } from '../lib/ai';

const SNAPSHOT_INTERVAL_MS = 30_000;

function buildMetrics(snapshot: ProtocolSnapshot | null, balances: BalancesPayload | null): MetricsPayload | null {
  if (!snapshot && !balances) return null;
  const contractBalances: Record<string, { ton: string | null; qsr: string | null; error?: string }> = {};
  for (const contract of CONTRACTS) {
    const entry = balances?.balances[contract.address];
    if (entry) contractBalances[contract.name] = { ton: entry.ton, qsr: entry.qsr, error: entry.error };
  }
  const walletEntry = balances
    ? Object.entries(balances.balances).find(([address]) => !CONTRACTS.some((contract) => contract.address === address))
    : undefined;
  if (walletEntry) contractBalances['User wallet'] = walletEntry[1];

  return {
    fetchedAt: (snapshot?.fetchedAt ?? (balances ? new Date(balances.fetchedAt) : null))?.toISOString() ?? '',
    tonReserve: snapshot ? snapshot.tonReserve.toString() : '',
    qsrReserve: snapshot ? snapshot.qsrReserve.toString() : '',
    lpSupply: snapshot ? snapshot.lpSupply.toString() : '',
    farmStaked: snapshot ? snapshot.farmStaked.toString() : '',
    stale: snapshot?.stale === true || balances?.stale === true,
    balances: contractBalances,
  };
}

export function AiInsights() {
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot | null>(null);
  const [balances, setBalances] = useState<BalancesPayload | null>(null);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const metrics = useMemo(() => buildMetrics(snapshot, balances), [snapshot, balances]);
  const metricsRef = useRef<MetricsPayload | null>(null);
  metricsRef.current = metrics;

  // Живые чтения: пул + балансы, раз в 30 секунд, как и остальной дашборд.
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

  // Колбэк стабилен: локальный анализ считается мгновенно, внешняя модель —
  // только если она реально доступна (Telegram initData + binding на воркере).
  const recompute = useCallback(async () => {
    const current = metricsRef.current;
    if (!current) return;
    setBusy(true);
    const local = analyzeMetrics(current);
    setResult(local);
    const initData = getInitData();
    if (initData) {
      const remote = createRemoteProvider({ initData, metrics: current });
      const { result: enhanced, usedRemote, remoteError } = await analyzeAuto(current, remote);
      setResult(enhanced);
      setNote(remoteError ? `Внешняя модель недоступна (${remoteError}) — разбор локальный.` : usedRemote ? '' : '');
    } else {
      setNote('Внешняя модель не подключена — разбор считает локальный движок без ключей.');
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    if (!metrics) return;
    void recompute();
  }, [metrics, recompute]);

  const score = result?.score ?? null;
  const tone = score === null ? 'idle' : score >= 85 ? 'ok' : score >= 60 ? 'warn' : 'alert';

  return (
    <section className="panel ai-insights-panel" aria-label="AI-анализ QUASAR в реальном времени">
      <div className="protocol-panel-head">
        <div>
          <span className={`live-read-dot${busy ? ' pulse' : ''}`} />
          <span className="card-kicker">AI LAYER · LOCAL ENGINE · LIVE METRICS</span>
        </div>
        <div className="insight-head-right">
          {score !== null && (
            <span className={`insight-score insight-tone-${tone}`} title="Индекс здоровья протокола по живым метрикам">
              {score}/100
            </span>
          )}
          <button
            type="button"
            className="refresh-button"
            onClick={() => void recompute()}
            disabled={busy || !metrics}
            aria-label="Пересчитать AI-разбор"
          >
            <span>{busy ? 'Считаю…' : 'Обновить'}</span>
          </button>
        </div>
      </div>

      <p className="ai-insight-text" role="status" aria-live="polite">
        {result
          ? result.text
          : metrics
            ? 'AI-слой читает живые метрики TON testnet…'
            : 'Ожидание первого чтения пула и балансов…'}
      </p>

      {result?.lines.length ? (
        <dl className="insight-lines">
          {result.lines.map((line) => (
            <div key={line.label} className={`insight-line insight-tone-${line.tone}`}>
              <dt>{line.label}</dt>
              <dd>{line.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {note && <p className="ai-insight-note" role="status">{note}</p>}

      <div className="read-only-footer">
        <span>local-rules · poolInfo · farmInfo · getAddressBalance</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только чтение</span>
      </div>
    </section>
  );
}
