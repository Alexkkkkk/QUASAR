import { useAiInsight } from '../lib/aiInsight';

interface AiInsightLineProps {
  label: string;
  metrics: Record<string, unknown> | null;
  intervalMs?: number;
}

/**
 * Compact inline AI layer for embedding into existing panels
 * (wallet card, protocol panel, contracts list). Reuses the shared
 * useAiInsight hook and the /api/ai/insights worker endpoint.
 * Hidden outside Telegram because the AI endpoint requires initData.
 */
export function AiInsightLine({ label, metrics, intervalMs = 120_000 }: AiInsightLineProps) {
  const { insight, busy, error, telegramAvailable } = useAiInsight(metrics, intervalMs);
  if (!telegramAvailable) return null;

  return (
    <div className="ai-insight-line" role="status" aria-live="polite">
      <span className={`live-read-dot${busy ? ' pulse' : ''}`} aria-hidden="true" />
      <div className="ai-insight-copy">
        <p className="ai-insight-label">{label}</p>
        <p className="ai-insight-line-text">
          {insight?.text ?? (busy || !metrics ? 'AI-слой читает живые метрики testnet…' : 'Ожидание AI-сводки…')}
        </p>
        {error && <p className="ai-error">⚠️ {error} Повтор — автоматически.</p>}
      </div>
    </div>
  );
}
