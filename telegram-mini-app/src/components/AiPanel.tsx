import { useEffect, useRef, useState } from 'react';
import { sendAiMessage, type AiChatMessage } from '../lib/ai';

interface ChatEntry {
  role: 'user' | 'assistant';
  content: string;
}

const HISTORY_WINDOW = 8;

const GREETING =
  'Привет! Я AI-ассистент QUASAR. Спросите о протоколе, контрактах, пуле или TON — отвечу кратко. ⚠️ Проект в testnet и не проходил аудит.';

export function AiPanel() {
  const [entries, setEntries] = useState<ChatEntry[]>([{ role: 'assistant', content: GREETING }]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [entries, loading]);

  const send = async () => {
    const text = input.trim();
    if (!text || loading) return;
    const history: AiChatMessage[] = entries
      .slice(-HISTORY_WINDOW)
      .map(({ role, content }) => ({ role, content }));
    setEntries((prev) => [...prev, { role: 'user', content: text }]);
    setInput('');
    setLoading(true);
    setError(null);
    try {
      const reply = await sendAiMessage(text, history);
      setEntries((prev) => [...prev, { role: 'assistant', content: reply }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'AI-сервис недоступен');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="panel ai-panel" aria-label="AI-ассистент QUASAR">
      <div className="ai-panel-head">
        <div>
          <span className="ai-dot" aria-hidden="true" />
          <span className="card-kicker">WORKERS AI · LLAMA 3.1</span>
        </div>
        <span className="read-only-tag">Без транзакций</span>
      </div>
      <div className="ai-messages" ref={listRef}>
        {entries.map((entry, index) => (
          <div className={`ai-message ai-message-${entry.role}`} key={index}>
            <span className="ai-role">{entry.role === 'user' ? 'Вы' : 'QUASAR AI'}</span>
            <p>{entry.content}</p>
          </div>
        ))}
        {loading ? (
          <div className="ai-message ai-message-assistant ai-typing">
            <span className="ai-role">QUASAR AI</span>
            <p>Думаю…</p>
          </div>
        ) : null}
      </div>
      {error ? (
        <p className="rpc-status error-status" role="status">
          {error} Повторите попытку — сервис вернётся автоматически.
        </p>
      ) : null}
      <form
        className="ai-input-row"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <input
          className="ai-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Спросите что-нибудь о QUASAR…"
          maxLength={1000}
          disabled={loading}
          aria-label="Вопрос AI-ассистенту"
        />
        <button type="submit" className="ai-send" disabled={loading || !input.trim()} aria-label="Отправить вопрос">
          ➤
        </button>
      </form>
      <div className="read-only-footer">
        <span>ai-chat · без доступа к кошельку</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только текст</span>
      </div>
    </section>
  );
}
