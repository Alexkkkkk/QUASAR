import { useRef, useState } from 'react';
import { getInitData } from '../lib/telegram';

const API_BASE = 'https://quasar-bot.quasar-kander.workers.dev';
const GREETING =
  'Привет! Я AI-ассистент QUASAR. Спросите о протоколе, контрактах, пуле или TON — отвечу кратко. ⚠️ Проект в testnet и не проходил аудит.';

type Mode = 'chat' | 'image';
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

async function callAi<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const initData = getInitData();
  if (!initData) throw new Error('Откройте приложение через Telegram, чтобы пользоваться AI.');
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Telegram-Init-Data': initData,
    },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({ error: 'AI-сервис недоступен' }));
  if (!response.ok) {
    throw new Error(String((data as { error?: string }).error || 'AI-сервис недоступен'));
  }
  return data as T;
}

export function AiPanel() {
  const [mode, setMode] = useState<Mode>('chat');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chat, setChat] = useState<ChatMessage[]>([{ role: 'assistant', content: GREETING }]);
  const [image, setImage] = useState('');
  const historyRef = useRef<ChatMessage[]>([{ role: 'assistant', content: GREETING }]);

  const submit = async () => {
    const value = prompt.trim();
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      if (mode === 'chat') {
        setChat((previous) => [...previous, { role: 'user', content: value }]);
        setPrompt('');
        const data = await callAi<{ reply: string }>('/api/ai/chat', {
          prompt: value,
          messages: historyRef.current.slice(-8),
        });
        const reply = String(data.reply || 'Не удалось получить ответ.');
        const turn: ChatMessage[] = [
          ...historyRef.current,
          { role: 'user', content: value },
          { role: 'assistant', content: reply },
        ];
        historyRef.current = turn.slice(-8);
        setChat((previous) => [...previous, { role: 'assistant', content: reply }]);
      } else {
        const data = await callAi<{ image: string }>('/api/ai/image', { prompt: value });
        setImage(String(data.image || ''));
        setPrompt('');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Неизвестная ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ai-panel" id="ai" aria-label="AI-ассистент QUASAR">
      <div className="ai-tabs" role="tablist" aria-label="Режим AI">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'chat'}
          className={`ai-tab${mode === 'chat' ? ' active' : ''}`}
          onClick={() => setMode('chat')}
        >
          💬 AI-чат
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'image'}
          className={`ai-tab${mode === 'image' ? ' active' : ''}`}
          onClick={() => setMode('image')}
        >
          🎨 AI-арт
        </button>
      </div>

      {mode === 'chat' && (
        <div className="ai-chat-log" aria-live="polite" aria-label="Сообщения AI-чата">
          {chat.map((message, index) => (
            <div key={index} className={`ai-bubble ${message.role}`}>
              {message.content}
            </div>
          ))}
        </div>
      )}

      {mode === 'image' && image && <img className="ai-image" src={image} alt="AI-генерация по запросу" />}
      {error && (
        <p className="ai-error" role="status">
          ⚠️ {error}
        </p>
      )}

      <form
        className="ai-input-row"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <input
          className="ai-input"
          value={prompt}
          placeholder={mode === 'chat' ? 'Спросите QUASAR AI…' : 'Опишите картинку…'}
          maxLength={mode === 'chat' ? 1000 : 900}
          onChange={(event) => setPrompt(event.target.value)}
          disabled={busy}
          aria-label={mode === 'chat' ? 'Вопрос AI-ассистенту' : 'Описание изображения'}
        />
        <button type="submit" className="ai-send" disabled={busy || !prompt.trim()} aria-label="Отправить запрос">
          {busy ? '…' : '➤'}
        </button>
      </form>
      <p className="ai-caption">
        Workers AI · Telegram initData verification · без доступа к кошельку · только testnet
      </p>
    </section>
  );
}
