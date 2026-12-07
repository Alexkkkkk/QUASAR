import "@acton/fmt"
import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarReferralModule"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarReferralModule.gen"

struct ReferralFixture {
    module: QuasarReferralModule
    owner: Treasury
    master: Treasury
    qualifier: Treasury
    alice: Treasury
    bob: Treasury
    wallet: address
}

fun setupReferral(name: string): ReferralFixture {
    testing.setNow(100);
    val owner = testing.treasury(format("{}-owner", name));
    val master = testing.treasury(format("{}-master", name));
    val qualifier = testing.treasury(format("{}-qualifier", name));
    val alice = testing.treasury(format("{}-alice", name));
    val bob = testing.treasury(format("{}-bob", name));
    val module = QuasarReferralModule.fromStorage(
        newQuasarReferralStorage(owner.address, quasarWalletCompiledCode()),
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
            body: ConfigureReferrals {
                qsrMaster: master.address,
                trustedQualifier: qualifier.address,
                rewardAmount: 100,
            },
        }),
    );
    expect(configured).toHaveSuccessfulTx<ConfigureReferrals>({ to: module.address });
    return {
        module,
        owner,
        master,
        qualifier,
        alice,
        bob,
        wallet: quasarWalletAddress(module.address, master.address, quasarWalletCompiledCode()),
    };
}

fun referralDeposit(f: ReferralFixture, sender: address, id: uint64, amount: coins): OutMessage {
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.1"),
        dest: f.module.address,
        body: TokenNotification {
            queryId: id,
            amount,
            from: sender,
            forwardPayload: createEmptySlice(),
        },
    });
}

fun qualify(f: ReferralFixture, referred: address, referrer: address): OutMessage {
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.1"),
        dest: f.module.address,
        body: QualifyReferral { referred, referrer },
    });
}

