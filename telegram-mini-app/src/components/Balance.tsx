import { formatTonAmount } from '../lib/balances';

interface BalanceValueProps {
  ton: string | null;
  qsr?: string | null;
  loading: boolean;
  error: string | null;
  showQsr?: boolean;
}

export function BalanceValue({ ton, qsr = null, loading, error, showQsr = false }: BalanceValueProps) {
  if (ton === null) {
    if (loading) return <span className="balance-value balance-pending" role="status">загружаю…</span>;
    return (
      <span className="balance-value balance-error" role="status" title={error ?? 'Баланс недоступен'}>
        {error ? 'н/д · ошибка RPC' : 'н/д'}
      </span>
    );
  }

  let parts: string[];
  try {
    parts = [`${formatTonAmount(ton)} TON`];
    if (showQsr && qsr !== null) parts.push(`${formatTonAmount(qsr)} QSR`);
  } catch {
    return <span className="balance-value balance-error" role="status" title="Сервер вернул некорректное значение баланса">ошибка данных</span>;
  }

  return (
    <span className={`balance-value${error ? ' balance-warning' : ''}`} role="status"
      title={error ? `Показан последний успешный баланс. ${error}` : loading ? 'Показан последний баланс; выполняется обновление' : 'Последний успешно полученный баланс'}>
      {parts.join(' · ')}{loading ? ' · обновление…' : error ? ' · кэш' : ''}
    </span>
  );
}

interface BalanceChipProps extends BalanceValueProps {
  label?: string;
}

export function BalanceChip({ label = 'Баланс', ...props }: BalanceChipProps) {
  return (
    <div className="balance-chip" title="Баланс адреса в TON testnet">
      <span className="balance-label">{label}</span>
      <BalanceValue {...props} />
    </div>
  );
}
