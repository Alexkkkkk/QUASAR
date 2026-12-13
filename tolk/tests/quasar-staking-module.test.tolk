import "@acton/fmt"
import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarStakingModule"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarStakingModule.gen"

struct StakingFixture {
    module: QuasarStakingModule
    owner: Treasury
    qsrMaster: Treasury
    alice: Treasury
    wallet: address
}

fun setupStaking(name: string): StakingFixture {
    testing.setNow(100);
    val owner = testing.treasury(format("{}-owner", name));
    val master = testing.treasury(format("{}-master", name));
    val alice = testing.treasury(format("{}-alice", name));
    val storage = newQuasarStakingStorage(owner.address, quasarWalletCompiledCode());
    val module = QuasarStakingModule.fromStorage(storage);
    val deployed = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("3"),
            dest: { workchain: module.address.getWorkchain(), stateInit: module.stateInit! },
            body: beginCell().endCell(),
        }),
    );
    expect(deployed).toHaveSuccessfulDeploy({ to: module.address });
    val configured = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: module.address,
            body: ConfigureStaking {
                qsrMaster: master.address,
                lockSeconds: 10,
                rewardRate: 1000000000,
            },
        }),
    );
    expect(configured).toHaveSuccessfulTx<ConfigureStaking>({ to: module.address });
    return {
        module,
        owner,
        qsrMaster: master,
        alice,
        wallet: quasarWalletAddress(module.address, master.address, quasarWalletCompiledCode()),
    };
}

fun stakingNotification(
    f: StakingFixture,
    sender: address,
    id: uint64,
    amount: coins,
    payload: slice,
): OutMessage {
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.1"),
        dest: f.module.address,
        body: TokenNotification {
            queryId: id,
            amount,
            from: sender,
            forwardPayload: payload,
        },
    });
}

fun bouncedStakingPayout(
    f: StakingFixture,
    id: uint64,
    amount: coins,
    beneficiary: address,
): OutMessage {
    var original = PoolPayout {
        queryId: id,
        amount,
        destination: beneficiary,
        responseDestination: f.module.address,
    }
    .toCell()
    .beginParse();
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(original.loadBits(224))
        .endCell();
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.01"),
        dest: f.module.address,
        body: bouncedBody,
    }).bounced();
}

