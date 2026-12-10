import { useRef, useState } from 'react';

const API_BASE = 'https://quasar-bot.quasar-kander.workers.dev';

type Mode = 'chat' | 'image';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

async function callAi<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({ error: 'AI service unreachable' }));
  if (!response.ok) throw new Error(String((data as { error?: string }).error || 'AI недоступен'));
  return data as T;
}

export function AiPanel() {
  const [mode, setMode] = useState<Mode>('chat');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [image, setImage] = useState('');
  const historyRef = useRef<ChatMessage[]>([]);

  const submit = async () => {
    const value = prompt.trim();
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      if (mode === 'chat') {
        setChat((prev) => [...prev, { role: 'user', content: value }]);
        setPrompt('');
        const data = await callAi<{ reply: string }>('/api/ai/chat', {
          prompt: value,
          messages: historyRef.current.slice(-8),
        });
        const reply: ChatMessage = { role: 'assistant', content: String(data.reply || '') };
        const turn: ChatMessage[] = [
          { role: 'user', content: value },
          reply,
        ];
        historyRef.current = [...historyRef.current, ...turn].slice(-8);
        setChat((prev) => [...prev, reply]);
      } else {
        const data = await callAi<{ image: string }>('/api/ai/image', { prompt: value });
        setImage(String(data.image || ''));
        setPrompt('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Неизвестная ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ai-panel" id="ai">
      <div className="ai-tabs">
        <button
          type="button"
          className={`ai-tab${mode === 'chat' ? ' active' : ''}`}
          onClick={() => setMode('chat')}
        >
          💬 AI-чат
        </button>
        <button
          type="button"
          className={`ai-tab${mode === 'image' ? ' active' : ''}`}
          onClick={() => setMode('image')}
        >
          🎨 AI-арт
        </button>
      </div>

      {mode === 'chat' && chat.length > 0 && (
        <div className="ai-chat-log">
          {chat.map((message, index) => (
            <div key={index} className={`ai-bubble ${message.role}`}>
              {message.content}
            </div>
          ))}
        </div>
      )}

      {mode === 'image' && image && (
        <img className="ai-image" src={image} alt="AI-генерация по запросу" />
      )}

      {error && <p className="ai-error">⚠️ {error}</p>}

      <div className="ai-input-row">
        <input
          className="ai-input"
          value={prompt}
          placeholder={mode === 'chat' ? 'Спросите QUASAR AI…' : 'Опишите картинку…'}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
          disabled={busy}
        />
        <button type="button" className="ai-send" onClick={() => void submit()} disabled={busy || !prompt.trim()}>
          {busy ? '…' : '→'}
        </button>
      </div>
      <p className="ai-caption">LLM · генерация изображений · Cloudflare Workers AI · testnet, без доступа к средствам</p>
    </section>
  );
}
