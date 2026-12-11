import { useAiLayer } from '../lib/ai/useAiLayer';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatMetricValue(value: number, unit: string): string {
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: 4 })} ${unit}`;
}

const TREND_BADGE: Record<string, string> = { up: '▲ рост', down: '▼ спад', flat: '● флэт' };

/**
 * Панель собственного AI-слоя QUASAR. Работает без LLM и без API-ключей:
 * сигналы, тренды, аномалии (z-score) и прогноз считаются локально
 * на живых метриках testnet, обновляемых каждые 30 секунд.
 */
export function AiLayers() {
  const { state, loading, error, refresh, lastPolledAt } = useAiLayer();

  return (
    <section className="panel ai-layers-panel" aria-label="Собственный AI-слой QUASAR на живых данных">
      <div className="protocol-panel-head">
        <div>
          <span className={`live-read-dot${loading ? ' pulse' : ''}`} />
          <span className="card-kicker">LOCAL AI · NO TOKENS · LIVE METRICS</span>
        </div>
        <button type="button" className="refresh-button" onClick={refresh} disabled={loading} aria-label="Обновить локальный AI-слой">
          <span>{loading ? 'Читаю сеть…' : 'Обновить'}</span>
        </button>
      </div>

      {error && <p className="ai-error" role="status">⚠️ {error} Повтор — кнопкой «Обновить» или автоматически через 30 сек.</p>}

      {state ? (
        <>
          <p className="ai-insight-text" role="status" aria-live="polite">{state.summary}</p>

          {state.analyses.length > 0 && (
            <div className="ai-layers-grid">
              {state.analyses.map((analysis) => (
                <article key={analysis.key} className={`ai-metric-card${analysis.anomaly ? ' anomaly' : ''}`}>
                  <header>
                    <strong>{analysis.label}</strong>
                    <span className={`trend-badge trend-${analysis.trend}`}>{TREND_BADGE[analysis.trend] ?? analysis.trend}</span>
                  </header>
                  <p className="metric-value">{formatMetricValue(analysis.latest, analysis.unit)}</p>
                  <p className="metric-details">
                    {analysis.deltaPct !== null && <span>Δ {analysis.deltaPct >= 0 ? '+' : ''}{analysis.deltaPct.toFixed(2)}% · </span>}
                    <span>волатильность {analysis.volatilityPct.toFixed(2)}%</span>
                    {analysis.zScore !== null && <span> · z={analysis.zScore.toFixed(2)}</span>}
                  </p>
                  {analysis.forecast !== null && (
                    <p className="metric-forecast">Прогноз: {formatMetricValue(analysis.forecast, analysis.unit)}</p>
                  )}
                  <p className="metric-samples">{analysis.samples} замеров в истории</p>
                </article>
              ))}
            </div>
          )}

          <div className="ai-health-line">
            <span>Он-чейн здоровье: {state.health.okCount}/{state.health.total}</span>
            <span>Сводка: {formatTime(state.generatedAt)}{lastPolledAt ? ` · опрос ${formatTime(lastPolledAt.toISOString())}` : ''}</span>
          </div>
        </>
      ) : (
        <p className="ai-insight-text muted" role="status">
          Локальный AI-слой читает живые метрики TON testnet…
        </p>
      )}

      <div className="read-only-footer">
        <span>локальные сигналы · z-score · линейная регрессия · без API-ключей</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только чтение</span>
      </div>
    </section>
  );
}
