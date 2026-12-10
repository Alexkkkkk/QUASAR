export const NETWORK_NAME = 'TON testnet';
export const QSR_DECIMALS = 9;

export interface ContractInfo {
  name: string;
  address: string;
  role: string;
  evidence: string;
}

const explorerAddress = (address: string) =>
  `https://testnet.tonscan.org/address/${encodeURIComponent(address)}`;

export const CONTRACTS: ContractInfo[] = [
  {
    name: 'QuasarMasterCore',
    address: 'kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei',
    role: 'Jetton core',
    evidence: 'Указан активным в testnet evidence snapshot.',
  },
  {
    name: 'QuasarWallet',
    address: 'kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe',
    role: 'Jetton wallet code',
    evidence: 'Аккаунт существовал в зафиксированном testnet snapshot.',
  },
  {
    name: 'QuasarDeFi',
    address: 'kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY',
    role: 'CPMM / farming getters',
    evidence: 'Указан активным в testnet evidence snapshot.',
  },
  {
    name: 'QuasarAdminTimelock',
    address: 'kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae',
    role: 'Delayed admin calls',
    evidence: 'Указан активным в testnet evidence snapshot.',
  },
].map((contract) => ({
  ...contract,
  evidence: `${contract.evidence} Текущую активность проверяйте в TonScan.`,
}));

export const getExplorerUrl = (address: string) => explorerAddress(address);
