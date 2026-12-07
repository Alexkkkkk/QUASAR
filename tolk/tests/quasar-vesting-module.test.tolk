import "@acton/fmt"
import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarVestingModule"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarVestingModule.gen"

struct VestingFixture {
    module: QuasarVestingModule
    owner: Treasury
    master: Treasury
    sponsor: Treasury
    beneficiary: Treasury
    wallet: address
}

fun setupVesting(name: string): VestingFixture {
    testing.setNow(100);
    val owner = testing.treasury(format("{}-owner", name));
    val master = testing.treasury(format("{}-master", name));
    val sponsor = testing.treasury(format("{}-sponsor", name));
    val beneficiary = testing.treasury(format("{}-beneficiary", name));
    val module = QuasarVestingModule.fromStorage(
        newQuasarVestingStorage(owner.address, quasarWalletCompiledCode()),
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
    val configured = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: module.address,
            body: ConfigureVesting { qsrMaster: master.address },
        }),
    );
    expect(configured).toHaveSuccessfulTx<ConfigureVesting>({ to: module.address });
    return {
        module,
        owner,
        master,
        sponsor,
        beneficiary,
        wallet: quasarWalletAddress(module.address, master.address, quasarWalletCompiledCode()),
    };
}

fun vestingNotification(
    f: VestingFixture,
    sender: address,
    queryId: uint64,
    amount: coins,
): OutMessage {
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.1"),
        dest: f.module.address,
        body: TokenNotification {
            queryId,
            amount,
            from: sender,
            forwardPayload: createEmptySlice(),
        },
    });
}

fun fundAndSchedule(f: VestingFixture, depositId: uint64 = 1): void {
    val deposit = net.send(
        f.wallet,
        vestingNotification(
            f,
            f.sponsor.address,
            depositId,
            1000,
        ),
    );
    expect(deposit).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    val created = net.send(
        f.sponsor.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: CreateVestingSchedule {
                beneficiary: f.beneficiary.address,
                amount: 1000,
                startAt: 100,
                cliffAt: 150,
                endAt: 200,
            },
        }),
    );
    expect(created).toHaveSuccessfulTx<CreateVestingSchedule>({ to: f.module.address });
}

get fun `test vesting: configuration is one-shot and forged deposit notifications are rejected`() {
    testing.setNow(100);
    val owner = testing.treasury("vesting-once-owner");
    val master = testing.treasury("vesting-once-master");
    val outsider = testing.treasury("vesting-once-outsider");
    val module = QuasarVestingModule.fromStorage(
        newQuasarVestingStorage(owner.address, quasarWalletCompiledCode()),
    );
    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("3"),
                dest: { workchain: module.address.getWorkchain(), stateInit: module.stateInit! },
                body: beginCell().endCell(),
            }),
        ),
    ).toHaveSuccessfulDeploy({ to: module.address });
    expect(
        net.send(
            outsider.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: module.address,
                body: TokenNotification {
                    queryId: 1,
                    amount: 500,
                    from: outsider.address,
                    forwardPayload: createEmptySlice(),
                },
            }),
        ),
    ).toHaveFailedTx<TokenNotification>({ to: module.address, exitCode: 1503 });

    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: module.address,
                body: ConfigureVesting { qsrMaster: master.address },
            }),
        ),
    ).toHaveSuccessfulTx<ConfigureVesting>({ to: module.address });
    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: module.address,
                body: ConfigureVesting { qsrMaster: master.address },
            }),
        ),
    ).toHaveFailedTx<ConfigureVesting>({ to: module.address, exitCode: 1501 });

    // A forged sender cannot impersonate the module's derived QSR wallet.
    expect(
        net.send(
            outsider.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: module.address,
                body: TokenNotification {
                    queryId: 2,
                    amount: 500,
                    from: outsider.address,
                    forwardPayload: createEmptySlice(),
                },
            }),
        ),
    ).toHaveFailedTx<TokenNotification>({ to: module.address, exitCode: 1504 });
}

get fun `test vesting: authenticated deposits accumulate across repeated query IDs`() {
    val f = setupVesting("vesting-funds");
    expect(
        net.send(f.wallet, vestingNotification(f, f.sponsor.address, 11, 1000)),
    ).toHaveSuccessfulTx<TokenNotification>({ from: f.wallet, to: f.module.address });
    expect(
        net.send(f.wallet, vestingNotification(f, f.sponsor.address, 11, 1000)),
    ).toHaveSuccessfulTx<TokenNotification>({ from: f.wallet, to: f.module.address });

    val unfunded = net.send(
        f.beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: CreateVestingSchedule {
                beneficiary: f.beneficiary.address,
                amount: 1,
                startAt: 100,
                cliffAt: 100,
                endAt: 200,
            },
        }),
    );
    expect(unfunded).toHaveFailedTx<CreateVestingSchedule>({ to: f
            .module
            .address, exitCode: 1509 });

    expect(
        net.send(
            f.sponsor.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: f.module.address,
                body: CreateVestingSchedule {
                    beneficiary: f.beneficiary.address,
                    amount: 2000,
                    startAt: 100,
                    cliffAt: 150,
                    endAt: 200,
                },
            }),
        ),
    ).toHaveSuccessfulTx<CreateVestingSchedule>({ to: f.module.address });
    expect(f.module.getVestingSchedule(1)!.amount).toEqual(2000);
    expect(f.module.getVestingSchedule(1)!.claimed).toEqual(0);
}

