import { useState } from 'react';
import {
  TonConnectButton,
  useIsConnectionRestored,
  useTonAddress,
  useTonConnectUI,
  useTonWallet,
} from '@tonconnect/ui-react';
import { useAddressBalances } from '../lib/balances';
import { BalanceValue } from './Balance';

function networkLabel(chain: string | undefined): string {
  if (chain === '-3') return 'TON testnet';
  if (chain === '-239') return 'TON mainnet';
  return chain ? `Сеть ${chain}` : 'Не определена';
}

function shortAddress(address: string): string {
  return address.length > 18 ? `${address.slice(0, 10)}…${address.slice(-8)}` : address;
}

export function WalletCard() {
  const wallet = useTonWallet();
  const address = useTonAddress();
  const restored = useIsConnectionRestored();
  const [tonConnectUI] = useTonConnectUI();
  const [message, setMessage] = useState('');
  const [balanceRefreshKey, setBalanceRefreshKey] = useState(0);
  const chain = wallet?.account.chain;
  const isTestnet = chain === '-3';
  const balances = useAddressBalances(Boolean(address), address || undefined, 60_000, balanceRefreshKey);
  const walletBalance = address ? balances.data?.balances[address] : undefined;

  const copyAddress = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setMessage('Адрес скопирован');
    } catch {
      setMessage('Не удалось скопировать адрес');
    }
  };

  const disconnect = async () => {
    setMessage('');
    await tonConnectUI.disconnect();
  };

  return (
    <section className="panel wallet-panel" aria-labelledby="wallet-heading">
      <div className="wallet-main">
        <div className="wallet-state-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M3.5 8.2A2.7 2.7 0 0 1 6.2 5.5h11.2a2.4 2.4 0 0 1 2.4 2.4v10.6H6.2a2.7 2.7 0 0 1-2.7-2.7V8.2Z" stroke="currentColor" strokeWidth="1.5" />
            <path d="M3.8 8.3h13.7a2.3 2.3 0 0 1 2.3 2.3v1.8h-5a2.1 2.1 0 0 1 0-4.2h5" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="15.2" cy="10.3" r=".7" fill="currentColor" />
          </svg>
        </div>
        <div className="wallet-state-copy">
          <p className="card-kicker">WALLET CONNECTION</p>
          <h3 id="wallet-heading">{!restored ? 'Восстанавливаем сессию…' : wallet ? 'Кошелёк подключён' : 'Кошелёк не подключён'}</h3>
          <span>{wallet ? wallet.device.appName : 'Подключение проходит через официальный TON Connect'}</span>
        </div>
        <span className={`connection-indicator ${wallet ? 'connected' : ''}`} aria-label={wallet ? 'Подключено' : 'Отключено'} />
      </div>

      <div className="wallet-divider" />

      {wallet ? (
        <div className="wallet-details">
          <div className="wallet-detail">
            <span>Адрес</span>
            <div className="address-line">
              <code title={address}>{shortAddress(address)}</code>
              <button type="button" className="icon-button" onClick={() => void copyAddress()} aria-label="Скопировать адрес">
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="7" y="7" width="9" height="10" rx="2" stroke="currentColor" strokeWidth="1.4" /><path d="M12 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" stroke="currentColor" strokeWidth="1.4" /></svg>
              </button>
            </div>
          </div>
          <div className="wallet-detail">
            <span>Баланс</span>
            <BalanceValue
              ton={walletBalance?.ton ?? null}
              qsr={walletBalance?.qsr ?? null}
              showQsr
              loading={balances.loading}
              error={balances.error ?? walletBalance?.error ?? null}
            />
          </div>
          <div className="wallet-detail">
            <span>Сеть кошелька</span>
            <strong className={isTestnet ? 'network-match' : 'network-mismatch'}>{networkLabel(chain)}</strong>
          </div>
          {!isTestnet && <p className="network-warning">QUASAR работает в testnet. Сеть кошелька не совпадает; доступных транзакций в приложении нет.</p>}
          <div className="wallet-actions">
            <button
              type="button"
              className="refresh-button"
              onClick={() => setBalanceRefreshKey((value) => value + 1)}
              disabled={balances.loading}
            >
              {balances.loading ? 'Обновляю…' : '↻ Обновить баланс'}
            </button>
            <button type="button" className="disconnect-button" onClick={() => void disconnect()}>Отключить</button>
          </div>
          {balances.error && walletBalance && (
            <span className="wallet-safety" role="status">Показан последний полученный баланс. Обновление не удалось: {balances.error}</span>
          )}
          {message && <span className="inline-message" role="status">{message}</span>}
        </div>
      ) : (
        <div className="wallet-connect-area">
          <p>Подключите кошелёк, чтобы увидеть его адрес, баланс и сеть. Подписание и отправка транзакций здесь не выполняются.</p>
          <div className="ton-connect-root"><TonConnectButton className="ton-connect-button" /></div>
        </div>
      )}
    </section>
  );
}
