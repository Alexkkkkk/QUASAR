import { fromNano } from '@ton/core';
import { NetworkProvider } from '@ton/blueprint';

export async function run(provider: NetworkProvider) {
    const bal = await provider.api().getBalance(provider.sender().address!);
    console.log('Wallet:', provider.sender().address!.toString());
    console.log('Balance:', fromNano(bal), 'TON');
}
