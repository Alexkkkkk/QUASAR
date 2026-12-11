/**
 * Локальный AI-слой QUASAR — полностью офлайн-аналитика без API-ключей и
 * без LLM-токенов. Работает на живых метриках testnet (protocol snapshot +
 * address balances), которые mini-app уже читает каждые 30 секунд.
 *
 * Методы: скользящее среднее, z-score-детекция аномалий, линейная регрессия
 * (тренд + прогноз на следующий интервал), волатильность, health-score.
 */
import type { ProtocolSnapshot } from '../toncenter';
import type { BalancesPayload } from '../balances';
import { CONTRACTS } from '../../data/contracts';

export interface MetricSample {
  /** Unix-время замера, мс */
  t: number;
  /** Значение метрики в читаемом виде (число) */
  value: number;
}

export type Trend = 'up' | 'down' | 'flat';

export interface MetricAnalysis {
  key: string;
  label: string;
  unit: string;
  latest: number;
  /** Изменение к предыдущему замеру, % (null, если меньше двух точек) */
  deltaPct: number | null;
  trend: Trend;
  /** Коэффициент вариации по всей истории, % */
  volatilityPct: number;
  /** Z-score последнего значения (null, если меньше трёх точек) */
  zScore: number | null;
  anomaly: boolean;
  /** Линейно-регрессионный прогноз на следующий интервал (null, если точек < 3) */
  forecast: number | null;
  samples: number;
}

export interface AiHealth {
  /** Доля адресов, прочитанных без ошибок, 0..1 */
  score: number;
  okCount: number;
  total: number;
  errors: string[];
}

export interface AiLayerState {
  generatedAt: string;
  analyses: MetricAnalysis[];
  anomalies: MetricAnalysis[];
  health: AiHealth;
  summary: string;
}

/** Порог z-score, выше которого замер считается аномалией */
const ANOMALY_Z_THRESHOLD = 2.5;
/** Изменение меньше 0.2% считаем «флэтом» */
const FLAT_DELTA_PCT = 0.2;
/** Максимум точек истории на метрику */
export const MAX_HISTORY_POINTS = 60;

function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const tMean = (n - 1) / 2;
  const vMean = values.reduce((sum, value) => sum + value, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - tMean) * (values[i] - vMean);
    den += (i - tMean) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

export function analyzeMetric(key: string, label: string, unit: string, samples: MetricSample[]): MetricAnalysis | null {
  if (samples.length === 0) return null;
  const values = samples.map((sample) => sample.value);
  const latest = values[values.length - 1];
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const std = Math.sqrt(variance);
  const volatilityPct = mean > 0 ? (std / mean) * 100 : 0;

  const previous = values.length >= 2 ? values[values.length - 2] : null;
  const deltaPct = previous !== null && previous !== 0
    ? ((latest - previous) / Math.abs(previous)) * 100
    : null;

  const trend: Trend = deltaPct === null || Math.abs(deltaPct) < FLAT_DELTA_PCT
    ? 'flat'
    : deltaPct > 0 ? 'up' : 'down';

  const zScore = std > 0 ? (latest - mean) / std : null;
  const anomaly = zScore !== null && Math.abs(zScore) >= ANOMALY_Z_THRESHOLD;

  const slope = linearSlope(values);
  const forecast = values.length >= 3 ? latest + slope : null;

  return {
    key,
    label,
    unit,
    latest,
    deltaPct,
    trend,
    volatilityPct,
    zScore,
    anomaly,
    forecast,
    samples: values.length,
  };
}

function trendWord(trend: Trend): string {
  if (trend === 'up') return 'растёт';
  if (trend === 'down') return 'снижается';
  return 'стабилен';
}

function formatNumber(value: number): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 4 });
}

