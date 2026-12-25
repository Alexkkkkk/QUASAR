import { useState } from 'react';
import { useTonAddress, useTonWallet } from '@tonconnect/ui-react';
import { CONTRACTS, getExplorerUrl } from '../data/contracts';
import { formatTonAmount, useAddressBalances, type ChainEvent } from '../lib/balances';
import { BalanceValue } from './Balance';

const REFRESH_INTERVAL_MS = 30_000;

function shortAddress(address: string): string {
  return address.length > 16 ? `${address.slice(0, 9)}…${address.slice(-6)}` : address;
}

function formatUpdatedAt(date: Date): string {
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function eventLabel(event: ChainEvent): string {
  if (event.type === 'transactions') return 'Транзакции';
  if (event.type === 'actions') return 'Действия контракта';
  if (event.type === 'account_state_change') return 'Изменение баланса TON';
  if (event.type === 'jettons_change') return 'Изменение баланса Jetton';
  return 'Трасса отменена';
}

function eventHash(event: ChainEvent): string {
  return event.trace_external_hash_norm || event.event_id;
}

function eventSummary(event: ChainEvent): string {
  if (event.type === 'transactions') return `${event.transactions?.length ?? 0} транзакций в трассе`;
  if (event.type === 'actions') {
    const types = (event.actions || []).map((action) => typeof action.type === 'string' ? action.type : 'action');
    return types.length ? types.join(' · ') : 'Действия получены';
  }
  if (event.type === 'account_state_change') return event.account || 'Аккаунт обновлён';
  if (event.type === 'jettons_change') {
    const jetton = event.jetton || {};
    return typeof jetton.owner === 'string' ? `Владелец: ${shortAddress(jetton.owner)}` : 'Jetton wallet обновлён';
  }
  return 'Промежуточная трасса признана недействительной';
}

function eventTime(event: ChainEvent): string {
  if (typeof event.received_at !== 'string') return 'Время неизвестно';
  const date = new Date(event.received_at);
  return Number.isNaN(date.getTime()) ? 'Время неизвестно' : formatUpdatedAt(date);
}

function messageFlow(message: unknown): string | null {
  if (typeof message !== 'object' || message === null) return null;
  const item = message as Record<string, unknown>;
  const source = typeof item.source === 'string' ? shortAddress(item.source) : 'внешний источник';
  const destination = typeof item.destination === 'string' ? shortAddress(item.destination) : 'неизвестный получатель';
  const value = typeof item.value === 'string' && /^\\d+$/.test(item.value)
    ? `${formatTonAmount(item.value)} TON`
    : null;
  return `${source} → ${destination}${value ? ` · ${value}` : ''}`;
}
function transactionBalance(tx: Record<string, unknown>): string | null {
  const before = tx.account_state_before as Record<string, unknown> | undefined;
  const after = tx.account_state_after as Record<string, unknown> | undefined;
  if (typeof before?.balance !== 'string' || typeof after?.balance !== 'string'
    || !/^\\d+$/.test(before.balance) || !/^\\d+$/.test(after.balance)) return null;
  const delta = BigInt(after.balance) - BigInt(before.balance);
  const sign = delta >= 0n ? '+' : '−';
  const amount = formatTonAmount((delta < 0n ? -delta : delta).toString());
  return `до ${formatTonAmount(before.balance)} → после ${formatTonAmount(after.balance)} TON · Δ ${sign}${amount} TON`;
}

function transactionExecution(tx: Record<string, unknown>): string {
  const description = tx.description as Record<string, unknown> | undefined;
  if (!description) return 'Детали выполнения отсутствуют';
  if (description.aborted === true) return 'Выполнение прервано';
  const bounce = description.bounce as Record<string, unknown> | undefined;
  if (typeof bounce?.type === 'string') return `Bounce phase: ${bounce.type}`;
  const action = description.action as Record<string, unknown> | undefined;
  if (action?.success === false) return 'Ошибка action phase';
  if (action?.success === true) return 'Action phase завершилась успешно';
  return 'Исполнение транзакции зафиксировано; проверьте всю trace для результата доставки';
}


interface ArchNodeProps {
  title: string;
  subtitle?: string;
  state?: 'ok' | 'pending' | 'error' | 'off';
  children?: React.ReactNode;
  defaultOpen?: boolean;
}

function ArchNode({ title, subtitle, state, children, defaultOpen = false }: ArchNodeProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className={`arch-node arch-node-details${state ? ` arch-node-${state}` : ''}`}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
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

          <div className={`arch-edge arch-edge-dotted${balances.loading ? ' arch-edge-syncing' : ''}`}><span>СИНХРОНИЗАЦИЯ АДРЕСА И СОСТОЯНИЯ</span></div>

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

      <div className={`arch-activity arch-activity-live-${balances.feedStatus}`}>
        <div className="arch-activity-head">
          <div><span className={`arch-activity-pulse arch-activity-${balances.feedStatus}`} /><strong>Лента операций TON</strong></div>
          <span className={`arch-feed-state arch-feed-${balances.feedStatus}`}>
            {balances.feedStatus === 'connected' ? 'ПОТОК ПОДКЛЮЧЁН'
              : balances.feedStatus === 'connecting' ? 'ПОДКЛЮЧЕНИЕ'
                : balances.feedStatus === 'reconnecting' ? 'ПЕРЕПОДКЛЮЧЕНИЕ'
                  : balances.feedStatus === 'not_configured' ? 'НУЖЕН API KEY' : 'ОШИБКА ПОТОКА'}
          </span>
        </div>
        {balances.feedError && <p className="arch-feed-error">{balances.feedError}</p>}
        {balances.events.length === 0 ? (
          <p>Ожидание событий TON testnet. События появятся после подключения Streaming API и поступления новых транзакций по отслеживаемым адресам.</p>
        ) : (
          <div className="arch-event-list" aria-live="polite">
            {balances.events.map((event) => (
              <details className="arch-event" key={event.event_id}>
                <summary>
                  <span className="arch-event-main">
                    <strong>{eventLabel(event)}</strong>
                    <span>{eventSummary(event)}</span>
                  </span>
                  <span className="arch-event-meta">
                    <span className={`arch-finality arch-finality-${event.type === 'trace_invalidated' ? 'invalidated' : event.finality || 'confirmed'}`}>{event.type === 'trace_invalidated' ? 'invalidated' : event.finality || 'confirmed'}</span>
                    <time>{eventTime(event)}</time>
                  </span>
                </summary>
                <div className="arch-event-detail">
                  <span>Trace / event ID</span><code>{eventHash(event)}</code>
                  {event.transactions?.slice(0, 8).map((tx, index) => (
                    <div className="arch-tx-row" key={String(tx.hash || tx.lt || index)}>
                      <span>Transaction</span>
                      <code>{typeof tx.hash === 'string' ? tx.hash : typeof tx.lt === 'string' ? `LT ${tx.lt}` : 'Hash отсутствует'}</code>
                      {typeof tx.account === 'string' && <><span>Аккаунт</span><code>{tx.account}</code></>}
                      {typeof tx.total_fees === 'string' && <><span>Комиссия (nanoton)</span><code>{tx.total_fees}</code></>}
                      <span>Результат исполнения</span><strong>{transactionExecution(tx)}</strong>
                      {transactionBalance(tx) && <><span>Остаток аккаунта</span><code>{transactionBalance(tx)}</code></>}
                      {tx.in_msg !== undefined && messageFlow(tx.in_msg) && <><span>Входящее сообщение</span><code>{messageFlow(tx.in_msg)}</code></>}
                      {Array.isArray(tx.out_msgs) && tx.out_msgs.slice(0, 6).map((message, messageIndex) => (
                        <div className="arch-tx-message" key={`out-${messageIndex}`}><span>Исходящее сообщение {messageIndex + 1}</span><code>{messageFlow(message) || 'Поля сообщения не распознаны'}</code></div>
                      ))}
                    </div>
                  ))}
                  {event.actions?.slice(0, 8).map((action, index) => (
                    <div className="arch-tx-row" key={String(action.action_id || index)}>
                      <span>Action</span><strong>{typeof action.type === 'string' ? action.type : 'Unknown action'}</strong>
                      <span>Результат</span><strong>{action.success === true ? 'Успешно' : action.success === false ? 'Ошибка' : 'Не определён'}</strong>
                      {action.details !== undefined && action.details !== null && <pre>{JSON.stringify(action.details, null, 2)}</pre>}
                    </div>
                  ))}
                  {event.type === 'jettons_change' && event.jetton !== undefined && <pre>{JSON.stringify(event.jetton, null, 2)}</pre>}
                </div>
              </details>
            ))}
          </div>
        )}
        <p className="arch-activity-note">Поток отображает подтверждённые события. Для полной истории после разрыва соединения нужна сверка через TON API v3; анимация не означает успешное зачисление. Финальный результат определяется состоянием trace.</p>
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
