import { useEffect, useState } from 'react';
import { THEME, TonConnectUIProvider, useTonAddress, useTonConnectUI } from '@tonconnect/ui-react';
import { CONTRACTS, getExplorerUrl, NETWORK_NAME } from './data/contracts';
import { useAddressBalances } from './lib/balances';
import { BalanceChip } from './components/Balance';
import { AiPanel } from './components/AiPanel';
import { AiLayers } from './components/AiLayers';
import { AiInsights } from './components/AiInsights';
import { ArchitecturePanel } from './components/ArchitecturePanel';
import { MonitoringPanel } from './components/MonitoringPanel';
import { ProtocolPanel } from './components/ProtocolPanel';
import { WalletCard } from './components/WalletCard';
import { hasTelegramContext, initializeTelegramWebApp } from './lib/telegram';

const manifestUrl = new URL('/tonconnect-manifest.json', window.location.origin).toString();

function MiniApp() {
  const [tonConnectUI, setTonConnectOptions] = useTonConnectUI();
  const walletAddress = useTonAddress();
  const [telegramContext, setTelegramContext] = useState(false);
  const [showArchitecture, setShowArchitecture] = useState(false);
  const balances = useAddressBalances(!showArchitecture, walletAddress || undefined, 30_000);

  useEffect(() => {
    const cleanup = initializeTelegramWebApp();
    setTelegramContext(hasTelegramContext());
    return () => cleanup?.();
  }, []);

  useEffect(() => {
    setTonConnectOptions({
      language: 'ru',
      uiPreferences: { theme: THEME.DARK },
    });
  }, [setTonConnectOptions, tonConnectUI]);

  return (
    <main className="app-shell" id="top">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="QUASAR — на главную">
          <img src="/quasar-icon.png" alt="" className="brand-icon" />
          <span className="brand-word">QUASAR</span>
        </a>
        <div className="topbar-badges">
          <span className="context-badge">
            <span className="context-dot" />
            {telegramContext ? 'Telegram Mini App' : 'Web Preview'}
          </span>
          <span className="network-badge">{NETWORK_NAME.toUpperCase()}</span>
        </div>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow"><span className="eyebrow-line" /> TON · READ-ONLY DASHBOARD</p>
          <h1>Protocol<br /><span>in orbit.</span></h1>
          <p className="hero-description">
            Безопасный обзор QUASAR в тестовой сети TON. Подключение кошелька — только через TON Connect.
          </p>
          <button
            type="button"
            className={`arch-toggle${showArchitecture ? ' active' : ''}`}
            onClick={() => setShowArchitecture((value) => !value)}
            aria-expanded={showArchitecture}
            aria-controls="architecture-view"
          >
            <span className="arch-toggle-icon" aria-hidden="true">
              <svg viewBox="0 0 20 20" fill="none"><rect x="2.5" y="3" width="7" height="5.5" rx="1.4" stroke="currentColor" strokeWidth="1.5" /><rect x="10.5" y="11.5" width="7" height="5.5" rx="1.4" stroke="currentColor" strokeWidth="1.5" /><path d="M6 8.5v4a2 2 0 0 0 2 2h2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
            </span>
            {showArchitecture ? 'Скрыть архитектуру' : 'Архитектура'}
          </button>
        </div>
        <div className="hero-orbit" aria-hidden="true">
          <span className="orbit-ring orbit-ring-one" />
          <span className="orbit-ring orbit-ring-two" />
          <span className="orbit-core" />
          <span className="orbit-star orbit-star-one" />
          <span className="orbit-star orbit-star-two" />
        </div>
        <div className="hero-status">
          <span className="status-pulse" />
          <div>
            <strong>Экспериментальный testnet</strong>
            <span>Mainnet не запущен · доходность не гарантируется</span>
          </div>
        </div>
      </section>

      {showArchitecture ? (
        <div id="architecture-view">
          <div className="section-heading">
            <div>
              <p className="eyebrow">LIVE TOPOLOGY</p>
              <h2>Архитектура</h2>
            </div>
            <span className="network-badge small-badge">REALTIME</span>
          </div>
          <ArchitecturePanel />
        </div>
      ) : (
      <>
      <div className="section-heading" id="wallet">
        <div>
          <p className="eyebrow">ACCOUNT</p>
          <h2>Ваш кошелёк</h2>
        </div>
        <span className="read-only-tag">Без транзакций</span>
      </div>
      <WalletCard />

      <div className="section-heading section-heading-spaced" id="protocol">
        <div>
          <p className="eyebrow">ON-CHAIN DATA</p>
          <h2>Состояние протокола</h2>
        </div>
        <span className="network-badge small-badge">TESTNET</span>
      </div>
      <ProtocolPanel />

      <div className="section-heading section-heading-spaced">
        <div>
          <p className="eyebrow">AI ASSISTANT</p>
          <h2>AI-ассистент</h2>
        </div>
        <span className="network-badge small-badge">WORKERS AI</span>
      </div>
      <AiPanel />

      <div className="section-heading section-heading-spaced">
        <div>
          <p className="eyebrow">LOCAL AI LAYER</p>
          <h2>Собственный AI-слой</h2>
        </div>
        <span className="network-badge small-badge">БЕЗ ТОКЕНОВ</span>
      </div>
      <AiLayers />

      <div className="section-heading section-heading-spaced">
        <div>
          <p className="eyebrow">AI ANALYTICS</p>
          <h2>AI-аналитика в реальном времени</h2>
        </div>
        <span className="network-badge small-badge">REALTIME</span>
      </div>
      <AiInsights />

      <div className="section-heading section-heading-spaced" id="monitoring">
        <div>
          <p className="eyebrow">SYSTEM MONITORING</p>
          <h2>Мониторинг</h2>
        </div>
        <span className="network-badge small-badge">LIVE</span>
      </div>
      <MonitoringPanel />

      <section className="contracts-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">VERIFIED ADDRESSES</p>
            <h2>Контракты</h2>
          </div>
          <a className="text-link" href="https://github.com/Alexkkkkk/QUASAR/blob/main/docs/TESTNET_REHEARSAL_EVIDENCE.md" target="_blank" rel="noreferrer">
            Evidence <span aria-hidden="true">↗</span>
          </a>
        </div>
        <p className="section-caption">Адреса подтверждены в testnet evidence репозитория; проверяйте текущий статус по ссылкам TonScan.</p>
        <div className="contract-list">
          {CONTRACTS.map((contract) => {
            const balance = balances.data?.balances[contract.address];
            return (
              <article className="contract-row" key={contract.name}>
                <div className="contract-symbol" aria-hidden="true">Q</div>
                <div className="contract-copy">
                  <div className="contract-title-line">
                    <strong>{contract.name}</strong>
                    <span className="contract-network">TESTNET</span>
                  </div>
                  <span className="contract-role">{contract.role}</span>
                  <code>{contract.address.slice(0, 9)}…{contract.address.slice(-7)}</code>
                  <BalanceChip
                    ton={balance?.ton ?? null}
                    loading={balances.loading}
                    error={balances.error ?? balance?.error ?? null}
                  />
                </div>
                <a className="explorer-link" href={getExplorerUrl(contract.address)} target="_blank" rel="noreferrer" aria-label={`Открыть ${contract.name} в TonScan`}>
                  ↗
                </a>
              </article>
            );
          })}
        </div>
        {balances.error && (
          <p className="balances-status" role="status">Балансы: {balances.error} Повтор при следующем обновлении страницы.</p>
        )}
      </section>
      </>
      )}

      {!showArchitecture && (
        <nav className="mobile-dock" aria-label="Быстрая навигация">
          <a href="#top"><span aria-hidden="true">⌂</span><small>Главная</small></a>
          <a href="#wallet"><span aria-hidden="true">◈</span><small>Кошелёк</small></a>
          <a href="#protocol"><span aria-hidden="true">◉</span><small>Протокол</small></a>
          <a href="#ai"><span aria-hidden="true">✧</span><small>AI</small></a>
          <a href="#monitoring"><span aria-hidden="true">⌁</span><small>Статус</small></a>
        </nav>
      )}

      <aside className="safety-note">
        <span className="safety-icon" aria-hidden="true">!</span>
        <p><strong>Только testnet.</strong> QUASAR не запущен в mainnet и текущий релиз не прошёл независимый аудит. Никогда не вводите seed-фразу или приватный ключ; приложение не запрашивает и не отправляет транзакции.</p>
      </aside>

      <footer className="footer">
        <span>QUASAR · Experimental TON interface</span>
        <a href="https://github.com/Alexkkkkk/QUASAR" target="_blank" rel="noreferrer">Исходный код <span aria-hidden="true">↗</span></a>
      </footer>
    </main>
  );
}

export function App() {
  return (
    <TonConnectUIProvider manifestUrl={manifestUrl}>
      <MiniApp />
    </TonConnectUIProvider>
  );
}
