import { formatBig } from './localChat';
import type { AnalyzeResult, InsightLine, MetricsPayload } from './types';

// ---------------------------------------------------------------------------
// Аналитический слой без моделей: набор правил + скор здоровья.
// Каждое утверждение выводится из конкретного поля метрик, поэтому текст и
// числа не могут разойтись.
// ---------------------------------------------------------------------------

const TESTNET_REMINDER = 'Это testnet без аудита: mainnet не запущен, реальных средств здесь нет.';

function toBig(raw: string | null | undefined): bigint | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    return BigInt(raw);
  } catch {
    return null;
  }
}

function percent(part: bigint, whole: bigint): string {
  if (whole === 0n) return 'н/д';
  const scaled = Number((part * 10_000n) / whole) / 100;
  return `${scaled.toFixed(2).replace('.', ',')}%`;
}

export function analyzeMetrics(metrics: MetricsPayload | null | undefined): AnalyzeResult {
  const trace: string[] = [];
  if (!metrics) {
    return {
      text: 'Живых метрик пока нет: жду первый ответ poolInfo/farmInfo и балансы контрактов. Анализ появится автоматически после чтения сети.',
      provider: 'local-rules',
      score: 0,
      lines: [],
      trace: ['no-metrics'],
    };
  }

  const tonReserve = toBig(metrics.tonReserve);
  const qsrReserve = toBig(metrics.qsrReserve);
  const lpSupply = toBig(metrics.lpSupply);
  const farmStaked = toBig(metrics.farmStaked);
  const balanceEntries = Object.entries(metrics.balances ?? {});
  const balanceErrors = balanceEntries.filter(([, entry]) => typeof entry.error === 'string' && entry.error);
  const balanceRead = balanceEntries.filter(([, entry]) => entry.ton !== null);

  const lines: InsightLine[] = [];
  const findings: string[] = [];
  let score = 100;

  // 1. Резервы пула
  if (tonReserve === null || qsrReserve === null) {
    lines.push({ label: 'Резервы пула', value: 'не прочитаны', tone: 'alert' });
    findings.push('poolInfo не вернул резервы — пул не читается, любые оценки ликвидности сейчас невозможны.');
    score -= 40;
    trace.push('reserve-missing');
  } else if (tonReserve === 0n || qsrReserve === 0n) {
    lines.push({
      label: 'Резервы пула',
      value: `${formatBig(tonReserve)} TON / ${formatBig(qsrReserve)} QSR`,
      tone: 'alert',
    });
    findings.push(
      `Один из резервов пула пуст (TON ${formatBig(tonReserve)}, QSR ${formatBig(qsrReserve)}) — обменов в такой конфигурации не будет, пул фактически не инициализирован.`,
    );
    score -= 35;
    trace.push('reserve-zero');
  } else {
    const tenths = Number((tonReserve * 1_000_000n) / qsrReserve) / 1_000_000;
    lines.push({
      label: 'Резервы пула',
      value: `${formatBig(tonReserve)} TON / ${formatBig(qsrReserve)} QSR`,
      tone: 'ok',
    });
    findings.push(`Пул живой: ${formatBig(tonReserve)} TON против ${formatBig(qsrReserve)} QSR, отношение ${tenths} TON за 1 QSR (это отношение резервов, не рыночная цена).`);
    trace.push('reserve-ok');
    if (tenths > 100) {
      findings.push('Отношение резервов выглядит несбалансированным — вероятно, тестовое состояние пула, а не реальный рынок.');
      score -= 5;
      trace.push('reserve-skew');
    }
  }

  // 2. LP supply
  if (lpSupply === null) {
    lines.push({ label: 'LP supply', value: 'не прочитан', tone: 'warn' });
    score -= 10;
  } else if (lpSupply === 0n) {
    lines.push({ label: 'LP supply', value: '0', tone: 'alert' });
    findings.push('LP-токены не эмитированы: ликвидность в пул ещё не вносилась либо она выведена полностью.');
    score -= 20;
    trace.push('lp-zero');
  } else {
    lines.push({ label: 'LP supply', value: formatBig(lpSupply), tone: 'ok' });
  }

  // 3. Фарминг относительно QSR-резерва
  if (farmStaked !== null && qsrReserve !== null && qsrReserve > 0n) {
    const share = percent(farmStaked, qsrReserve);
    lines.push({
      label: 'В фарминге',
      value: `${formatBig(farmStaked)} QSR`,
      tone: 'ok',
    });
    findings.push(`В фарминге ${formatBig(farmStaked)} QSR — ${share} от QSR-резерва пула.`);
    trace.push('farm-ok');
  } else if (farmStaked === 0n) {
    lines.push({ label: 'В фарминге', value: '0 QSR', tone: 'warn' });
    findings.push('Фарминг пуст: никто не застейкал QSR, доходность считать не из чего.');
    score -= 5;
    trace.push('farm-empty');
  }

  // 4. Балансы контрактов
  if (balanceEntries.length) {
    const failed = balanceErrors.length;
    const tone: InsightLine['tone'] = failed === 0 ? 'ok' : failed === balanceEntries.length ? 'alert' : 'warn';
    lines.push({
      label: 'Балансы адресов',
      value: `${balanceRead.length}/${balanceEntries.length} прочитано`,
      tone,
    });
    if (failed === 0) {
      findings.push(`Балансы прочитаны у всех ${balanceEntries.length} адресов — RPC отвечает штатно.`);
      trace.push('balances-ok');
    } else {
      const reason = balanceErrors[0][1].error ?? 'неизвестная ошибка';
      findings.push(
        `У ${failed} из ${balanceEntries.length} адресов баланс не прочитан (${reason}) — это ограничение RPC-провайдера, а не поломка контрактов.`,
      );
      score -= Math.min(20, failed * 5);
      trace.push('balances-partial');
    }
  }

  // 5. Свежесть
  if (metrics.stale) {
    lines.push({ label: 'Свежесть', value: 'кэш', tone: 'warn' });
    findings.push('Метрики из кэша: последнее чтение сети не удалось, выводы могут отставать.');
    score -= 15;
    trace.push('stale');
  } else if (metrics.fetchedAt) {
    lines.push({ label: 'Свежесть', value: metrics.fetchedAt.replace('T', ' ').slice(0, 19) + ' UTC', tone: 'ok' });
    trace.push('fresh');
  }

  score = Math.max(0, Math.min(100, score));
  const verdict =
    score >= 85 ? 'Состояние штатное' : score >= 60 ? 'Состояние рабочее, есть замечания' : score >= 30 ? 'Состояние частично деградировало' : 'Состояние критическое';

  const text = [
    `${verdict} (${score}/100).`,
    ...findings.slice(0, 4),
    TESTNET_REMINDER,
  ].join(' ');

  return { text, provider: 'local-rules', score, lines, trace };
}
