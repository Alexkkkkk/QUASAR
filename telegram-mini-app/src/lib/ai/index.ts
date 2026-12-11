import { analyzeMetrics } from './insights';
import { localAnswer } from './localChat';
import type {
  AiProvider,
  AnalyzeResult,
  ChatTurn,
  GenerateInput,
  GenerateResult,
  MetricsPayload,
} from './types';

// ---------------------------------------------------------------------------
// Реестр AI-слоя. Локальный провайдер — всегда доступен и не требует ключей.
// Внешняя LLM (Cloudflare Workers AI через воркер) — только необязательное
// улучшение: у неё нет ключа во фронтенде, но ей нужен binding на воркере,
// Telegram initData и разрешённый origin. Любая ошибка → локальный ответ.
// ---------------------------------------------------------------------------

export const WORKER_API_BASE = 'https://quasar-bot.quasar-kander.workers.dev';

export const LocalProvider: AiProvider = {
  id: 'local-rules',
  label: 'Локальный движок (правила + retrieval)',
  requiresKey: false,
  available: () => true,
  async generate(input: GenerateInput): Promise<GenerateResult> {
    return localAnswer(input.prompt, { metrics: input.metrics });
  },
  async analyze(metrics: MetricsPayload | null): Promise<AnalyzeResult> {
    return analyzeMetrics(metrics);
  },
};

export interface RemoteContext {
  initData: string;
  metrics?: MetricsPayload | null;
}

/** Опциональный провайдер: без initData или без сети он просто недоступен. */
export function createRemoteProvider(context: RemoteContext): AiProvider {
  return {
    id: 'workers-ai',
    label: 'Workers AI (опционально, нужен binding на воркере)',
    requiresKey: true,
    available: () => Boolean(context.initData),
    async generate(input: GenerateInput): Promise<GenerateResult> {
      const response = await fetch(`${WORKER_API_BASE}/api/ai/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Telegram-Init-Data': context.initData },
        body: JSON.stringify({ prompt: input.prompt, messages: input.history ?? [] }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { reply?: string };
      const reply = typeof data.reply === 'string' ? data.reply.trim() : '';
      if (!reply) throw new Error('пустой ответ модели');
      return { reply, provider: 'workers-ai', trace: ['remote-llm'] };
    },
    async analyze(metrics: MetricsPayload | null): Promise<AnalyzeResult> {
      const response = await fetch(`${WORKER_API_BASE}/api/ai/insights`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Telegram-Init-Data': context.initData },
        body: JSON.stringify({ metrics }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { insight?: string };
      const text = typeof data.insight === 'string' ? data.insight.trim() : '';
      if (!text) throw new Error('пустая сводка модели');
      const local = analyzeMetrics(metrics);
      return { ...local, text, provider: 'workers-ai', trace: [...(local.trace ?? []), 'remote-llm'] };
    },
  };
}

export interface AutoOptions {
  prompt: string;
  history?: ChatTurn[];
  metrics?: MetricsPayload | null;
  /** Если передан и доступен — сначала пробуем его, при ошибке откатываемся. */
  remote?: AiProvider | null;
}

export interface AutoResult {
  result: GenerateResult;
  usedRemote: boolean;
  remoteError?: string;
}

/** Локально-первичный роутер: локальный ответ гарантирован всегда. */
export async function generateAuto(options: AutoOptions): Promise<AutoResult> {
  const input: GenerateInput = {
    prompt: options.prompt,
    history: options.history,
    metrics: options.metrics,
  };
  const local = await LocalProvider.generate(input);

  if (options.remote && options.remote.available()) {
    try {
      const remote = await options.remote.generate(input);
      return { result: remote, usedRemote: true };
    } catch (reason) {
      return {
        result: local,
        usedRemote: false,
        remoteError: reason instanceof Error ? reason.message : 'неизвестная ошибка',
      };
    }
  }
  return { result: local, usedRemote: false };
}

export interface AutoAnalyzeResult {
  result: AnalyzeResult;
  usedRemote: boolean;
  remoteError?: string;
}

/** Анализ всегда считается локально; модель может лишь переписать формулировку. */
export async function analyzeAuto(
  metrics: MetricsPayload | null,
  remote?: AiProvider | null,
): Promise<AutoAnalyzeResult> {
  const local = await LocalProvider.analyze(metrics);
  if (!remote || !remote.available() || !metrics) return { result: local, usedRemote: false };
  try {
    const enhanced = await remote.analyze(metrics);
    return { result: { ...enhanced, score: local.score, lines: local.lines }, usedRemote: true };
  } catch (reason) {
    return {
      result: local,
      usedRemote: false,
      remoteError: reason instanceof Error ? reason.message : 'неизвестная ошибка',
    };
  }
}

export { localAnswer } from './localChat';
export { analyzeMetrics } from './insights';
export { generateArt } from './localArt';
export { KB, SUGGESTIONS, SECURITY_NOTE } from './knowledge';
export type { AiProvider, AnalyzeResult, GenerateResult, MetricsPayload, InsightLine } from './types';
