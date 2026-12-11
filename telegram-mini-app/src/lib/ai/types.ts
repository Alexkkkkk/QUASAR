// Единый контракт AI-слоя QUASAR.
//
// Ключевое требование: любой слой обязан работать без API-ключей и без сети.
// Поэтому `LocalProvider` всегда `available() === true`, а провайдеры, которым
// нужен внешний ключ или binding, подключаются как необязательное улучшение.

export interface MetricsPayload {
  fetchedAt: string;
  tonReserve: string;
  qsrReserve: string;
  lpSupply: string;
  farmStaked: string;
  stale?: boolean;
  balances?: Record<string, { ton: string | null; qsr: string | null; error?: string }>;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface GenerateInput {
  prompt: string;
  history?: ChatTurn[];
  metrics?: MetricsPayload | null;
}

export interface GenerateResult {
  reply: string;
  provider: string;
  /** Что именно сработало: retrieval / rules / template. Полезно для отладки и UI. */
  trace?: string[];
}

export interface InsightLine {
  label: string;
  value: string;
  tone: 'ok' | 'warn' | 'alert';
}

export interface AnalyzeResult {
  text: string;
  provider: string;
  score: number;
  lines: InsightLine[];
  trace?: string[];
}

export interface AiProvider {
  id: string;
  label: string;
  /** true — провайдеру нужен ключ/binding/сеть. Для локального всегда false. */
  requiresKey: boolean;
  available(): boolean;
  generate(input: GenerateInput): Promise<GenerateResult>;
  analyze(metrics: MetricsPayload | null): Promise<AnalyzeResult>;
}
