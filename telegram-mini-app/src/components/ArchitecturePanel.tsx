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
}

function ArchNode({ title, subtitle, state, children }: ArchNodeProps) {
  return (
    <div className={`arch-node${state ? ` arch-node-${state}` : ''}`}>
      <div className="arch-node-head">
        <strong>{title}</strong>
        {state && state !== 'off' && <span className={`arch-dot arch-dot-${state}`} aria-hidden="true" />}
      </div>
      {subtitle && <span className="arch-node-sub">{subtitle}</span>}
      {children}
    </div>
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
        <a className="arch-node-link" href={getExplorerUrl(contract.address)} target="_blank" rel="noreferrer">
          <code>{shortAddress(contract.address)}</code>
        </a>
        <BalanceValue
          ton={entry?.ton ?? null}
          loading={balances.loading}
          error={balances.error ?? entry?.error ?? null}
        />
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
        </div>
        <button
          type="button"
          className="refresh-button"
          onClick={() => setRefreshKey((key) => key + 1)}
          disabled={balances.loading}
          aria-label="Обновить данные архитектуры"
        >
          <svg className={balances.loading ? 'refresh-icon spinning' : 'refresh-icon'} viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M16.4 8A6.5 6.5 0 0 0 5.2 4.9L3.7 6.4M3.7 6.4V3.7M3.7 6.4h2.7M3.6 12a6.5 6.5 0 0 0 11.2 3.1l1.5-1.5m0 0v2.7m0-2.7h-2.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{balances.loading ? 'Сверяю…' : 'Обновить'}</span>
        </button>
      </div>

      <div className="arch-canvas">
        <div className="arch-static-group">
          <span className="arch-group-title">Другие Tolk targets: deployment не подтверждён</span>
          <div className="arch-static-nodes">
            <div className="arch-node arch-node-static">
              <div className="arch-node-head"><strong>QuasarMaster</strong><StaticTag /></div>
              <span className="arch-node-sub">Tolk target без подтверждённого deployment</span>
            </div>
            <div className="arch-node arch-node-static">
              <div className="arch-node-head"><strong>Staking / Vesting / Referral modules</strong><StaticTag /></div>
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
            <span className="arch-node-sub">Подключение через TON Connect; баланс читается отдельно из TON testnet RPC</span>
          </ArchNode>

          <div className="arch-edge arch-edge-dotted">
            <span>читает сеть и адрес из deployment.json</span>
          </div>

          <ArchNode
            title="Пользовательский wallet"
            subtitle={wallet ? wallet.device.appName : 'TON Connect · не подключён'}
            state={address ? nodeState(address) : 'off'}
          >
            {address ? (
              <>
                <code className="arch-node-addr">{shortAddress(address)}</code>
                <BalanceValue
                  ton={entryOf(address)?.ton ?? null}
                  qsr={entryOf(address)?.qsr ?? null}
                  showQsr
                  loading={balances.loading}
                  error={balances.error ?? entryOf(address)?.error ?? null}
                />
              </>
            ) : (
              <span className="arch-node-sub">Подключите кошелёк, чтобы увидеть адрес и баланс</span>
            )}
          </ArchNode>

          <div className="arch-edge arch-edge-bidi" aria-hidden="true">↔</div>

          {renderContractNode('QuasarMasterCore', 'подтверждён в testnet · Jetton core')}
          <div className="arch-edge" aria-hidden="true">→</div>
          {renderContractNode('QuasarWallet', 'active · Jetton wallet code')}
          <div className="arch-edge" aria-hidden="true">→</div>
          {renderContractNode('QuasarDeFi', 'CPMM / farming getters')}
          <div className="arch-edge" aria-hidden="true">→</div>
          {renderContractNode('QuasarAdminTimelock', 'Delayed admin calls')}
        </div>
      </div>

      {balances.error ? (
        <p className="rpc-status error-status" role="status">
          {balances.error} Повтор — кнопкой «Обновить» или автоматически через 30 сек.
        </p>
      ) : balances.data?.stale ? (
        <p className="rpc-status error-status" role="status">
          Данные TON RPC могут быть устаревшими. Последний снимок: {updatedAt ? formatUpdatedAt(updatedAt) : 'время неизвестно'}. Проверяю обновления автоматически.
        </p>
      ) : (
        <p className="rpc-status" role="status">
          {updatedAt
            ? `Он-чейн статусы обновлены ${formatUpdatedAt(updatedAt)} · проверка каждые 30 сек.`
            : 'Ожидание ответа TON testnet RPC…'}
          {balances.loading && balances.data ? ' Проверяю новые данные…' : ''}
        </p>
      )}

      <div className="read-only-footer">
        <span>getAddressBalance · jetton/wallets</span>
        <span className="read-only-lock"><span aria-hidden="true">◈</span> Только чтение</span>
      </div>
    </section>
  );
}