fun qualifyWithoutFollowingPayout(f: ReferralFixture, referred: address, referrer: address) {
    val cursor = testing.createTraceIterationCursor(
        f.qualifier.address,
        qualify(f, referred, referrer),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<QualifyReferral>({ to: f.module.address });
    cursor.close();
}

get fun `test referrals: feature remains unconfigured until explicit owner configuration`() {
    testing.setNow(100);
    val owner = testing.treasury("referral-unconfigured-owner");
    val master = testing.treasury("referral-unconfigured-master");
    val qualifier = testing.treasury("referral-unconfigured-qualifier");
    val alice = testing.treasury("referral-unconfigured-alice");
    val module = QuasarReferralModule.fromStorage(
        newQuasarReferralStorage(owner.address, quasarWalletCompiledCode()),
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
    val fixture = ReferralFixture {
        module,
        owner,
        master,
        qualifier,
        alice,
        bob: alice,
        wallet: quasarWalletAddress(module.address, master.address, quasarWalletCompiledCode()),
    };
    expect(
        net.send(qualifier.address, qualify(fixture, alice.address, master.address)),
    ).toHaveFailedTx<QualifyReferral>({ to: module.address, exitCode: 1603 });
}

get fun `test referrals: forged and duplicate token notifications cannot fund cap`() {
    val f = setupReferral("referral-deposit-auth");
    expect(
        net.send(f.alice.address, referralDeposit(f, f.alice.address, 1, 500)),
    ).toHaveFailedTx<TokenNotification>({ to: f.module.address, exitCode: 1604 });
    expect(
        net.send(f.wallet, referralDeposit(f, f.alice.address, 2, 500)),
    ).toHaveSuccessfulTx<TokenNotification>({ from: f.wallet, to: f.module.address });
    expect(f.module.getReferralConfig().5).toEqual(500);
    expect(
        net.send(f.wallet, referralDeposit(f, f.alice.address, 2, 500)),
    ).toHaveSuccessfulTx<TokenNotification>({ from: f.wallet, to: f.module.address });
    expect(f.module.getReferralConfig().5).toEqual(1000);
}

get fun `test referrals: trusted typed qualification rejects self, outsider, and reassignment`() {
    val f = setupReferral("referral-qualifier-auth");
    expect(
        net.send(f.wallet, referralDeposit(f, f.owner.address, 3, 500)),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    expect(
        net.send(f.alice.address, qualify(f, f.bob.address, f.alice.address)),
    ).toHaveFailedTx<QualifyReferral>({ to: f.module.address, exitCode: 1610 });
    expect(
        net.send(f.qualifier.address, qualify(f, f.alice.address, f.alice.address)),
    ).toHaveFailedTx<QualifyReferral>({ to: f.module.address, exitCode: 1611 });
    qualifyWithoutFollowingPayout(f, f.alice.address, f.bob.address);
    expect(f.module.getReferrer(f.alice.address)).toEqual(f.bob.address);
    expect(
        net.send(f.qualifier.address, qualify(f, f.alice.address, f.owner.address)),
    ).toHaveFailedTx<QualifyReferral>({ to: f.module.address, exitCode: 1612 });
    expect(f.module.getReferrer(f.alice.address)).toEqual(f.bob.address);
}

get fun `test referrals: escrow acknowledgement settles exactly one funded payout`() {
    val f = setupReferral("referral-escrow-ack");
    expect(
        net.send(f.wallet, referralDeposit(f, f.owner.address, 11, 500)),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    qualifyWithoutFollowingPayout(f, f.alice.address, f.bob.address);
    expect(f.module.getReferralPayout(1)!.status).toEqual(0);
    expect(f.module.getReferralConfig().5).toEqual(400);
    expect(f.module.getReferralConfig().6).toEqual(100);

    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PayoutEscrowed {
                    queryId: 1,
                    amount: 100,
                    beneficiary: f.bob.address,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PayoutEscrowed>({ to: f.module.address });
    expect(f.module.getReferralPayout(1)!.status).toEqual(1);
    expect(f.module.getReferralPaidTotal()).toEqual(100);
    // Duplicate acknowledgement cannot spend the cap again.
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PayoutEscrowed {
                    queryId: 1,
                    amount: 100,
                    beneficiary: f.bob.address,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PayoutEscrowed>({ to: f.module.address });
    expect(f.module.getReferralPaidTotal()).toEqual(100);
}

get fun `test referrals: a bounced payout restores cap and permits a fresh retry`() {
    val f = setupReferral("referral-bounce-retry");
    expect(
        net.send(f.wallet, referralDeposit(f, f.owner.address, 21, 300)),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    qualifyWithoutFollowingPayout(f, f.alice.address, f.bob.address);
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            PoolPayout {
                queryId: 1,
                amount: 100,
                destination: f.bob.address,
                responseDestination: f.module.address,
            }
            .toCell()
            .beginParse()
            .loadBits(224),
        )
        .endCell();
    val bounced = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.01"),
        dest: f.module.address,
        body: bouncedBody,
    }).bounced();
    expect(net.send(f.wallet, bounced)).toHaveSuccessfulTx({ to: f.module.address, bounced: true });
    expect(f.module.getReferralPayout(1)!.status).toEqual(2);
    expect(f.module.getReferralConfig().5).toEqual(300);
    val retry = testing.createTraceIterationCursor(
        f.bob.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: f.module.address,
            body: RetryReferralPayout { referred: f.alice.address },
        }),
    );
    expect(retry.executeN(1)).toHaveSuccessfulTx<RetryReferralPayout>({ to: f.module.address });
    retry.close();
    expect(f.module.getReferralPayout(2)!.status).toEqual(0);
    expect(f.module.getReferralConfig().5).toEqual(200);
    expect(f.module.getReferralPaidTotal()).toEqual(0);
}

get fun `test referrals: query state 1 recovers lost escrow acknowledgement and state 0 fails closed`() {
    val f = setupReferral("referral-reconcile");
    expect(
        net.send(f.wallet, referralDeposit(f, f.owner.address, 31, 300)),
    ).toHaveSuccessfulTx<TokenNotification>({ to: f.module.address });
    qualifyWithoutFollowingPayout(f, f.alice.address, f.bob.address);
    expect(
        net.send(
            f.bob.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.1"),
                dest: f.module.address,
                body: ReconcileReferralPayout { queryId: 1 },
            }),
        ),
    ).toHaveSuccessfulTx<ReconcileReferralPayout>({ to: f.module.address });
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PoolPayoutState {
                    queryId: 1,
                    amount: 100,
                    beneficiary: f.bob.address,
                    state: 1,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PoolPayoutState>({ to: f.module.address });
    expect(f.module.getReferralPayout(1)!.status).toEqual(1);
    expect(f.module.getReferralPaidTotal()).toEqual(100);
    expect(
        net.send(
            f.wallet,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.02"),
                dest: f.module.address,
                body: PoolPayoutState {
                    queryId: 1,
                    amount: 0,
                    beneficiary: null,
                    state: 0,
                },
            }),
        ),
    ).toHaveSuccessfulTx<PoolPayoutState>({ to: f.module.address });
    expect(f.module.getReferralPaidTotal()).toEqual(100);
    expect(f.module.getReferralConfig().5).toEqual(200);
}