get fun `test staking: unconfigured module rejects deposits`() {
    testing.setNow(100);
    val owner = testing.treasury("staking-unconfigured-owner");
    val alice = testing.treasury("staking-unconfigured-alice");
    val module = QuasarStakingModule.fromStorage(
        newQuasarStakingStorage(owner.address, quasarWalletCompiledCode()),
    );
    val deployed = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("3"),
            dest: { workchain: module.address.getWorkchain(), stateInit: module.stateInit! },
            body: beginCell().endCell(),
        }),
    );
    expect(deployed).toHaveSuccessfulDeploy({ to: module.address });
    val rejected = net.send(
        alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: module.address,
            body: TokenNotification {
                queryId: 1,
                amount: 10,
                from: alice.address,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(rejected).toHaveFailedTx<TokenNotification>({ to: module.address, exitCode: 1404 });
}

get fun `test staking: owner configuration persists the selected terms`() {
    val f = setupStaking("staking-config-once");
    expect(f.module.getStakingConfig().0).toEqual(f.qsrMaster.address);
    expect(f.module.getStakingConfig().1).toEqual(true);
    expect(f.module.getStakingConfig().2).toEqual(10);
    expect(f.module.getStakingConfig().3).toEqual(1000000000);
}

get fun `test staking: forged TokenNotification is rejected from non-derived wallet`() {
    val f = setupStaking("staking-forgery");
    val forged = net.send(
        f.alice.address,
        stakingNotification(
            f,
            f.alice.address,
            2,
            100,
            createEmptySlice(),
        ),
    );
    expect(forged).toHaveFailedTx<TokenNotification>({ to: f.module.address, exitCode: 1405 });
    expect(f.module.getStake(f.alice.address)).toEqual(null);
}

get fun `test staking: verified QSR notification credits principal and keeps top-up refundable`() {
    val f = setupStaking("staking-valid-deposit");
    val credited = net.send(
        f.wallet,
        stakingNotification(
            f,
            f.alice.address,
            3,
            500,
            createEmptySlice(),
        ),
    );
    expect(credited).toHaveSuccessfulTx<TokenNotification>({ from: f.wallet, to: f
            .module
            .address });
    expect(f.module.getStake(f.alice.address)).toEqual(StakePosition {
        principal: 500,
        startedAt: 100,
        unlockAt: 110,
    });
    val duplicate = net.send(
        f.wallet,
        stakingNotification(
            f,
            f.alice.address,
            3,
            500,
            createEmptySlice(),
        ),
    );
    expect(duplicate).toHaveSuccessfulTx<TokenNotification>({ from: f.wallet, to: f
            .module
            .address });
    expect(f.module.getStake(f.alice.address)!.principal).toEqual(500);
    expect(f.module.getUnallocatedStake(f.alice.address)).toEqual(500);
}

get fun `test staking: unallocated top-up can be returned through wallet escrow`() {
    val f = setupStaking("staking-unallocated-refund");
    expect(
        net.send(
            f.wallet,
            stakingNotification(
                f,
                f.alice.address,
                10,
                500,
                createEmptySlice(),
            ),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    expect(
        net.send(
            f.wallet,
            stakingNotification(
                f,
                f.alice.address,
                10,
                250,
                createEmptySlice(),
            ),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    expect(f.module.getUnallocatedStake(f.alice.address)).toEqual(250);

    val cursor = testing.createTraceIterationCursor(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawUnallocatedStake {},
        }),
    );
    expect(cursor.executeN(1)).toHaveSuccessfulTx<WithdrawUnallocatedStake>({ to: f
            .module
            .address });
    cursor.close();
    expect(f.module.getUnallocatedStake(f.alice.address)).toEqual(0);
    expect(f.module.getWithdrawal(1)!.amount).toEqual(250);
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PayoutEscrowed {
                    queryId: 1,
                    amount: 250,
                    beneficiary: f.alice.address,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PayoutEscrowed>({ to: f.module.address });
    expect(f.module.getWithdrawal(1)!.status).toEqual(1);
}

get fun `test staking: withdraw lock and owner authorization are enforced`() {
    val f = setupStaking("staking-lock");
    expect(
        net.send(
            f.wallet,
            stakingNotification(
                f,
                f.alice.address,
                4,
                500,
                createEmptySlice(),
            ),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    val early = net.send(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawStake {},
        }),
    );
    expect(early).toHaveFailedTx<WithdrawStake>({ to: f.module.address, exitCode: 1413 });
    testing.setNow(110);
    val unauthorized = net.send(
        f.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawStake {},
        }),
    );
    expect(unauthorized).toHaveFailedTx<WithdrawStake>({ to: f.module.address, exitCode: 1412 });
}

get fun `test staking: withdrawal waits for authenticated wallet escrow acknowledgement`() {
    val f = setupStaking("staking-escrow");
    expect(
        net.send(
            f.wallet,
            stakingNotification(
                f,
                f.alice.address,
                5,
                500,
                createEmptySlice(),
            ),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    val fundPayload = beginCell().storeUint(STAKING_FUND_MARKER, 32).endCell().beginParse();
    val funded = net.send(f.wallet, stakingNotification(f, f.owner.address, 6, 10, fundPayload));
    expect(funded).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    testing.setNow(110);
    val cursor = testing.createTraceIterationCursor(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawStake {},
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<WithdrawStake>({ to: f.module.address });
    cursor.close();
    expect(f.module.getWithdrawal(1)!.status).toEqual(0);

    val ack = net.send(
        f.wallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: f.module.address,
            body: PayoutEscrowed {
                queryId: 1,
                amount: 510,
                beneficiary: f.alice.address,
            },
        }),
    );
    expect(ack).toHaveSuccessfulTx<PayoutEscrowed>({ to: f.module.address });
    expect(f.module.getWithdrawal(1)!.status).toEqual(1);
    val replay = net.send(
        f.wallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: f.module.address,
            body: PayoutEscrowed {
                queryId: 1,
                amount: 510,
                beneficiary: f.alice.address,
            },
        }),
    );
    expect(replay).toHaveSuccessfulTx<PayoutEscrowed>({ to: f.module.address });
    expect(f.module.getWithdrawal(1)!.status).toEqual(1);
}

get fun `test staking: wallet query state 1 recovers a lost escrow acknowledgement`() {
    val f = setupStaking("staking-reconcile");
    expect(
        net.send(
            f.wallet,
            stakingNotification(
                f,
                f.alice.address,
                7,
                500,
                createEmptySlice(),
            ),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    testing.setNow(110);
    val cursor = testing.createTraceIterationCursor(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawStake {},
        }),
    );
    expect(cursor.executeN(1)).toHaveSuccessfulTx<WithdrawStake>({ to: f.module.address });
    cursor.close();
    val state = net.send(
        f.wallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: f.module.address,
            body: PoolPayoutState {
                queryId: 1,
                amount: 500,
                beneficiary: f.alice.address,
                state: 1,
            },
        }),
    );
    expect(state).toHaveSuccessfulTx<PoolPayoutState>({ to: f.module.address });
    expect(f.module.getWithdrawal(1)!.status).toEqual(1);
}

