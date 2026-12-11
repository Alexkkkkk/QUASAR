import { useEffect, useMemo, useRef, useState } from 'react';
import { getInitData, hasTelegramContext } from '../lib/telegram';
import { createRemoteProvider, generateArt, generateAuto, SUGGESTIONS } from '../lib/ai';
import type { ChatTurn } from '../lib/ai/types';
import { fetchAddressBalances, type BalancesPayload } from '../lib/balances';
import { fetchProtocolSnapshot, type ProtocolSnapshot } from '../lib/toncenter';

const GREETING =
  'Привет! Я локальный AI-слой QUASAR: отвечаю по фактам репозитория без внешних моделей и ключей. Спросите про пул, контракты, фарминг, риски или про сам этот слой. ⚠️ Проект в testnet и не проходил аудит.';

type Mode = 'chat' | 'image';

interface ChatMessage extends ChatTurn {
  provider?: string;
}

function buildMetrics(snapshot: ProtocolSnapshot | null, balances: BalancesPayload | null) {
  if (!snapshot && !balances) return null;
  const contractBalances: Record<string, { ton: string | null; qsr: string | null; error?: string }> = {};
  for (const [address, entry] of Object.entries(balances?.balances ?? {})) {
    contractBalances[`${address.slice(0, 8)}…`] = { ton: entry.ton, qsr: entry.qsr, error: entry.error };
  }
  return {
    fetchedAt: (snapshot?.fetchedAt ?? (balances ? new Date(balances.fetchedAt) : null))?.toISOString() ?? '',
    tonReserve: snapshot ? snapshot.tonReserve.toString() : '',
    qsrReserve: snapshot ? snapshot.qsrReserve.toString() : '',
    lpSupply: snapshot ? snapshot.lpSupply.toString() : '',
    farmStaked: snapshot ? snapshot.farmStaked.toString() : '',
    stale: snapshot?.stale === true || balances?.stale === true,
    balances: contractBalances,
  };
}

const INITIAL: ChatMessage[] = [{ role: 'assistant', content: GREETING, provider: 'local-rules' }];

export function AiPanel() {
  const [mode, setMode] = useState<Mode>('chat');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chat, setChat] = useState<ChatMessage[]>(INITIAL);
  const [image, setImage] = useState('');
  const [artSeed, setArtSeed] = useState<number | null>(null);
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot | null>(null);
  const [balances, setBalances] = useState<BalancesPayload | null>(null);
  const historyRef = useRef<ChatMessage[]>(INITIAL);
  const telegram = typeof window !== 'undefined' && hasTelegramContext();

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchProtocolSnapshot().then((value) => { if (!cancelled) setSnapshot(value); }).catch(() => {});
      fetchAddressBalances().then((value) => { if (!cancelled) setBalances(value); }).catch(() => {});
    };
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const metrics = useMemo(() => buildMetrics(snapshot, balances), [snapshot, balances]);

  const submit = async () => {
    const value = prompt.trim();
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      if (mode === 'chat') {
        setChat((previous) => [...previous, { role: 'user', content: value }]);
        setPrompt('');
        const remote = telegram ? createRemoteProvider({ initData: getInitData(), metrics }) : null;
        const history: ChatTurn[] = historyRef.current.slice(-8).map(({ role, content }) => ({ role, content }));
        const { result, remoteError, usedRemote } = await generateAuto({ prompt: value, history, metrics, remote });
        const reply = result.reply;
        const next: ChatMessage[] = [
          ...historyRef.current,
          { role: 'user', content: value },
          { role: 'assistant', content: reply, provider: result.provider },
        ];
        historyRef.current = next.slice(-8);
        setChat((previous) => [...previous, { role: 'assistant', content: reply, provider: result.provider }]);
        if (remoteError) setError(`Внешняя модель недоступна (${remoteError}) — ответ собран локально.`);
        else if (!usedRemote) setError('');
      } else {
        const art = generateArt(value);
        setImage(art.image);
        setArtSeed(art.seed);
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
              {message.role === 'assistant' && message.provider && (
                <span className="ai-provider-tag">{message.provider === 'workers-ai' ? 'workers ai' : 'локально'}</span>
              )}
            </div>
          ))}
        </div>
      )}

      {mode === 'image' && image && (
        <figure className="ai-art">
          <img className="ai-image" src={image} alt="Процедурная генерация по запросу" />
          {artSeed !== null && <figcaption className="ai-caption">процедурный генератор · seed {artSeed}</figcaption>}
        </figure>
      )}

      {error && (
        <p className="ai-error" role="status">
          ⚠️ {error}
        </p>
      )}

      <div className="ai-suggestions">
        {SUGGESTIONS.slice(0, 4).map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            className="ai-suggestion"
            disabled={busy}
            onClick={() => setPrompt(suggestion)}
          >
            {suggestion}
          </button>
        ))}
      </div>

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
        Локальный движок: retrieval + правила, без ключей и без сети · Workers AI подключается сам, только если доступен · только testnet
      </p>
    </section>
  );
}
