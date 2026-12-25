import { useState } from 'react';
import { useTonAddress, useTonWallet } from '@tonconnect/ui-react';
import { CONTRACTS, getExplorerUrl } from '../data/contracts';
import { useAddressBalances } from '../lib/balances';
import { BalanceValue } from './Balance';

const REFRESH_INTERVAL_MS = 30_000;

function shortAddress(address: string): string {
  return address.length > 16 ? `${address.slice(0, 9)}…${address.slice(-6)}` : address;
}

function formatUpdatedAt(date: Date): string {
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

interface ArchNodeProps {
  title: string;
  subtitle?: string;
  state?: 'ok' | 'pending' | 'error' | 'off';
  children?: React.ReactNode;
  defaultOpen?: boolean;
}

function ArchNode({ title, subtitle, state, children, defaultOpen = false }: ArchNodeProps) {
  return (
    <details className={`arch-node arch-node-details${state ? ` arch-node-${state}` : ''}`} open={defaultOpen}>
      <summary className="arch-node-summary">
        <span className="arch-node-summary-copy">
          <strong>{title}</strong>
          {subtitle && <span className="arch-node-sub">{subtitle}</span>}
        </span>
        <span className="arch-node-summary-meta">
          {state && state !== 'off' && <span className={`arch-dot arch-dot-${state}`} aria-hidden="true" />}
          <span className="arch-expand-label">Подробнее</span>
          <svg className="arch-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </summary>
      {children && <div className="arch-node-details-body">{children}</div>}
    </details>
  );
}

function StaticTag() {
  return <span className="arch-tag" title="У узла нет источника живых данных">СТАТИЧНО</span>;
}

export function ArchitecturePanel() {
  const wallet = useTonWallet();
  const address = useTonAddress();
  const [refreshKey, setRefreshKey] = useState(0);
  const balances = useAddressBalances(true, address || undefined, REFRESH_INTERVAL_MS, refreshKey);

  const byName = (name: string) => CONTRACTS.find((contract) => contract.name === name)!;
  const entryOf = (addr: string) => balances.data?.balances[addr];
  const nodeState = (addr: string): 'ok' | 'pending' | 'error' => {
    if (balances.loading && !balances.data) return 'pending';
    const entry = entryOf(addr);
    if (!entry || entry.ton === null) return 'error';
    return 'ok';
  };

  const renderContractNode = (name: string, subtitle: string) => {
    const contract = byName(name);
    const entry = entryOf(contract.address);
    return (
      <ArchNode title={name} subtitle={subtitle} state={nodeState(contract.address)}>
        <div className="arch-detail-grid">
          <span>Адрес контракта</span>
          <a className="arch-node-link" href={getExplorerUrl(contract.address)} target="_blank" rel="noreferrer">
            <code>{shortAddress(contract.address)}</code>
          </a>
          <span>Баланс TON</span>
          <BalanceValue ton={entry?.ton ?? null} loading={balances.loading} error={balances.error ?? entry?.error ?? null} />
          <span>Назначение</span>
          <span>{contract.role}</span>
          <span>Источник</span>
          <span>TON testnet · чтение состояния</span>
        </div>
      </ArchNode>
    );
  };

  const updatedAt = balances.data ? new Date(balances.data.fetchedAt) : null;

  return (
    <section className="panel arch-panel" aria-label="Архитектура QUASAR в testnet">
      <div className="protocol-panel-head">
        <div>
          <span className="live-read-dot" />
          <span className="card-kicker">LIVE TOPOLOGY · TESTNET</span>
          <span className="arch-sync-label">{balances.loading ? 'СИНХРОНИЗАЦИЯ' : 'МОНИТОРИНГ'}</span>
        </div>
        <button
          type="button"
          className="refresh-button"
          onClick={() => setRefreshKey((key) => key + 1)}
          disabled={balances.loading}
          aria-label="Обновить данные архитектуры"
        >
          <svg className={balances.loading ? 'refresh-icon spinning' : 'refresh-icon'} viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M16.4 8A6.5 6.5 0 0 0 5.2 4.9L3.7 6.4M3.7 6.4V3.7M3.7 6.4h2.7M3.6 12a6.5 6.5 0 0 0 11.2 3.1l1.5-1.5m0 0v2.7m0-2.7h-2.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{balances.loading ? 'Сверяю…' : 'Обновить'}</span>
        </button>
      </div>

      <div className="arch-canvas">
        <div className="arch-static-group">
          <span className="arch-group-title">ДРУГИЕ TOLK TARGETS · DEPLOYMENT НЕ ПОДТВЕРЖДЁН</span>
          <div className="arch-static-nodes">
            <div className="arch-node arch-node-static">
              <div className="arch-node-head"><strong>QuasarMaster</strong><StaticTag /></div>
              <span className="arch-node-sub">Tolk target без подтверждённого deployment</span>
            </div>
            <div className="arch-node arch-node-static">
              <div className="arch-node-head"><strong>Staking / Vesting / Referral</strong><StaticTag /></div>
              <span className="arch-node-sub">Модули вне текущего testnet релиза</span>
            </div>
          </div>
        </div>

        <div className="arch-flow">
          <ArchNode
            title="TON Connect · источник кошелька"
            subtitle={address ? 'Кошелёк подключён' : 'Ожидает подключения кошелька'}
            state={address ? 'ok' : 'off'}
          >
            <div className="arch-detail-grid">
              <span>Подключение</span><span>{wallet ? wallet.device.appName : 'TON Connect'}</span>
              <span>Адрес</span><span>{address ? shortAddress(address) : 'Не подключён'}</span>
              <span>Режим</span><span>Только чтение балансов · без подписи транзакций</span>
            </div>
          </ArchNode>

          <div className="arch-edge arch-edge-dotted"><span>СИНХРОНИЗАЦИЯ АДРЕСА И СОСТОЯНИЯ</span></div>

          <ArchNode
            title="Пользовательский wallet"
            subtitle={wallet ? wallet.device.appName : 'TON Connect · не подключён'}
            state={address ? nodeState(address) : 'off'}
            defaultOpen={Boolean(address)}
          >
            {address ? (
              <div className="arch-detail-grid">
                <span>Адрес</span>
                <a className="arch-node-link" href={getExplorerUrl(address)} target="_blank" rel="noreferrer"><code>{shortAddress(address)}</code></a>
                <span>Баланс TON / QSR</span>
                <BalanceValue ton={entryOf(address)?.ton ?? null} qsr={entryOf(address)?.qsr ?? null} showQsr loading={balances.loading} error={balances.error ?? entryOf(address)?.error ?? null} />
                <span>Сеть</span><span>TON testnet</span>
              </div>
            ) : <span className="arch-node-sub">Подключите кошелёк, чтобы увидеть адрес и баланс.</span>}
          </ArchNode>

          <div className="arch-edge arch-edge-bidi" aria-hidden="true">↔</div>
          {renderContractNode('QuasarMasterCore', 'Jetton core · testnet')}
          <div className="arch-edge" aria-hidden="true">→</div>
          {renderContractNode('QuasarWallet', 'Jetton wallet code')}
          <div className="arch-edge" aria-hidden="true">→</div>
          {renderContractNode('QuasarDeFi', 'CPMM / farming getters')}
          <div className="arch-edge" aria-hidden="true">→</div>
          {renderContractNode('QuasarAdminTimelock', 'Delayed admin calls')}
        </div>
      </div>

      <div className="arch-activity">
        <div className="arch-activity-head">
          <div><span className="arch-activity-pulse" /><strong>Лента операций</strong></div>
          <span className="arch-feed-state">ИСТОЧНИК НЕ ПОДКЛЮЧЁН</span>
        </div>
        <p>Здесь будут отображаться отправитель, получатель, сумма, комиссия, хеш, доставка и bounce. Сейчас API предоставляет снимки балансов, но не поток транзакций — поэтому реальные переводы пока не показываются.</p>
      </div>

      {balances.error ? (
        <p className="rpc-status error-status" role="status">{balances.error} Повторите обновление вручную или дождитесь следующей проверки.</p>
      ) : balances.data?.stale ? (
        <p className="rpc-status error-status" role="status">Данные TON RPC могут быть устаревшими. Последний снимок: {updatedAt ? formatUpdatedAt(updatedAt) : 'время неизвестно'}.</p>
      ) : (
        <p className="rpc-status" role="status">
          {updatedAt ? `Снимок балансов получен ${formatUpdatedAt(updatedAt)} · резервная сверка каждые 30 сек.` : 'Ожидание ответа TON testnet RPC…'}
          {balances.loading && balances.data ? ' Проверяю обновления…' : ''}
        </p>
      )}

      <div className="read-only-footer">
        <span>TON testnet · getAddressBalance · jetton/wallets</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только чтение</span>
      </div>
    </section>
  );
}