function buildHealth(balances: BalancesPayload | null): AiHealth {
  if (!balances) return { score: 0, okCount: 0, total: CONTRACTS.length, errors: [] };
  const errors: string[] = [];
  let okCount = 0;
  for (const contract of CONTRACTS) {
    const entry = balances.balances[contract.address];
    if (entry && !entry.error && (entry.ton !== null || entry.qsr !== null)) {
      okCount += 1;
    } else {
      errors.push(`${contract.name}: ${entry?.error ?? 'баланс не получен'}`);
    }
  }
  return { score: okCount / CONTRACTS.length, okCount, total: CONTRACTS.length, errors };
}

/**
 * Строит состояние локального AI-слоя из живых данных + накопленной истории.
 * Чистая функция: никаких запросов, ключей и внешних сервисов.
 */
export function buildAiLayerState(
  snapshot: ProtocolSnapshot | null,
  balances: BalancesPayload | null,
  history: Record<string, MetricSample[]>,
): AiLayerState {
  const definitions: Array<{ key: keyof ProtocolSnapshot & string; label: string; unit: string }> = [
    { key: 'tonReserve', label: 'TON-резерв пула', unit: 'TON' },
    { key: 'qsrReserve', label: 'QSR-резерв пула', unit: 'QSR' },
    { key: 'lpSupply', label: 'LP-эмиссия', unit: 'LP' },
    { key: 'farmStaked', label: 'Стейк в ферме', unit: 'QSR' },
  ];

  const analyses: MetricAnalysis[] = [];
  for (const definition of definitions) {
    const samples = history[definition.key] ?? [];
    const analysis = analyzeMetric(definition.key, definition.label, definition.unit, samples);
    if (analysis) analyses.push(analysis);
  }

  const anomalies = analyses.filter((analysis) => analysis.anomaly);
  const health = buildHealth(balances);

  const parts: string[] = [];
  if (analyses.length === 0) {
    parts.push('Локальный AI-слой набирает историю метрик: нужен минимум один замер, полный анализ — через 2–3 обновления (30 сек/цикл).');
  } else {
    for (const analysis of analyses) {
      const delta = analysis.deltaPct === null
        ? ''
        : `, ${analysis.deltaPct >= 0 ? '+' : ''}${formatNumber(analysis.deltaPct)}% за интервал`;
      parts.push(`${analysis.label}: ${formatNumber(analysis.latest)} ${analysis.unit} — ${trendWord(analysis.trend)}${delta}.`);
    }
    const withForecast = analyses.filter((analysis) => analysis.forecast !== null);
    if (withForecast.length > 0) {
      const forecastText = withForecast
        .map((analysis) => `${analysis.label} ≈ ${formatNumber(analysis.forecast as number)} ${analysis.unit}`)
        .join('; ');
      parts.push(`Прогноз на следующий интервал (линейная регрессия): ${forecastText}.`);
    }
  }

  if (anomalies.length > 0) {
    parts.push(`⚠️ Аномалии (z-score ≥ ${ANOMALY_Z_THRESHOLD}): ${anomalies.map((analysis) => `${analysis.label} (z=${analysis.zScore?.toFixed(2)})`).join(', ')}.`);
  } else if (analyses.length > 0) {
    parts.push('Аномалий не обнаружено: все метрики в пределах ±2.5σ истории.');
  }

  if (balances) {
    parts.push(`Он-чейн здоровье: ${health.okCount}/${health.total} контрактов прочитаны без ошибок.`);
    if (health.errors.length > 0) parts.push(`Не читаются: ${health.errors.join('; ')}.`);
  }
  if (snapshot?.stale) parts.push('Данные снимка устарели — Toncenter временно недоступен, использую кэш.');

  return {
    generatedAt: new Date().toISOString(),
    analyses,
    anomalies,
    health,
    summary: parts.join(' '),
  };
}

/** Добавляет точку в кольцевой буфер истории метрики. Возвращает новый массив. */
export function pushSample(samples: MetricSample[], value: number, t = Date.now()): MetricSample[] {
  const next = [...samples, { t, value }];
  return next.length > MAX_HISTORY_POINTS ? next.slice(next.length - MAX_HISTORY_POINTS) : next;
}
