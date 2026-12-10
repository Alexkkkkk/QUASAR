import { CONTRACTS, QSR_DECIMALS } from '../data/contracts';

const TESTNET_RPC = 'https://testnet.toncenter.com/api/v2/jsonRPC';
const DEFI_ADDRESS = CONTRACTS.find((contract) => contract.name === 'QuasarDeFi')!.address;
const UNIT = 10n ** BigInt(QSR_DECIMALS);

export interface ProtocolSnapshot {
  lpSupply: bigint;
  tonReserve: bigint;
  qsrReserve: bigint;
  farmStaked: bigint;
  fetchedAt: Date;
}

type ToncenterStackItem = [string, string] | { value?: unknown };

function readInteger(item: ToncenterStackItem | undefined, method: string): bigint {
  if (item === undefined) throw new Error(`${method}: ответ не содержит ожидаемое поле`);
  const raw = Array.isArray(item) ? item[1] : item.value;
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'bigint') {
    return BigInt(raw);
  }
  throw new Error(`${method}: некорректное числовое значение`);
}

async function runGetter(method: 'poolInfo' | 'farmInfo'): Promise<ToncenterStackItem[]> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(TESTNET_RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        id: `quasar-${method}`,
        jsonrpc: '2.0',
        method: 'runGetMethod',
        params: { address: DEFI_ADDRESS, method, stack: [] },
      }),
    });
    const payload = await response.json();
    if (!response.ok || !payload?.result?.stack || payload.result.exit_code !== 0) {
      throw new Error(payload?.error?.message ?? payload?.result?.description ?? `HTTP ${response.status}`);
    }
    return payload.result.stack as ToncenterStackItem[];
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function fetchProtocolSnapshot(): Promise<ProtocolSnapshot> {
  const [pool, farm] = await Promise.all([runGetter('poolInfo'), runGetter('farmInfo')]);
  return {
    lpSupply: readInteger(pool[0], 'poolInfo'),
    tonReserve: readInteger(pool[1], 'poolInfo'),
    qsrReserve: readInteger(pool[2], 'poolInfo'),
    farmStaked: readInteger(farm[0], 'farmInfo'),
    fetchedAt: new Date(),
  };
}

export function formatCoins(raw: bigint): string {
  const whole = raw / UNIT;
  const fractional = (raw % UNIT).toString().padStart(QSR_DECIMALS, '0').slice(0, 4).replace(/0+$/, '');
  const formattedWhole = whole.toLocaleString('ru-RU');
  return fractional ? `${formattedWhole},${fractional}` : formattedWhole;
}
