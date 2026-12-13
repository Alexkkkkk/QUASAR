import { localAnswer } from './localChat';
import { analyzeMetrics } from './insights';
import { generateArt } from './localArt';
import { retrieve, tokenize, normalizeToken, formatBig } from './localChat';
import { KB } from './knowledge';
import type { MetricsPayload } from './types';

// Мини-раннер смоук-тестов без внешних зависимостей: запускается и в браузере,
// и в Node (`npx tsx src/lib/ai/smoke.ts`).

interface Case {
  name: string;
  run: () => string | null;
}

const METRICS: MetricsPayload = {
  fetchedAt: '2026-12-11T18:40:09.424Z',
  tonReserve: '1394067367',
  qsrReserve: '49995358',
  lpSupply: '8240000000',
  farmStaked: '1200000000',
  stale: false,
  balances: {
    QuasarMasterCore: { ton: '1394067367', qsr: null },
    QuasarWallet: { ton: '0', qsr: null },
    QuasarDeFi: { ton: '49995358', qsr: null },
    QuasarAdminTimelock: { ton: '49999665', qsr: null },
  },
};

const DEGRADED: MetricsPayload = {
  fetchedAt: '2026-12-11T18:40:09.424Z',
  tonReserve: '0',
  qsrReserve: '0',
  lpSupply: '0',
  farmStaked: '0',
  stale: true,
  balances: {
    QuasarMasterCore: { ton: null, qsr: null, error: 'Toncenter HTTP 429' },
  },
};

const cases: Case[] = [
  {
    name: 'normalize: русские окончания сводятся к основе',
    run: () => (normalizeToken('контрактами') === normalizeToken('контракт') ? null : `контрактами→${normalizeToken('контрактами')}`),
  },
  {
    name: 'tokenize чистит пунктуацию, приводит к нижнему регистру и не даёт дублей',
    run: () => {
      const tokens = tokenize('Что такое QUASAR?! (пул)');
      if (!tokens.includes('quasar')) return `нет quasar в ${JSON.stringify(tokens)}`;
      if (tokens.some((token) => /[?!()]/u.test(token))) return `пунктуация осталась: ${JSON.stringify(tokens)}`;
      if (new Set(tokens).size !== tokens.length) return `дубли: ${JSON.stringify(tokens)}`;
      return null;
    },
  },
  {
    name: 'retrieval находит пул по «резервы пула»',
    run: () => {
      const hit = retrieve('какие резервы у пула', 1)[0];
      return hit?.entry.id === 'pool' ? null : `получено ${hit?.entry.id ?? 'ничего'}`;
    },
  },
  {
    name: 'retrieval находит риски по «аудит и scam»',
    run: () => {
      const hit = retrieve('был ли аудит, это скам?', 1)[0];
      return hit?.entry.id === 'security' ? null : `получено ${hit?.entry.id ?? 'ничего'}`;
    },
  },
  {
    name: 'retrieval находит слои по «архитектура»',
    run: () => {
      const hit = retrieve('покажи архитектуру', 1)[0];
      return hit?.entry.id === 'layers' ? null : `получено ${hit?.entry.id ?? 'ничего'}`;
    },
  },
  {
    name: 'чат отвечает без ключей и без сети',
    run: () => {
      const answer = localAnswer('Как устроен пул?').reply;
      return answer.includes('CPMM') && answer.includes('testnet') ? null : 'нет фактов о CPMM/testnet';
    },
  },
  {
    name: 'чат добавляет живые метрики в ответ',
    run: () => {
      const answer = localAnswer('Что с пулом?', { metrics: METRICS }).reply;
      return answer.includes('1,394') ? null : 'в ответе нет резерва из метрик';
    },
  },
  {
    name: 'чат не выдумывает на неизвестном вопросе',
    run: () => {
      const answer = localAnswer('zzzz qqqq wnvvv').reply;
      return answer.includes('нет прямого ответа') ? null : 'нет честного отказа';
    },
  },
  {
    name: 'детерминизм: повторный вызов даёт тот же ответ',
    run: () => {
      const a = localAnswer('Что такое QUASAR?', { metrics: METRICS }).reply;
      const b = localAnswer('Что такое QUASAR?', { metrics: METRICS }).reply;
      return a === b ? null : 'ответы различаются';
    },
  },
  {
    name: 'пустой промпт не падает и предлагает примеры',
    run: () => {
      const answer = localAnswer('   ').reply;
      return answer.includes('Что такое QUASAR') ? null : 'нет подсказок';
    },
  },
  {
    name: 'анализ здоровых метрик даёт высокий скор',
    run: () => {
      const result = analyzeMetrics(METRICS);
      return result.score >= 85 ? null : `score=${result.score}`;
    },
  },
  {
    name: 'анализ нулевых резервов поднимает тревогу',
    run: () => {
      const result = analyzeMetrics(DEGRADED);
      return result.score <= 40 && result.text.includes('критическое') ? null : `score=${result.score}, text=${result.text.slice(0, 40)}`;
    },
  },
  {
    name: 'анализ помечает кэш и ошибки RPC',
    run: () => {
      const result = analyzeMetrics(DEGRADED);
      const flags = (result.trace ?? []).join(',');
      return flags.includes('stale') && flags.includes('balances-partial') ? null : `trace=${flags}`;
    },
  },
  {
    name: 'анализ без метрик не падает',
    run: () => {
      const result = analyzeMetrics(null);
      return result.score === 0 && result.text.includes('метрик пока нет') ? null : 'непредвиденный ответ';
    },
  },
  {
    name: 'formatBig форматирует 9 decimals',
    run: () => (formatBig('1394067367') === '1,394' ? null : formatBig('1394067367')),
  },
  {
    name: 'процедурный арт детерминирован и не требует сети',
    run: () => {
      const first = generateArt('квазар над тестнетом');
      const second = generateArt('квазар над тестнетом');
      if (first.seed !== second.seed) return 'seed нестабилен';
      return first.image.startsWith('data:image/svg+xml') ? null : 'не SVG data-URI';
    },
  },
  {
    name: 'база знаний не пуста и без дублей id',
    run: () => {
      const ids = new Set(KB.map((entry) => entry.id));
      return ids.size === KB.length && KB.length >= 8 ? null : `id=${ids.size}, всего=${KB.length}`;
    },
  },
];

export interface SmokeReport {
  total: number;
  passed: number;
  failures: { name: string; detail: string }[];
}

export function runSmoke(): SmokeReport {
  const failures: { name: string; detail: string }[] = [];
  for (const testCase of cases) {
    try {
      const detail = testCase.run();
      if (detail) failures.push({ name: testCase.name, detail });
    } catch (error) {
      failures.push({ name: testCase.name, detail: error instanceof Error ? error.message : 'throw' });
    }
  }
  return { total: cases.length, passed: cases.length - failures.length, failures };
}

// Раннер для Node без @types/node: берём argv из globalThis.
const runtime = globalThis as { process?: { argv?: string[]; exitCode?: number } };
const entry = runtime.process?.argv?.[1] ?? '';
if (/smoke/.test(entry)) {
  const report = runSmoke();
  for (const failure of report.failures) {
    console.log(`FAIL ${failure.name}: ${failure.detail}`);
  }
  console.log(`AI layer smoke: ${report.passed}/${report.total} passed, keys required: 0`);
  if (report.failures.length && runtime.process) runtime.process.exitCode = 1;
}
