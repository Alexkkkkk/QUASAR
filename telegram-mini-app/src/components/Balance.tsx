import { formatTonAmount } from '../lib/balances';

interface BalanceValueProps {
  ton: string | null;
  qsr?: string | null;
  loading: boolean;
  error: string | null;
  showQsr?: boolean;
}

export function BalanceValue({ ton, qsr = null, loading, error, showQsr = false }: BalanceValueProps) {
  if (loading) {
    return <span className="balance-value balance-pending">загружаю…</span>;
  }
  if (ton === null) {
    return <span className="balance-value balance-error" title={error ?? 'Баланс недоступен'}>н/д</span>;
  }
  const parts = [`${formatTonAmount(ton)} TON`];
  if (showQsr && qsr !== null) parts.push(`${formatTonAmount(qsr)} QSR`);
  return <span className="balance-value">{parts.join(' · ')}</span>;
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
