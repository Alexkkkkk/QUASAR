export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const REQUEST_TIMEOUT_MS = 30_000;

export async function sendAiMessage(message: string, history: AiChatMessage[]): Promise<string> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch('/api/ai-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, history }),
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('AI-сервис не ответил за 30 секунд');
      }
      throw error;
    }
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok || !payload || typeof payload !== 'object' || !('reply' in payload)) {
      const record = payload as { error?: unknown } | null;
      const detail = record && typeof record.error === 'string' ? record.error : `AI-сервис вернул HTTP ${response.status}`;
      throw new Error(detail);
    }
    const reply = (payload as { reply?: unknown }).reply;
    if (typeof reply !== 'string' || !reply.trim()) {
      throw new Error('AI-сервис вернул пустой ответ');
    }
    return reply.trim();
  } finally {
    window.clearTimeout(timeout);
  }
}
