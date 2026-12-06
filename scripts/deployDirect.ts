import { mnemonicToWalletKey } from '@ton/crypto';
import { TonClient, WalletContractV4, internal } from '@ton/ton';
import { toNano, beginCell } from '@ton/core';
import { Counter, storeIncrement } from '../build/counter/counter_Counter';
import * as fs from 'fs';

const z = (ms: number) => new Promise(r => setTimeout(r, ms));
// toncenter public API: ~1 req/sec per IP — throttle every call and retry on 429
async function call<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try { await z(1300); return await fn(); }
    catch (e: any) {
      const rate = e?.response?.status === 429 || /Ratelimit/i.test(e?.response?.data?.result ?? '');
      if (!rate || i >= tries - 1) throw e;
      await z(6000);
    }
  }
}

(async () => {
  const env = fs.readFileSync('.env', 'utf8');
  const words = env.match(/BLUEPRINT_MNEMONIC=(.+)/)![1].trim();
  const key = await mnemonicToWalletKey(words.split(/\s+/));
  const client = new TonClient({ endpoint: 'https://testnet.toncenter.com/api/v2/jsonRPC' });
  const wallet = WalletContractV4.create({ publicKey: key.publicKey, workchain: 0 });
  const wc = client.open(wallet);
  const counter = client.open(await Counter.fromInit(10101n));
  const init = (counter as any).init;
  console.log('WALLET:' + wallet.address.toString());
  console.log('COUNTER:' + counter.address.toString());
  const seqno = await call(() => wc.getSeqno());
  const bal = await call(() => client.getBalance(wallet.address));
  console.log('SEQNO:' + seqno, 'BALANCE:' + bal.toString());
  if (bal === 0n) { console.log('BALANCE_ZERO'); return; }
  const body = beginCell().store(storeIncrement({ $$type: 'Increment' } as never)).endCell();
  await call(() => wc.sendTransfer({
    secretKey: key.secretKey,
    seqno,
    messages: [internal({ to: counter.address, value: toNano('0.05'), init, body })],
  }));
  console.log('TRANSFER_SENT seqno=' + seqno);
  for (let i = 0; i < 30; i++) {
    await z(4500);
    const s = await call(() => wc.getSeqno()).catch(() => seqno);
    if (s > seqno) {
      const txs = await call(() => client.getTransactions(wallet.address, { limit: 5 }));
      for (const tx of txs) {
        if (tx.outMessages.keys().length > 0) {
          console.log('TX_HASH:' + tx.hash().toString('hex'));
          console.log('TOTAL:' + (await call(() => counter.getTotal())).toString());
          return;
        }
      }
    }
  }
  console.log('TX_NOT_SEEN_YET');
})();
