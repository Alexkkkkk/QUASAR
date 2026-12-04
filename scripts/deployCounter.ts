import { toNano } from '@ton/core';
import { Counter } from '../build/counter/counter_Counter';
import { NetworkProvider } from '@ton/blueprint';

export async function run(provider: NetworkProvider) {
    const counter = provider.open(await Counter.fromInit(BigInt(10101)));
    await counter.send(provider.sender(), { value: toNano('0.05') }, { $$type: 'Increment' } as never);
    console.log('Counter deployed at:', counter.address.toString());
    console.log('Explorer: https://testnet.tonscan.org/address/' + counter.address.toString());
    console.log('total =', (await counter.getTotal()).toString());
}