get fun `test staking: bounced payout restores the original position for retry`() {
    val f = setupStaking("staking-bounce-restore");
    expect(
        net.send(
            f.wallet,
            stakingNotification(f, f.alice.address, 41, 500, createEmptySlice()),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    testing.setNow(110);
    val cursor = testing.createTraceIterationCursor(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawStake {},
        }),
    );
    expect(cursor.executeN(1)).toHaveSuccessfulTx<WithdrawStake>({ to: f.module.address });
    cursor.close();

    expect(
        net.send(f.wallet, bouncedStakingPayout(f, 1, 500, f.alice.address)),
    ).toHaveSuccessfulTx({ to: f.module.address, bounced: true });
    expect(f.module.getWithdrawal(1)).toEqual(null);
    expect(f.module.getStake(f.alice.address)!.principal).toEqual(500);
    expect(f.module.getStake(f.alice.address)!.unlockAt).toEqual(110);

    val retry = testing.createTraceIterationCursor(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawStake {},
        }),
    );
    expect(retry.executeN(1)).toHaveSuccessfulTx<WithdrawStake>({ to: f.module.address });
    retry.close();
    expect(f.module.getWithdrawal(2)!.amount).toEqual(500);
}

get fun `test staking: bounced old payout becomes refundable beside a new position`() {
    val f = setupStaking("staking-bounce-concurrent-topup");
    expect(
        net.send(
            f.wallet,
            stakingNotification(f, f.alice.address, 51, 500, createEmptySlice()),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    testing.setNow(110);
    val withdraw = testing.createTraceIterationCursor(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawStake {},
        }),
    );
    expect(withdraw.executeN(1)).toHaveSuccessfulTx<WithdrawStake>({ to: f.module.address });
    withdraw.close();

    expect(
        net.send(
            f.wallet,
            stakingNotification(f, f.alice.address, 52, 250, createEmptySlice()),
        ),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    expect(
        net.send(f.wallet, bouncedStakingPayout(f, 1, 500, f.alice.address)),
    ).toHaveSuccessfulTx({ to: f.module.address, bounced: true });
    expect(f.module.getStake(f.alice.address)!.principal).toEqual(250);
    expect(f.module.getUnallocatedStake(f.alice.address)).toEqual(500);

    val refund = testing.createTraceIterationCursor(
        f.alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: WithdrawUnallocatedStake {},
        }),
    );
    expect(refund.executeN(1)).toHaveSuccessfulTx<WithdrawUnallocatedStake>({ to: f
            .module
            .address });
    refund.close();
    expect(f.module.getUnallocatedStake(f.alice.address)).toEqual(0);
    expect(f.module.getWithdrawal(2)!.amount).toEqual(500);
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PayoutEscrowed {
                    queryId: 2,
                    amount: 500,
                    beneficiary: f.alice.address,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PayoutEscrowed>({ to: f.module.address });
    expect(f.module.getWithdrawal(2)!.status).toEqual(1);
    expect(f.module.getStake(f.alice.address)!.principal).toEqual(250);
}
