import { KB, SECURITY_NOTE, SUGGESTIONS, type KbEntry } from './knowledge';
import type { GenerateResult, MetricsPayload } from './types';

// ---------------------------------------------------------------------------
// Локальный слой понимания текста: нормализация, retrieval, шаблоны.
// Ноль ключей, ноль сетевых вызовов, ноль зависимостей. Одинаковый вход даёт
// одинаковый выход — это проверяет src/lib/ai/smoke.ts.
// ---------------------------------------------------------------------------

const RU_ENDINGS = [
  'ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ая', 'яя', 'ое', 'ее',
  'ые', 'ие', 'ов', 'ев', 'ах', 'ях', 'ам', 'ям', 'ом', 'ем', 'ой', 'ей', 'ий',
  'ый', 'ую', 'юю', 'ет', 'ут', 'ют', 'ит', 'ат', 'ят', 'ы', 'и', 'а', 'я', 'о',
  'е', 'у', 'ю', 'ь', 'й',
];

export function normalizeToken(raw: string): string {
  const token = raw.toLowerCase().replace(/ё/g, 'е').trim();
  if (!token) return '';
  if (token.length <= 3) return token;
  for (const ending of RU_ENDINGS) {
    if (token.length - ending.length >= 3 && token.endsWith(ending)) {
      return token.slice(0, token.length - ending.length);
    }
  }
  return token;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^a-zа-я0-9_+]+/i)
    .map(normalizeToken)
    .filter((token) => token.length >= 2);
}

const KB_INDEX = KB.map((entry) => {
  const tokens = new Set<string>();
  for (const keyword of entry.keywords) {
    for (const token of tokenize(keyword)) tokens.add(token);
  }
  return { entry, tokens };
});

export interface RetrievalHit {
  entry: KbEntry;
  score: number;
  matched: string[];
}

/** Взвешенный по длине совпадения retrieval. Без эмбеддингов и без сети. */
export function retrieve(query: string, limit = 2): RetrievalHit[] {
  const queryTokens = new Set(tokenize(query));
  if (!queryTokens.size) return [];
  const hits: RetrievalHit[] = [];
  for (const { entry, tokens } of KB_INDEX) {
    const matched: string[] = [];
    let score = 0;
    for (const token of queryTokens) {
      if (tokens.has(token)) {
        score += token.length >= 6 ? 3 : token.length >= 4 ? 2 : 1;
        matched.push(token);
      }
    }
    if (score > 0) hits.push({ entry, score, matched });
  }
  hits.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
  return hits.slice(0, limit);
}

// --- форматирование чисел без Intl (детерминированно в любом рантайме) ---

export function formatBig(raw: string | bigint | null | undefined, decimals = 9): string {
  if (raw === null || raw === undefined || raw === '') return 'н/д';
  let value: bigint;
  try {
    value = typeof raw === 'bigint' ? raw : BigInt(raw);
  } catch {
    return 'н/д';
  }
  const negative = value < 0n;
  if (negative) value = -value;
  const unit = 10n ** BigInt(decimals);
  const whole = value / unit;
  const fraction = (value % unit).toString().padStart(decimals, '0').slice(0, 4).replace(/0+$/, '');
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const body = fraction ? `${grouped},${fraction}` : grouped;
  return negative ? `-${body}` : body;
}

export function reserveRatio(tonReserve: string, qsrReserve: string): number | null {
  try {
    const left = BigInt(tonReserve);
    const right = BigInt(qsrReserve);
    if (right === 0n) return null;
    return Number((left * 1_000_000n) / right) / 1_000_000;
  } catch {
    return null;
  }
}

function liveFacts(metrics: MetricsPayload | null | undefined): string[] {
  if (!metrics) return [];
  const facts: string[] = [];
  if (metrics.lpSupply) facts.push(`LP supply ${formatBig(metrics.lpSupply)}`);
  if (metrics.tonReserve) facts.push(`резерв TON ${formatBig(metrics.tonReserve)}`);
  if (metrics.qsrReserve) facts.push(`резерв QSR ${formatBig(metrics.qsrReserve)}`);
  if (metrics.farmStaked) facts.push(`в фарминге ${formatBig(metrics.farmStaked)} QSR`);
  const price = metrics.tonReserve && metrics.qsrReserve ? reserveRatio(metrics.tonReserve, metrics.qsrReserve) : null;
  if (price !== null) facts.push(`отношение резервов ${price} TON за 1 QSR`);
  return facts;
}

export interface LocalChatOptions {
  metrics?: MetricsPayload | null;
}

/** Детерминированный ответ: retrieval → шаблон → факты из живых метрик. */
export function localAnswer(prompt: string, options: LocalChatOptions = {}): GenerateResult {
  const trace: string[] = [];
  const clean = prompt.trim();
  if (!clean) {
    return {
      reply: `Задайте вопрос — отвечу по фактам репозитория. Например: ${SUGGESTIONS.slice(0, 3).join(' · ')}`,
      provider: 'local-rules',
      trace: ['empty-prompt'],
    };
  }

  const hits = retrieve(clean, 2);
  trace.push(hits.length ? `retrieval:${hits.map((hit) => hit.entry.id).join(',')}` : 'retrieval:none');

  const facts = liveFacts(options.metrics);
  const parts: string[] = [];

  if (hits.length) {
    parts.push(hits[0].entry.answer);
    if (hits[1] && hits[1].score >= 2) {
      parts.push(`Дополнительно: ${hits[1].entry.answer}`);
      trace.push('multi-hit');
    }
    if (hits[0].entry.followUps?.length) parts.push(hits[0].entry.followUps.join(' '));
  } else {
    parts.push(
      'По этому запросу в базе знаний репозитория нет прямого ответа — я не буду додумывать. Могу ответить про пул и резервы, контракты, фарминг, риски, TON Connect или про то, как устроен этот AI-слой.',
    );
    parts.push(`Примеры: ${SUGGESTIONS.join(' · ')}`);
    trace.push('fallback');
  }

  if (facts.length) {
    parts.push(`Сейчас он-чейн: ${facts.join(', ')}.`);
    trace.push('live-metrics');
    if (options.metrics?.stale) {
      parts.push('Данные из кэша: последнее чтение сети не удалось, значения могут быть неактуальны.');
      trace.push('stale-metrics');
    }
  }

  parts.push(SECURITY_NOTE);

  return { reply: parts.join('\n\n'), provider: 'local-rules', trace };
}