get fun `test vesting: explicit schedule accrues linearly and claim awaits authenticated escrow`() {
    val f = setupVesting("vesting-linear");
    fundAndSchedule(f);

    // Linear accrual begins at start; the explicitly selected cliff gates claims.
    testing.setNow(140);
    expect(
        net.send(
            f.beneficiary.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: f.module.address,
                body: ClaimVested { scheduleId: 1 },
            }),
        ),
    ).toHaveFailedTx<ClaimVested>({ to: f.module.address, exitCode: 1511 });

    testing.setNow(150);
    val cursor = testing.createTraceIterationCursor(
        f.beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: ClaimVested { scheduleId: 1 },
        }),
    );
    val started = cursor.executeN(1);
    expect(started).toHaveSuccessfulTx<ClaimVested>({ to: f.module.address });
    cursor.close();
    expect(f.module.getVestingSchedule(1)!.claimed).toEqual(0);
    expect(f.module.getVestingPayout(1)!.amount).toEqual(500);

    // Only the derived wallet can acknowledge escrow custody; dispatch alone did not claim.
    expect(
        net.send(
            f.owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PayoutEscrowed {
                    queryId: 1,
                    amount: 500,
                    beneficiary: f.beneficiary.address,
                },
            }),
        ),
    ).toHaveFailedTx<PayoutEscrowed>({ to: f.module.address, exitCode: 1512 });
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PayoutEscrowed {
                    queryId: 1,
                    amount: 500,
                    beneficiary: f.beneficiary.address,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PayoutEscrowed>({ to: f.module.address });
    expect(f.module.getVestingSchedule(1)!.claimed).toEqual(500);
    expect(f.module.getVestingPayout(1)!.status).toEqual(1);

    // A later config attempt cannot change this one-shot schedule's terms or erase accrued entitlement.
    expect(
        net.send(
            f.owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: f.module.address,
                body: ConfigureVesting { qsrMaster: f.master.address },
            }),
        ),
    ).toHaveFailedTx<ConfigureVesting>({ to: f.module.address, exitCode: 1501 });
    testing.setNow(200);
    val second = testing.createTraceIterationCursor(
        f.beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: ClaimVested { scheduleId: 1 },
        }),
    );
    expect(second.executeN(1)).toHaveSuccessfulTx<ClaimVested>({ to: f.module.address });
    second.close();
    expect(f.module.getVestingPayout(2)!.amount).toEqual(500);
}

get fun `test vesting: reconciliation recovers lost escrow acknowledgement without resending`() {
    val f = setupVesting("vesting-reconcile");
    fundAndSchedule(f, 21);
    testing.setNow(150);
    val cursor = testing.createTraceIterationCursor(
        f.beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: ClaimVested { scheduleId: 1 },
        }),
    );
    expect(cursor.executeN(1)).toHaveSuccessfulTx<ClaimVested>({ to: f.module.address });
    cursor.close();
    expect(
        net.send(
            f.beneficiary.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: f.module.address,
                body: ReconcileVestingPayout { queryId: 1 },
            }),
        ),
    ).toHaveSuccessfulTx<ReconcileVestingPayout>({ to: f.module.address });

    // Query state 1 from the authenticated derived wallet recovers the missed ack.
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PoolPayoutState {
                    queryId: 1,
                    amount: 500,
                    beneficiary: f.beneficiary.address,
                    state: 1,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PoolPayoutState>({ to: f.module.address });
    expect(f.module.getVestingSchedule(1)!.claimed).toEqual(500);
    expect(f.module.getVestingPayout(1)!.status).toEqual(1);

    // State 0/2 is not proof of failure or success and cannot authorize a duplicate payout.
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PoolPayoutState {
                    queryId: 2,
                    amount: 0,
                    beneficiary: null,
                    state: 0,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PoolPayoutState>({ to: f.module.address });
    expect(f.module.getVestingSchedule(1)!.claimed).toEqual(500);
}

get fun `test vesting: bounced PoolPayout preserves entitlement for a fresh retry`() {
    val f = setupVesting("vesting-bounce-retry");
    fundAndSchedule(f, 31);
    testing.setNow(150);
    val cursor = testing.createTraceIterationCursor(
        f.beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: ClaimVested { scheduleId: 1 },
        }),
    );
    expect(cursor.executeN(1)).toHaveSuccessfulTx<ClaimVested>({ to: f.module.address });
    cursor.close();

    var original = PoolPayout {
        queryId: 1,
        amount: 500,
        destination: f.beneficiary.address,
        responseDestination: f.module.address,
    }
    .toCell()
    .beginParse();
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(original.loadBits(224))
        .endCell();
    val bounced = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.01"),
        dest: f.module.address,
        body: bouncedBody,
    }).bounced();
    expect(net.send(f.wallet, bounced)).toHaveSuccessfulTx({ to: f.module.address, bounced: true });
    expect(f.module.getVestingSchedule(1)!.claimed).toEqual(0);
    expect(f.module.getVestingSchedule(1)!.activePayout).toEqual(0);
    expect(f.module.getVestingPayout(1)).toEqual(null);

    val retry = testing.createTraceIterationCursor(
        f.beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: ClaimVested { scheduleId: 1 },
        }),
    );
    expect(retry.executeN(1)).toHaveSuccessfulTx<ClaimVested>({ to: f.module.address });
    retry.close();
    expect(f.module.getVestingPayout(2)!.amount).toEqual(500);
}
