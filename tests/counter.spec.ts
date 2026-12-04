import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox';
import { toNano } from '@ton/core';
import { Counter } from '../build/counter/counter_Counter';
import '@ton/test-utils';

describe('Counter', () => {
    let blockchain: Blockchain;
    let deployer: SandboxContract<TreasuryContract>;
    let counter: SandboxContract<Counter>;

    beforeEach(async () => {
        blockchain = await Blockchain.create();
        deployer = await blockchain.treasury('deployer');
        counter = blockchain.openContract(await Counter.fromInit(BigInt(10101)));
        const deployResult = await counter.send(deployer.getSender(), { value: toNano('0.05') }, { $$type: 'Increment' } as never);
        expect(deployResult.transactions).toHaveTransaction({
            from: deployer.address,
            to: counter.address,
            deploy: true,
            success: true,
        });
    });

    it('should deploy and increment', async () => {
        expect(await counter.getTotal()).toEqual(1n); // deployed via Increment
        await counter.send(deployer.getSender(), { value: toNano('0.05') }, { $$type: 'Increment' } as never);
        expect(await counter.getTotal()).toEqual(2n);
    });

    it('should track multiple increments', async () => {
        for (let i = 0; i < 3; i++) {
            await counter.send(deployer.getSender(), { value: toNano('0.05') }, { $$type: 'Increment' } as never);
        }
        expect(await counter.getTotal()).toEqual(4n); // 1 from deploy + 3
        expect(await counter.getId()).toEqual(BigInt(10101));
    });
});
