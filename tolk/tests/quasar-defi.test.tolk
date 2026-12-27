import "@acton/build"
import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@acton/testing/fuzz"
import "@contracts/QuasarCommon"
import "@contracts/QuasarDeFi"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarDeFi.gen"

struct DeFiFixture {
    defi: QuasarDeFi
    owner: Treasury
    qsrMaster: Treasury
}

fun setupDeFi(): DeFiFixture {
    testing.setNow(100);
    val owner = testing.treasury("quasar-defi-owner");
    val qsrMaster = testing.treasury("quasar-defi-qsr-master");
    val defi = QuasarDeFi.fromStorage(newQuasarDeFiStorage(owner.address, qsrMaster.address));
    val deployed = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: defi.address.getWorkchain(), stateInit: defi.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployed).toHaveSuccessfulDeploy<Deploy>({
        from: owner.address,
        to: defi.address,
    });
    return {
        defi,
        owner,
        qsrMaster,
    };
}

@test.fuzz(
    {
        runs: 64,
        max_test_rejects: 256,
        seed: 20261024,
    },
)
get fun `test DeFi estimateLpOut is nonnegative and symmetric before liquidity`(
    rawTonAmount: int,
    rawQsrAmount: int,
) {
    val tonAmount = fuzz.bound(rawTonAmount, 0, 1_000_000_000);
    val qsrAmount = fuzz.bound(rawQsrAmount, 0, 1_000_000_000);
    val fixture = setupDeFi();
    val forward = fixture.defi.estimateLpOut(tonAmount, qsrAmount);
    val reverse = fixture.defi.estimateLpOut(qsrAmount, tonAmount);
    expect(forward >= 0).toBeTrue();
    expect(forward).toEqual(reverse);
}

get fun `test quasar defi: empty internal message is a harmless top-up`() {
    val fixture = setupDeFi();
    val result = fixture
        .defi
        .sendAny(
            fixture.owner.address,
            beginCell().endCell(),
            { bounce: false, value: grams("0.2") },
        );
    expect(result).toHaveSuccessfulTx({ from: fixture.owner.address, to: fixture.defi.address });
}

fun addInitialLiquidity(fixture: DeFiFixture, provider: Treasury): void {
    val qsrAmount: coins = grams("100");
    val tonAmount: coins = grams("1");
    val poolWallet = quasarWalletDeployment(
        fixture.defi.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    val poolWalletAddress = poolWallet.calculateAddress();

    val deposit = net.send(
        fixture.qsrMaster.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: poolWallet,
            body: InternalTransfer {
                queryId: 1,
                amount: qsrAmount,
                from: provider.address,
                responseDestination: null,
                forwardTonAmount: grams("0.01"),
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(deposit).toHaveSuccessfulTx<InternalTransfer>({
        from: fixture.qsrMaster.address,
        to: poolWalletAddress,
    });
    expect(deposit).toHaveSuccessfulTx<TokenNotification>({
        from: poolWalletAddress,
        to: fixture.defi.address,
    });
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(qsrAmount);

    val expectedLp = fixture.defi.estimateLpOut(tonAmount, qsrAmount);
    val added = fixture
        .defi
        .sendAddLiquidity(
            provider.address,
            tonAmount,
            qsrAmount,
            expectedLp as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonAmount },
        );
    expect(added).toHaveSuccessfulTx<AddLiquidity>({
        from: provider.address,
        to: fixture.defi.address,
    });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(tonAmount);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(qsrAmount);
    expect(fixture.defi.poolInfo().totalSupply).toEqual(
        expectedLp + fixture.defi.minimumLiquidity(),
    );
    expect(fixture.defi.lpBalance(provider.address)).toEqual(expectedLp);
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(0);
}

fun defiPoolWalletAddress(fixture: DeFiFixture): address {
    val poolWallet = quasarWalletDeployment(
        fixture.defi.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    return poolWallet.calculateAddress();
}

fun claimPoolPayout(
    fixture: DeFiFixture,
    beneficiary: Treasury,
    queryId: uint64,
    destination: address,
): SendResultList {
    return net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: defiPoolWalletAddress(fixture),
            body: ClaimPoolPayout { queryId, destination },
        }),
    );
}

// This constructs a bounced dispatch vector for handler tests; sender provenance
// is supplied separately by net.send and is not validated by the emulator.
fun bouncedDeFiCallback(
    defi: QuasarDeFi,
    originalBody: cell,
    value: coins,
): OutMessage {
    var original = originalBody.beginParse();
    var bouncedBody = beginCell().storeUint(0xffffffff, 32);
    if (original.remainingBitsCount() > 224) {
        bouncedBody.storeSlice(original.loadBits(224));
    } else {
        bouncedBody.storeSlice(original);
    }
    return createMessage({
        bounce: BounceMode.NoBounce,
        value,
        dest: defi.address,
        body: bouncedBody.endCell(),
    }).bounced();
}

fun depositQsrToDeFi(
    fixture: DeFiFixture,
    beneficiary: Treasury,
    amount: coins,
    queryId: uint64,
): void {
    val poolWallet = quasarWalletDeployment(
        fixture.defi.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    val walletAddress = poolWallet.calculateAddress();
    val deposit = net.send(
        fixture.qsrMaster.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: poolWallet,
            body: InternalTransfer {
                queryId,
                amount,
                from: beneficiary.address,
                responseDestination: null,
                forwardTonAmount: grams("0.01"),
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(deposit).toHaveSuccessfulTx<InternalTransfer>({ to: walletAddress });
    expect(deposit).toHaveSuccessfulTx<TokenNotification>({
        from: walletAddress,
        to: fixture.defi.address,
    });
    expect(fixture.defi.pendingQsrDeposit(beneficiary.address)).toEqual(amount);
}

get fun `test quasar defi: initialization retains owner, QSR master, and pool defaults`() {
    val fixture = setupDeFi();
    val pool = fixture.defi.poolInfo();
    expect(fixture.defi.owner()).toEqual(fixture.owner.address);
    expect(fixture.defi.qsrMaster()).toEqual(fixture.qsrMaster.address);
    expect(pool.totalSupply).toEqual(0);
    expect(pool.tonReserve).toEqual(0);
    expect(pool.qsrReserve).toEqual(0);
    expect(fixture.defi.feeConfig()).toEqual(30);
    expect(fixture.defi.minimumLiquidity()).toEqual(1000);
}

get fun `test quasar defi: unauthorized admin pause change is rejected`() {
    val fixture = setupDeFi();
    val outsider = testing.treasury("quasar-defi-admin-outsider");
    val result = fixture
        .defi
        .sendSetPaused(
            outsider.address,
            true,
            { bounce: false, value: grams("0.1") },
        );
    expect(result).toHaveFailedTx<SetPaused>({
        from: outsider.address,
        to: fixture.defi.address,
        exitCode: 1202,
    });
}

get fun `test quasar defi: forged token notification cannot create a pending deposit`() {
    val fixture = setupDeFi();
    val outsider = testing.treasury("quasar-defi-notification-outsider");
    val provider = testing.treasury("quasar-defi-notification-provider");
    val forged = fixture
        .defi
        .sendTokenNotification(
            outsider.address,
            1,
            grams("1"),
            provider.address,
            createEmptySlice(),
            { bounce: false, value: grams("0.1") },
        );
    expect(forged).toHaveFailedTx<TokenNotification>({
        from: outsider.address,
        to: fixture.defi.address,
        exitCode: 1100,
    });
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(0);
}

get fun `test quasar defi: authenticated token deposit funds the first liquidity position`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-liquidity-provider");
    addInitialLiquidity(fixture, provider);
}

get fun `test quasar defi: expired and insufficient-minimum swap requests preserve reserves`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-swap-provider");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();

    val expired = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            grams("0.1"),
            0,
            testing.getNow(),
            { bounce: false, value: grams("0.1") },
        );
    expect(expired).toHaveFailedTx<SwapToQsr>({
        from: provider.address,
        to: fixture.defi.address,
        exitCode: 1003,
    });

    val minOut = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            grams("0.1"),
            grams("200"),
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(minOut).toHaveFailedTx<SwapToQsr>({
        from: provider.address,
        to: fixture.defi.address,
        exitCode: 1153,
    });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);
}

get fun `test quasar defi: rejected removal QSR payout restores LP and farm stake`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-bounce-provider");
    val farmFunding = grams("10");
    depositQsrToDeFi(fixture, fixture.owner, farmFunding, 700);
    val funded = fixture
        .defi
        .sendFundFarm(fixture.owner.address, farmFunding, { bounce: false, value: grams("0.1") });
    expect(funded).toHaveSuccessfulTx<FundFarm>({ to: fixture.defi.address });
    val enabled = fixture
        .defi
        .sendSetFarmEnabled(fixture.owner.address, true, { bounce: false, value: grams("0.1") });
    expect(enabled).toHaveSuccessfulTx<SetFarmEnabled>({ to: fixture.defi.address });
    addInitialLiquidity(fixture, provider);

    val beforePool = fixture.defi.poolInfo();
    val beforeLp = fixture.defi.lpBalance(provider.address);
    val beforeFarm = fixture.defi.userFarm(provider.address).staked;
    val removeLp = (beforeLp / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: RemoveLiquidity {
                lpAmount: removeLp,
                minTonOut: 0,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    cursor.close();
    expect(fixture.defi.lpBalance(provider.address)).toEqual(beforeLp - removeLp);
    expect(fixture.defi.userFarm(provider.address).staked).toEqual(beforeFarm - removeLp);

    val payoutFailure = net.send(
        defiPoolWalletAddress(fixture),
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: PayoutFailed {
                queryId: 1,
                amount: quote.qsrReserve as coins,
                destination: provider.address,
            },
        }),
    );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforePool.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(beforePool.qsrReserve);
    expect(fixture.defi.poolInfo().totalSupply).toEqual(beforePool.totalSupply);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(beforeLp);
    expect(fixture.defi.userFarm(provider.address).staked).toEqual(beforeFarm);
    expect(fixture.defi.farmInfo().staked).toEqual(beforeFarm);
}

get fun `test quasar defi: failed QSR swap is refundable without blocking new swaps`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-qsr-refund-provider");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val payoutFailure = net.send(
        defiPoolWalletAddress(fixture),
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: PayoutFailed {
                queryId: 1,
                amount: quote.qsrOut as coins,
                destination: provider.address,
            },
        }),
    );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);
    expect(fixture.defi.feeAccumulatedQsr()).toEqual(0);

    // No global lock: a fresh swap is accepted while the failed one still
    // waits for its TON refund.
    val secondQuote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val accepted = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            tonIn,
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonIn },
        );
    expect(accepted).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });

    val refund = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    expect(refund).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    expect(refund).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(
        before.qsrReserve - secondQuote.qsrOut,
    );
    expect(fixture.defi.tonClaimsHeld()).toEqual(0);
}

get fun `test quasar defi: bounced PoolPayout restores swap and unlocks TON refund`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-pool-payout-bounce-provider");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            PoolPayout {
                queryId: 1,
                amount: quote.qsrOut as coins,
                destination: provider.address,
                responseDestination: fixture.defi.address,
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val bounced = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.1"),
        dest: fixture.defi.address,
        body: bouncedBody,
    }).bounced();
    val bounceTrace = net.send(defiPoolWalletAddress(fixture), bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refund = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    expect(refund).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    expect(refund).toHaveSuccessfulTx<TonPayout>({ to: provider.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);
}

get fun `test quasar defi: buyback executes immediately while a QSR payout is pending`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-deferred-buyback-provider");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val poolWallet = defiPoolWalletAddress(fixture);
    val marker = beginCell().storeUint(0x5f4a3b21, 32).endCell().beginParse();
    val buyback = fixture
        .defi
        .sendTokenNotification(
            poolWallet,
            9001,
            grams("1"),
            fixture.qsrMaster.address,
            marker,
            { bounce: false, value: grams("0.1") },
        );
    expect(buyback).toHaveSuccessfulTx<TokenNotification>({ to: fixture.defi.address });
    // The notification is no longer deferred behind the pending payout.
    expect(buyback).toHaveSuccessfulTx<BuybackTon>({
        from: fixture.defi.address,
        to: fixture.qsrMaster.address,
    });
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(
        before.qsrReserve - quote.qsrOut + grams("1"),
    );

    // The pending swap is settled independently by the escrow acknowledgement.
    val settled = fixture
        .defi
        .sendPayoutEscrowed(
            poolWallet,
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(settled).toHaveSuccessfulTx<PayoutEscrowed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(
        before.qsrReserve - quote.qsrOut + grams("1"),
    );
}

get fun `test quasar defi: held buyback executes once the pool can absorb it`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-deferred-refund-provider");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val heldAmount = grams("39");
    val poolWallet = defiPoolWalletAddress(fixture);
    val marker = beginCell().storeUint(0x5f4a3b21, 32).endCell().beginParse();

    // 30 QSR against a 100 QSR reserve exceeds maxTradeBps, so the buyback is
    // recorded as a held obligation instead of reverting the notification.
    val held = fixture
        .defi
        .sendTokenNotification(
            poolWallet,
            9101,
            heldAmount,
            fixture.qsrMaster.address,
            marker,
            { bounce: false, value: grams("0.1") },
        );
    expect(held).toHaveSuccessfulTx<TokenNotification>({ to: fixture.defi.address });
    expect(held).toHaveSuccessfulTx<BuybackHeld>({
        from: fixture.defi.address,
        to: fixture.qsrMaster.address,
    });
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve + heldAmount);

    val tooEarly = fixture
        .defi
        .sendExecuteHeldBuyback(
            provider.address,
            9101,
            { bounce: false, value: grams("0.1") },
        );
    expect(tooEarly).toHaveFailedTx<ExecuteHeldBuyback>({
        to: fixture.defi.address,
        exitCode: 1267,
    });

    // Each add is capped at 30% of both reserves, so deepen the pool twice.
    val depthA = testing.treasury("quasar-defi-buyback-depth-a");
    val depthB = testing.treasury("quasar-defi-buyback-depth-b");
    depositQsrToDeFi(fixture, depthA, grams("25"), 9102);
    val firstAdd = fixture
        .defi
        .sendAddLiquidity(
            depthA.address,
            grams("0.25"),
            grams("25"),
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.25") },
        );
    expect(firstAdd).toHaveSuccessfulTx<AddLiquidity>({ to: fixture.defi.address });
    depositQsrToDeFi(fixture, depthB, grams("25"), 9103);
    val secondAdd = fixture
        .defi
        .sendAddLiquidity(
            depthB.address,
            grams("0.25"),
            grams("25"),
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.25") },
        );
    expect(secondAdd).toHaveSuccessfulTx<AddLiquidity>({ to: fixture.defi.address });
    val executable = fixture
        .defi
        .sendExecuteHeldBuyback(
            provider.address,
            9101,
            { bounce: false, value: grams("0.1") },
        );
    expect(executable).toHaveSuccessfulTx<ExecuteHeldBuyback>({ to: fixture.defi.address });
    expect(executable).toHaveSuccessfulTx<BuybackTon>({
        from: fixture.defi.address,
        to: fixture.qsrMaster.address,
    });

    val replay = fixture
        .defi
        .sendExecuteHeldBuyback(
            provider.address,
            9101,
            { bounce: false, value: grams("0.1") },
        );
    expect(replay).toHaveFailedTx<ExecuteHeldBuyback>({
        to: fixture.defi.address,
        exitCode: 1266,
    });
}

get fun `test quasar defi: failed QSR payout can be retried and settles before trading resumes`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-qsr-retry-provider");
    addInitialLiquidity(fixture, provider);
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val payoutFailure = net.send(
        defiPoolWalletAddress(fixture),
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: PayoutFailed {
                queryId: 1,
                amount: quote.qsrOut as coins,
                destination: provider.address,
            },
        }),
    );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });

    val retried = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: fixture.defi.address,
            body: RetrySwapQsr {
                swapId: 1,
                destination: provider.address,
            },
        }),
    );
    expect(retried).toHaveSuccessfulTx<RetrySwapQsr>({ to: fixture.defi.address });
    val poolWallet = defiPoolWalletAddress(fixture);
    expect(retried).toHaveSuccessfulTx<PoolPayout>({
        from: fixture.defi.address,
        to: poolWallet,
    });
    expect(retried).toHaveSuccessfulTx<PayoutEscrowed>({
        from: poolWallet,
        to: fixture.defi.address,
    });

    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    val claimed = claimPoolPayout(fixture, provider, 2, provider.address);
    expect(claimed).toHaveSuccessfulTx<ClaimPoolPayout>({ to: poolWallet });
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: poolWallet,
        to: provider.address,
    });
    expect(net.runGetMethod<JettonWalletData>(providerWallet, "get_wallet_data").balance).toEqual(
        quote.qsrOut,
    );

    val nextSwap = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            tonIn,
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonIn },
        );
    expect(nextSwap).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
}

get fun `test quasar defi: bounced TON payout is claimable and retry destination is user controlled`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-claim-provider");
    val destination = testing.treasury("quasar-defi-ton-claim-destination");
    addInitialLiquidity(fixture, provider);
    val qsrIn = grams("1");
    depositQsrToDeFi(fixture, provider, qsrIn, 701);
    val quote = fixture.defi.estimateSwapToTon(qsrIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: SwapToTon {
                qsrAmount: qsrIn,
                minTonOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToTon>({ to: fixture.defi.address });
    cursor.close();

    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            TonPayout {
                queryId: 1,
                amount: quote.tonOut as coins,
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val bounced = createMessage({
        bounce: BounceMode.NoBounce,
        value: quote.tonOut as coins,
        dest: fixture.defi.address,
        body: bouncedBody,
    }).bounced();
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });

    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount > 0).toEqual(true);
    expect(fixture.defi.tonClaimsHeld()).toEqual(claim.amount);

    // Replaying the same protocol bounce is a no-op: it must not mint a
    // second claim or increase the physically-held liability.
    val replayedBounce = net.send(provider.address, bounced);
    expect(replayedBounce).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    expect(fixture.defi.tonPayoutClaim(1).amount).toEqual(claim.amount);
    expect(fixture.defi.tonClaimsHeld()).toEqual(claim.amount);

    val unauthorized = net.send(
        fixture.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimTonPayout {
                claimId: 1,
                destination: fixture.owner.address,
            },
        }),
    );
    expect(unauthorized).toHaveFailedTx<ClaimTonPayout>({ to: fixture
            .defi
            .address, exitCode: 1251 });

    val retry = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimTonPayout {
                claimId: 1,
                destination: destination.address,
            },
        }),
    );
    expect(retry).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retry).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);
    expect(fixture.defi.tonClaimsHeld()).toEqual(0);
}

get fun `test quasar defi: forged TON payout bounce from an unrelated sender preserves claim and reserves`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-forged-ton-bounce-provider");
    val outsider = testing.treasury("quasar-defi-forged-ton-bounce-outsider");
    addInitialLiquidity(fixture, provider);
    val qsrIn = grams("1");
    depositQsrToDeFi(fixture, provider, qsrIn, 1201);
    val quote = fixture.defi.estimateSwapToTon(qsrIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: SwapToTon {
                qsrAmount: qsrIn,
                minTonOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToTon>({ to: fixture.defi.address });
    cursor.close();

    val beforePool = fixture.defi.poolInfo();
    val beforeClaim = fixture.defi.tonPayoutClaim(1);
    val beforeHeld = fixture.defi.tonClaimsHeld();
    val forged = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonOut as coins,
        }.toCell(),
        quote.tonOut as coins,
    );
    val rejected = net.send(outsider.address, forged);

    expect(rejected).toHaveFailedTx({
        from: outsider.address,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 1230,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);
}

get fun `test quasar defi: forged PoolPayout bounce from an unrelated sender preserves pending settlement`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-forged-pool-bounce-provider");
    val outsider = testing.treasury("quasar-defi-forged-pool-bounce-outsider");
    addInitialLiquidity(fixture, provider);
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val beforePool = fixture.defi.poolInfo();
    val beforeFee = fixture.defi.feeAccumulatedQsr();
    val beforeClaim = fixture.defi.tonPayoutClaim(1);
    val beforeHeld = fixture.defi.tonClaimsHeld();
    val forged = bouncedDeFiCallback(
        fixture.defi,
        PoolPayout {
            queryId: 1,
            amount: quote.qsrOut as coins,
            destination: provider.address,
            responseDestination: fixture.defi.address,
        }.toCell(),
        grams("0.02"),
    );
    val rejected = net.send(outsider.address, forged);

    expect(rejected).toHaveFailedTx({
        from: outsider.address,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 1235,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.feeAccumulatedQsr()).toEqual(beforeFee);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    // The forged bounce changed nothing and the pending swap holds no lock.
    val accepted = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            tonIn,
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonIn },
        );
    expect(accepted).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
}

get fun `test quasar defi: truncated TON payout bounce payloads preserve claim and reserves`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-truncated-ton-bounce-provider");
    addInitialLiquidity(fixture, provider);
    val qsrIn = grams("1");
    depositQsrToDeFi(fixture, provider, qsrIn, 1202);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: SwapToTon {
                qsrAmount: qsrIn,
                minTonOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToTon>({ to: fixture.defi.address });
    cursor.close();

    val beforePool = fixture.defi.poolInfo();
    val beforeClaim = fixture.defi.tonPayoutClaim(1);
    val beforeHeld = fixture.defi.tonClaimsHeld();
    val noOpcode = bouncedDeFiCallback(fixture.defi, beginCell().endCell(), grams("0.02"));
    val partialOpcode = bouncedDeFiCallback(
        fixture.defi,
        beginCell().storeUint(0x746f, 16).endCell(),
        grams("0.02"),
    );
    val partialQuery = bouncedDeFiCallback(
        fixture.defi,
        beginCell().storeUint(0x746f6e70, 32).storeUint(1, 32).endCell(),
        grams("0.02"),
    );
    val partialCoins = bouncedDeFiCallback(
        fixture.defi,
        beginCell().storeUint(0x746f6e70, 32).storeUint(1, 64).storeUint(1, 3).endCell(),
        grams("0.02"),
    );

    val noOpcodeResult = net.send(provider.address, noOpcode);
    expect(noOpcodeResult).toHaveFailedTx({
        from: provider.address,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    val partialOpcodeResult = net.send(provider.address, partialOpcode);
    expect(partialOpcodeResult).toHaveFailedTx({
        from: provider.address,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    val partialQueryResult = net.send(provider.address, partialQuery);
    expect(partialQueryResult).toHaveFailedTx({
        from: provider.address,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    val partialCoinsResult = net.send(provider.address, partialCoins);
    expect(partialCoinsResult).toHaveFailedTx({
        from: provider.address,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);
}

get fun `test quasar defi: normal SwapToTon consumes deposit and settles TON payout`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-normal-swap-ton-provider");
    addInitialLiquidity(fixture, provider);
    val qsrIn = grams("1");
    depositQsrToDeFi(fixture, provider, qsrIn, 9201);
    val before = fixture.defi.poolInfo();
    val beforeFee = fixture.defi.feeAccumulatedTon();
    val quote = fixture.defi.estimateSwapToTon(qsrIn as int);

    val swap = fixture
        .defi
        .sendSwapToTon(
            provider.address,
            qsrIn,
            quote.tonOut as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(swap).toHaveSuccessfulTx<SwapToTon>({ to: fixture.defi.address });
    expect(swap).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve + qsrIn);
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve - quote.tonOut);
    expect(fixture.defi.feeAccumulatedTon()).toEqual(beforeFee + quote.fee);
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(0);
}

get fun `test quasar defi: normal SwapToQsr escrows QSR and settles without a lock`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-normal-swap-qsr-provider");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val beforeFee = fixture.defi.feeAccumulatedQsr();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val poolWallet = defiPoolWalletAddress(fixture);
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val swap = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            tonIn,
            quote.qsrOut as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonIn },
        );
    expect(swap).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    expect(swap).toHaveSuccessfulTx<PoolPayout>({
        from: fixture.defi.address,
        to: poolWallet,
    });
    expect(swap).toHaveSuccessfulTx<PayoutEscrowed>({
        from: poolWallet,
        to: fixture.defi.address,
    });
    // The beneficiary is paid by claiming the escrow, not by a forwarded
    // transfer, so its wallet is not even deployed at settlement time.
    expect(testing.isDeployed(providerWallet)).toEqual(false);
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve - quote.qsrOut);
    expect(fixture.defi.feeAccumulatedQsr()).toEqual(beforeFee + quote.fee);

    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<ClaimPoolPayout>({ to: poolWallet });
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: poolWallet,
        to: provider.address,
    });
    expect(net.runGetMethod<JettonWalletData>(providerWallet, "get_wallet_data").balance).toEqual(
        quote.qsrOut,
    );

    val nextSwap = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            tonIn,
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonIn },
        );
    expect(nextSwap).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
}

get fun `test quasar defi: proportional liquidity add and successful remove settle both legs`() {
    val fixture = setupDeFi();
    val firstProvider = testing.treasury("quasar-defi-balanced-first-provider");
    val secondProvider = testing.treasury("quasar-defi-balanced-second-provider");
    addInitialLiquidity(fixture, firstProvider);
    val tonAdded = grams("0.1");
    val qsrAdded = grams("10");
    depositQsrToDeFi(fixture, secondProvider, qsrAdded, 9202);
    val beforeAdd = fixture.defi.poolInfo();
    val lpOut = fixture.defi.estimateLpOut(tonAdded as int, qsrAdded as int);

    val added = fixture
        .defi
        .sendAddLiquidity(
            secondProvider.address,
            tonAdded,
            qsrAdded,
            lpOut as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonAdded },
        );
    expect(added).toHaveSuccessfulTx<AddLiquidity>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforeAdd.tonReserve + tonAdded);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(beforeAdd.qsrReserve + qsrAdded);
    expect(fixture.defi.poolInfo().totalSupply).toEqual(beforeAdd.totalSupply + lpOut);
    expect(fixture.defi.lpBalance(secondProvider.address)).toEqual(lpOut);
    expect(fixture.defi.pendingQsrDeposit(secondProvider.address)).toEqual(0);

    val removeLp = (lpOut / 2) as coins;
    val beforeRemove = fixture.defi.poolInfo();
    val removal = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val providerWallet = quasarWalletAddress(
        secondProvider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            secondProvider.address,
            removeLp,
            removal.tonReserve as coins,
            removal.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: secondProvider.address,
    });
    val claimed = claimPoolPayout(fixture, secondProvider, 1, secondProvider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: secondProvider.address,
    });
    expect(net.runGetMethod<JettonWalletData>(providerWallet, "get_wallet_data").balance).toEqual(
        removal.qsrReserve,
    );
    expect(fixture.defi.poolInfo().tonReserve).toEqual(
        beforeRemove.tonReserve - removal.tonReserve,
    );
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(
        beforeRemove.qsrReserve - removal.qsrReserve,
    );
    expect(fixture.defi.poolInfo().totalSupply).toEqual(beforeRemove.totalSupply - removeLp);
    expect(fixture.defi.lpBalance(secondProvider.address)).toEqual(lpOut - removeLp);
}

get fun `test quasar defi: add liquidity trade and slippage limits preserve state`() {
    val fixture = setupDeFi();
    val initialProvider = testing.treasury("quasar-defi-limits-initial-provider");
    val provider = testing.treasury("quasar-defi-limits-provider");
    addInitialLiquidity(fixture, initialProvider);
    val before = fixture.defi.poolInfo();
    val qsrDeposit = grams("45");
    depositQsrToDeFi(fixture, provider, qsrDeposit, 9203);

    val qsrCap = fixture
        .defi
        .sendAddLiquidity(
            provider.address,
            grams("0.05"),
            grams("40"),
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.05") },
        );
    expect(qsrCap).toHaveFailedTx<AddLiquidity>({ to: fixture.defi.address, exitCode: 1124 });

    val tonCap = fixture
        .defi
        .sendAddLiquidity(
            provider.address,
            grams("0.5"),
            grams("5"),
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.5") },
        );
    expect(tonCap).toHaveFailedTx<AddLiquidity>({ to: fixture.defi.address, exitCode: 1123 });

    val lpOut = fixture.defi.estimateLpOut(grams("0.05") as int, grams("5") as int);
    val slippage = fixture
        .defi
        .sendAddLiquidity(
            provider.address,
            grams("0.05"),
            grams("5"),
            (lpOut + 1) as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.05") },
        );
    expect(slippage).toHaveFailedTx<AddLiquidity>({ to: fixture.defi.address, exitCode: 1127 });

    expect(fixture.defi.poolInfo()).toEqual(before);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(0);
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(qsrDeposit);
}

get fun `test quasar defi: remove liquidity slippage rejection preserves LP reserves and farm stake`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-remove-slippage-provider");
    val farmFunding = grams("10");
    depositQsrToDeFi(fixture, fixture.owner, farmFunding, 9302);
    val funded = fixture
        .defi
        .sendFundFarm(fixture.owner.address, farmFunding, { bounce: false, value: grams("0.1") });
    expect(funded).toHaveSuccessfulTx<FundFarm>({ to: fixture.defi.address });
    val configured = fixture
        .defi
        .sendSetFarmConfig(
            fixture.owner.address,
            1_000_000 as coins,
            100,
            200,
            { bounce: false, value: grams("0.1") },
        );
    expect(configured).toHaveSuccessfulTx<SetFarmConfig>({ to: fixture.defi.address });
    val enabled = fixture
        .defi
        .sendSetFarmEnabled(fixture.owner.address, true, { bounce: false, value: grams("0.1") });
    expect(enabled).toHaveSuccessfulTx<SetFarmEnabled>({ to: fixture.defi.address });

    addInitialLiquidity(fixture, provider);
    val lpBalanceBefore = fixture.defi.lpBalance(provider.address);
    val userFarmBefore = fixture.defi.userFarm(provider.address);
    val farmBefore = fixture.defi.farmInfo();
    val poolBefore = fixture.defi.poolInfo();
    val removal = fixture.defi.estimateRemoveLiquidity((lpBalanceBefore / 2) as int);
    val deadline = (testing.getNow() + 3600) as uint32;

    val excessiveTonMinimum = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            (lpBalanceBefore / 2) as coins,
            (removal.tonReserve + 1) as coins,
            removal.qsrReserve as coins,
            deadline,
            { bounce: false, value: grams("0.1") },
        );
    expect(excessiveTonMinimum).toHaveFailedTx<RemoveLiquidity>({
        to: fixture.defi.address,
        exitCode: 1132,
    });

    val excessiveQsrMinimum = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            (lpBalanceBefore / 2) as coins,
            removal.tonReserve as coins,
            (removal.qsrReserve + 1) as coins,
            deadline,
            { bounce: false, value: grams("0.1") },
        );
    expect(excessiveQsrMinimum).toHaveFailedTx<RemoveLiquidity>({
        to: fixture.defi.address,
        exitCode: 1132,
    });

    expect(fixture.defi.poolInfo()).toEqual(poolBefore);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBalanceBefore);
    expect(fixture.defi.userFarm(provider.address)).toEqual(userFarmBefore);
    expect(fixture.defi.farmInfo()).toEqual(farmBefore);
}

get fun `test quasar defi: truncated PoolPayout bounce payloads preserve pending settlement and claims`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-truncated-pool-bounce-provider");
    addInitialLiquidity(fixture, provider);
    val tonIn = grams("0.1");
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val beforePool = fixture.defi.poolInfo();
    val beforeFee = fixture.defi.feeAccumulatedQsr();
    val beforeClaim = fixture.defi.tonPayoutClaim(1);
    val beforeHeld = fixture.defi.tonClaimsHeld();
    val walletAddress = defiPoolWalletAddress(fixture);
    val noOpcode = bouncedDeFiCallback(fixture.defi, beginCell().endCell(), grams("0.02"));
    val partialOpcode = bouncedDeFiCallback(
        fixture.defi,
        beginCell().storeUint(0x51a5, 16).endCell(),
        grams("0.02"),
    );
    val partialQuery = bouncedDeFiCallback(
        fixture.defi,
        beginCell().storeUint(0x51a5c3d1, 32).storeUint(1, 32).endCell(),
        grams("0.02"),
    );
    val partialCoins = bouncedDeFiCallback(
        fixture.defi,
        beginCell().storeUint(0x51a5c3d1, 32).storeUint(1, 64).storeUint(1, 3).endCell(),
        grams("0.02"),
    );

    val noOpcodeResult = net.send(walletAddress, noOpcode);
    expect(noOpcodeResult).toHaveFailedTx({
        from: walletAddress,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.feeAccumulatedQsr()).toEqual(beforeFee);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    val partialOpcodeResult = net.send(walletAddress, partialOpcode);
    expect(partialOpcodeResult).toHaveFailedTx({
        from: walletAddress,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.feeAccumulatedQsr()).toEqual(beforeFee);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    val partialQueryResult = net.send(walletAddress, partialQuery);
    expect(partialQueryResult).toHaveFailedTx({
        from: walletAddress,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.feeAccumulatedQsr()).toEqual(beforeFee);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    val partialCoinsResult = net.send(walletAddress, partialCoins);
    expect(partialCoinsResult).toHaveFailedTx({
        from: walletAddress,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 9,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforePool);
    expect(fixture.defi.feeAccumulatedQsr()).toEqual(beforeFee);
    expect(fixture.defi.tonPayoutClaim(1)).toEqual(beforeClaim);
    expect(fixture.defi.tonClaimsHeld()).toEqual(beforeHeld);

    // The malformed bounces left the pending swap intact, but it holds no lock.
    val accepted = fixture
        .defi
        .sendSwapToQsr(
            provider.address,
            tonIn,
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonIn },
        );
    expect(accepted).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
}

get fun `test quasar defi: farm config accrual and payout bounce restore reward exactly once before retry`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-farm-retry-provider");
    val farmFunding = grams("10");
    val rewardPerSecond = 1_000_000;
    depositQsrToDeFi(fixture, fixture.owner, farmFunding, 9301);

    val funded = fixture
        .defi
        .sendFundFarm(fixture.owner.address, farmFunding, { bounce: false, value: grams("0.1") });
    expect(funded).toHaveSuccessfulTx<FundFarm>({ to: fixture.defi.address });
    val configured = fixture
        .defi
        .sendSetFarmConfig(
            fixture.owner.address,
            rewardPerSecond as coins,
            100,
            200,
            { bounce: false, value: grams("0.1") },
        );
    expect(configured).toHaveSuccessfulTx<SetFarmConfig>({ to: fixture.defi.address });
    expect(fixture.defi.farmInfo().rewardPerSecond).toEqual(rewardPerSecond);
    expect(fixture.defi.farmInfo().startTime).toEqual(100);
    expect(fixture.defi.farmInfo().endTime).toEqual(200);

    val enabled = fixture
        .defi
        .sendSetFarmEnabled(fixture.owner.address, true, { bounce: false, value: grams("0.1") });
    expect(enabled).toHaveSuccessfulTx<SetFarmEnabled>({ to: fixture.defi.address });
    addInitialLiquidity(fixture, provider);
    val staked = fixture.defi.userFarm(provider.address).staked;
    expect(staked).toEqual(fixture.defi.lpBalance(provider.address));
    expect(fixture.defi.farmInfo().staked).toEqual(staked);
    val reserveBeforeClaim = fixture.defi.farmRewardReserve();

    testing.setNow(110);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimFarmRewards {},
        }),
    );
    val claimRoot = cursor.executeN(1);
    expect(claimRoot).toHaveSuccessfulTx<ClaimFarmRewards>({ to: fixture.defi.address });
    cursor.close();
    val reserveAfterClaim = fixture.defi.farmRewardReserve();
    val expectedReward = (staked * fixture.defi.farmInfo().accRewardPerShare) / 1_000_000_000;
    expect(expectedReward > 0).toBeTrue();
    expect(reserveBeforeClaim - reserveAfterClaim >= expectedReward).toBeTrue();

    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    val poolWallet = defiPoolWalletAddress(fixture);
    val failedPayout = fixture
        .defi
        .sendPayoutFailed(
            poolWallet,
            1,
            expectedReward as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(failedPayout).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.userFarm(provider.address).pending).toEqual(expectedReward);
    expect(fixture.defi.userFarm(provider.address).staked).toEqual(staked);
    expect(fixture.defi.farmRewardReserve()).toEqual(reserveAfterClaim);

    val replayedFailure = fixture
        .defi
        .sendPayoutFailed(
            poolWallet,
            1,
            expectedReward as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(replayedFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.userFarm(provider.address).pending).toEqual(expectedReward);
    expect(fixture.defi.farmRewardReserve()).toEqual(reserveAfterClaim);

    val retried = fixture
        .defi
        .sendClaimFarmRewards(
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimFarmRewards>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<PayoutEscrowed>({
        from: poolWallet,
        to: fixture.defi.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 2, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: poolWallet,
        to: provider.address,
    });
    expect(net.runGetMethod<JettonWalletData>(providerWallet, "get_wallet_data").balance).toEqual(
        expectedReward,
    );
    expect(fixture.defi.userFarm(provider.address).pending).toEqual(0);
    expect(fixture.defi.userFarm(provider.address).staked).toEqual(staked);
    expect(fixture.defi.farmRewardReserve()).toEqual(reserveAfterClaim);
}

get fun `test quasar defi: emergency farm withdrawal forfeits rewards but returns the unstaked LP`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-emergency-farm-provider");
    val farmFunding = grams("10");
    val rewardPerSecond = 1_000_000;
    depositQsrToDeFi(fixture, fixture.owner, farmFunding, 9302);
    val funded = fixture
        .defi
        .sendFundFarm(fixture.owner.address, farmFunding, { bounce: false, value: grams("0.1") });
    expect(funded).toHaveSuccessfulTx<FundFarm>({ to: fixture.defi.address });
    val configured = fixture
        .defi
        .sendSetFarmConfig(
            fixture.owner.address,
            rewardPerSecond as coins,
            100,
            200,
            { bounce: false, value: grams("0.1") },
        );
    expect(configured).toHaveSuccessfulTx<SetFarmConfig>({ to: fixture.defi.address });
    val enabled = fixture
        .defi
        .sendSetFarmEnabled(fixture.owner.address, true, { bounce: false, value: grams("0.1") });
    expect(enabled).toHaveSuccessfulTx<SetFarmEnabled>({ to: fixture.defi.address });
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val poolBefore = fixture.defi.poolInfo();

    testing.setNow(110);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimFarmRewards {},
        }),
    );
    val claimRoot = cursor.executeN(1);
    expect(claimRoot).toHaveSuccessfulTx<ClaimFarmRewards>({ to: fixture.defi.address });
    cursor.close();
    val expectedReward = (lpBefore * fixture.defi.farmInfo().accRewardPerShare) / 1_000_000_000;
    expect(expectedReward > 0).toBeTrue();
    val failedPayout = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            expectedReward as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(failedPayout).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.userFarm(provider.address).pending).toEqual(expectedReward);
    val reserveAfterBounce = fixture.defi.farmRewardReserve();

    val emergency = fixture
        .defi
        .sendEmergencyWithdrawFarm(
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(emergency).toHaveSuccessfulTx<EmergencyWithdrawFarm>({ to: fixture.defi.address });
    expect(fixture.defi.userFarm(provider.address).staked).toEqual(0);
    expect(fixture.defi.userFarm(provider.address).pending).toEqual(0);
    expect(fixture.defi.farmInfo().staked).toEqual(0);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore);
    expect(fixture.defi.poolInfo().totalSupply).toEqual(poolBefore.totalSupply);
    expect(fixture.defi.poolInfo().tonReserve).toEqual(poolBefore.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(poolBefore.qsrReserve);
    expect(fixture.defi.farmRewardReserve()).toEqual(reserveAfterBounce);
}

get fun `test quasar defi: bounced pending QSR refund is restored once and retry succeeds`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-refund-pending-provider");
    val qsrAmount = grams("1");
    depositQsrToDeFi(fixture, provider, qsrAmount, 9401);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: RefundPendingQsr {},
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<RefundPendingQsr>({ to: fixture.defi.address });
    refundCursor.close();

    val poolWallet = defiPoolWalletAddress(fixture);
    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            poolWallet,
            1,
            qsrAmount,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(qsrAmount);

    val replayedFailure = fixture
        .defi
        .sendPayoutFailed(
            poolWallet,
            1,
            qsrAmount,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(replayedFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(qsrAmount);

    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    val retried = fixture
        .defi
        .sendRefundPendingQsr(
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<RefundPendingQsr>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<PayoutEscrowed>({
        from: poolWallet,
        to: fixture.defi.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 2, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: poolWallet,
        to: provider.address,
    });
    expect(net.runGetMethod<JettonWalletData>(providerWallet, "get_wallet_data").balance).toEqual(
        qsrAmount,
    );
    expect(fixture.defi.pendingQsrDeposit(provider.address)).toEqual(0);
}

get fun `test quasar defi: bounced TON refund after failed QSR swap remains claimable and retryable`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-refund-provider");
    val destination = testing.treasury("quasar-defi-ton-refund-destination");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val swapCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val swapRoot = swapCursor.executeN(1);
    expect(swapRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    swapCursor.close();

    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    refundCursor.close();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: tonIn,
        }.toCell(),
        tonIn,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(tonIn);
get fun `test quasar defi: bounced TON refund after failed QSR swap remains claimable and retryable`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-refund-provider");
    val destination = testing.treasury("quasar-defi-ton-refund-destination");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val swapCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val swapRoot = swapCursor.executeN(1);
    expect(swapRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    swapCursor.close();

    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    refundCursor.close();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: tonIn,
        }.toCell(),
        tonIn,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(tonIn);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);
get fun `test quasar defi: bounced TON refund after failed QSR swap remains claimable and retryable`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-refund-provider");
    val destination = testing.treasury("quasar-defi-ton-refund-destination");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val swapCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val swapRoot = swapCursor.executeN(1);
    expect(swapRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    swapCursor.close();

    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    refundCursor.close();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: tonIn,
        }.toCell(),
        tonIn,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(tonIn);
get fun `test quasar defi: bounced TON refund after failed QSR swap remains claimable and retryable`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-refund-provider");
    val destination = testing.treasury("quasar-defi-ton-refund-destination");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val swapCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val swapRoot = swapCursor.executeN(1);
    expect(swapRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    swapCursor.close();

    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    refundCursor.close();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: tonIn,
        }.toCell(),
        tonIn,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(tonIn);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);

    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);
}

get fun `test quasar defi: successful QSR removal followed by bounced TON leg is claimable once`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-ton-bounce-provider");
    val destination = testing.treasury("quasar-defi-removal-ton-bounce-destination");
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val removeLp = (lpBefore / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val poolBefore = fixture.defi.poolInfo();
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            removeLp,
            quote.tonReserve as coins,
            quote.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: provider.address,
    });
    val providerQsrBalance = net
        .runGetMethod<JettonWalletData>(
            providerWallet,
            "get_wallet_data",
        )
        .balance;
    expect(providerQsrBalance).toEqual(quote.qsrReserve);
    val poolAfterRemoval = fixture.defi.poolInfo();
    expect(poolAfterRemoval.tonReserve).toEqual(poolBefore.tonReserve - quote.tonReserve);
    expect(poolAfterRemoval.qsrReserve).toEqual(poolBefore.qsrReserve - quote.qsrReserve);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonReserve as coins,
        }.toCell(),
        quote.tonReserve as coins,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(quote.tonReserve);
get fun `test quasar defi: successful QSR removal followed by bounced TON leg is claimable once`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-ton-bounce-provider");
    val destination = testing.treasury("quasar-defi-removal-ton-bounce-destination");
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val removeLp = (lpBefore / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val poolBefore = fixture.defi.poolInfo();
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            removeLp,
            quote.tonReserve as coins,
            quote.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: provider.address,
    });
    val providerQsrBalance = net
        .runGetMethod<JettonWalletData>(
            providerWallet,
            "get_wallet_data",
        )
        .balance;
    expect(providerQsrBalance).toEqual(quote.qsrReserve);
    val poolAfterRemoval = fixture.defi.poolInfo();
    expect(poolAfterRemoval.tonReserve).toEqual(poolBefore.tonReserve - quote.tonReserve);
    expect(poolAfterRemoval.qsrReserve).toEqual(poolBefore.qsrReserve - quote.qsrReserve);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonReserve as coins,
        }.toCell(),
        quote.tonReserve as coins,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(quote.tonReserve);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);
get fun `test quasar defi: successful QSR removal followed by bounced TON leg is claimable once`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-ton-bounce-provider");
    val destination = testing.treasury("quasar-defi-removal-ton-bounce-destination");
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val removeLp = (lpBefore / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val poolBefore = fixture.defi.poolInfo();
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            removeLp,
            quote.tonReserve as coins,
            quote.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: provider.address,
    });
    val providerQsrBalance = net
        .runGetMethod<JettonWalletData>(
            providerWallet,
            "get_wallet_data",
        )
        .balance;
    expect(providerQsrBalance).toEqual(quote.qsrReserve);
    val poolAfterRemoval = fixture.defi.poolInfo();
    expect(poolAfterRemoval.tonReserve).toEqual(poolBefore.tonReserve - quote.tonReserve);
    expect(poolAfterRemoval.qsrReserve).toEqual(poolBefore.qsrReserve - quote.qsrReserve);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonReserve as coins,
        }.toCell(),
        quote.tonReserve as coins,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(quote.tonReserve);
get fun `test quasar defi: successful QSR removal followed by bounced TON leg is claimable once`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-ton-bounce-provider");
    val destination = testing.treasury("quasar-defi-removal-ton-bounce-destination");
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val removeLp = (lpBefore / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val poolBefore = fixture.defi.poolInfo();
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            removeLp,
            quote.tonReserve as coins,
            quote.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: provider.address,
    });
    val providerQsrBalance = net
        .runGetMethod<JettonWalletData>(
            providerWallet,
            "get_wallet_data",
        )
        .balance;
    expect(providerQsrBalance).toEqual(quote.qsrReserve);
    val poolAfterRemoval = fixture.defi.poolInfo();
    expect(poolAfterRemoval.tonReserve).toEqual(poolBefore.tonReserve - quote.tonReserve);
    expect(poolAfterRemoval.qsrReserve).toEqual(poolBefore.qsrReserve - quote.qsrReserve);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonReserve as coins,
        }.toCell(),
        quote.tonReserve as coins,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(quote.tonReserve);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);

    expect(net.runGetMethod<JettonWalletData>(providerWallet, "get_wallet_data").balance).toEqual(
        providerQsrBalance,
    );
    expect(fixture.defi.poolInfo()).toEqual(poolAfterRemoval);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);
}

get fun `test quasar defi: BuybackTon bounce restores TON reserve and fees once`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-buyback-bounce-liquidity-provider");
    val outsider = testing.treasury("quasar-defi-buyback-bounce-outsider");
    addInitialLiquidity(fixture, provider);
    val beforePool = fixture.defi.poolInfo();
    val beforeFee = fixture.defi.feeAccumulatedTon();
    val qsrIn = grams("1");
    val quote = fixture.defi.estimateSwapToTon(qsrIn as int);
    val poolWallet = defiPoolWalletAddress(fixture);
    val queryId: uint64 = 9501;
    val marker = beginCell().storeUint(0x5f4a3b21, 32).endCell().beginParse();
    val cursor = testing.createTraceIterationCursor(
        poolWallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: TokenNotification {
                queryId,
                amount: qsrIn,
                from: fixture.qsrMaster.address,
                forwardPayload: marker,
            },
        }),
    );
    val buybackRoot = cursor.executeN(1);
    expect(buybackRoot).toHaveSuccessfulTx<TokenNotification>({ to: fixture.defi.address });
    cursor.close();
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforePool.tonReserve - quote.tonOut);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(beforePool.qsrReserve + qsrIn);
    expect(fixture.defi.feeAccumulatedTon()).toEqual(beforeFee + quote.fee);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        beginCell()
            .storeUint(0x2c7e91a4, 32)
            .storeUint(queryId, 64)
            .storeCoins(quote.tonOut as coins)
            .storeCoins(qsrIn)
            .endCell(),
        quote.tonOut as coins,
    );
    val bounceTrace = net.send(fixture.qsrMaster.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforePool.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(beforePool.qsrReserve + qsrIn);
    expect(fixture.defi.feeAccumulatedTon()).toEqual(beforeFee);

    val replayed = net.send(fixture.qsrMaster.address, bounced);
    expect(replayed).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforePool.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(beforePool.qsrReserve + qsrIn);
    expect(fixture.defi.feeAccumulatedTon()).toEqual(beforeFee);

    val forged = net.send(outsider.address, bounced);
    expect(forged).toHaveFailedTx({
        from: outsider.address,
        to: fixture.defi.address,
        bounced: true,
        exitCode: 1234,
    });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforePool.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(beforePool.qsrReserve + qsrIn);
    expect(fixture.defi.feeAccumulatedTon()).toEqual(beforeFee);
}

get fun `test quasar defi: two QSR payouts settle in parallel without a global lock`() {
    val fixture = setupDeFi();
    val alice = testing.treasury("quasar-defi-parallel-alice");
    val bob = testing.treasury("quasar-defi-parallel-bob");
    addInitialLiquidity(fixture, alice);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val firstQuote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val firstCursor = testing.createTraceIterationCursor(
        alice.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val firstRoot = firstCursor.executeN(1);
    expect(firstRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    firstCursor.close();

    val secondQuote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val secondCursor = testing.createTraceIterationCursor(
        bob.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val secondRoot = secondCursor.executeN(1);
    expect(secondRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    secondCursor.close();
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(
        before.qsrReserve - firstQuote.qsrOut - secondQuote.qsrOut,
    );

    val poolWallet = defiPoolWalletAddress(fixture);
    // Settle out of order: the second swap first, then the first one.
    val settledSecond = fixture
        .defi
        .sendPayoutEscrowed(
            poolWallet,
            2,
            secondQuote.qsrOut as coins,
            bob.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(settledSecond).toHaveSuccessfulTx<PayoutEscrowed>({ to: fixture.defi.address });
    val settledFirst = fixture
        .defi
        .sendPayoutEscrowed(
            poolWallet,
            1,
            firstQuote.qsrOut as coins,
            alice.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(settledFirst).toHaveSuccessfulTx<PayoutEscrowed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(
        before.qsrReserve - firstQuote.qsrOut - secondQuote.qsrOut,
    );

    // Neither settled record blocks trading.
    val next = fixture
        .defi
        .sendSwapToQsr(
            alice.address,
            tonIn,
            0,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: tonIn },
        );
    expect(next).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
}

get fun `test quasar defi: retried swap settles when the claim is redirected`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-retry-redirect-provider");
    val alternate = testing.treasury("quasar-defi-retry-redirect-alternate");
    addInitialLiquidity(fixture, provider);
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val poolWallet = defiPoolWalletAddress(fixture);
    val failed = fixture
        .defi
        .sendPayoutFailed(
            poolWallet,
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(failed).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });

    // The retry redirects the claim to a different destination, so the escrow
    // acknowledgement names that destination instead of the original
    // beneficiary. Settlement must accept the payout it actually requested.
    val retried = fixture
        .defi
        .sendRetrySwapQsr(
            provider.address,
            1,
            alternate.address,
            { bounce: false, value: grams("0.2") },
        );
    expect(retried).toHaveSuccessfulTx<RetrySwapQsr>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<PoolPayout>({
        from: fixture.defi.address,
        to: poolWallet,
    });
    expect(retried).toHaveSuccessfulTx<PayoutEscrowed>({
        from: poolWallet,
        to: fixture.defi.address,
    });

    // The wallet escrowed the payout for the retried destination, so the
    // best-effort delivery receipt names that destination, not the beneficiary.
    val claimed = claimPoolPayout(fixture, provider, 2, alternate.address);
    expect(claimed).toHaveSuccessfulTx<ClaimPoolPayout>({ to: poolWallet });
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: poolWallet,
        to: alternate.address,
    });
    val alternateWallet = quasarWalletAddress(
        alternate.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );
    expect(net.runGetMethod<JettonWalletData>(alternateWallet, "get_wallet_data").balance).toEqual(
        quote.qsrOut,
    );
}

get fun `test quasar defi: each in-flight buyback keeps its own bounce tombstone`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-tombstone-provider");
    addInitialLiquidity(fixture, provider);
    val poolWallet = defiPoolWalletAddress(fixture);
    val marker = beginCell().storeUint(0x5f4a3b21, 32).endCell().beginParse();
    val qsrIn = grams("1");

    // Three consecutive buybacks. The old two-slot rotation remembered only the
    // two most recent attempts, so the first one had already been forgotten by
    // the third execution and its bounce could never restore the TON it debited.
    val quoteA = fixture.defi.estimateSwapToTon(qsrIn as int);
    val first = fixture
        .defi
        .sendTokenNotification(
            poolWallet,
            9601,
            qsrIn,
            fixture.qsrMaster.address,
            marker,
            { bounce: false, value: grams("0.1") },
        );
    expect(first).toHaveSuccessfulTx<BuybackTon>({
        from: fixture.defi.address,
        to: fixture.qsrMaster.address,
    });
    val quoteB = fixture.defi.estimateSwapToTon(qsrIn as int);
    val second = fixture
        .defi
        .sendTokenNotification(
            poolWallet,
            9602,
            qsrIn,
            fixture.qsrMaster.address,
            marker,
            { bounce: false, value: grams("0.1") },
        );
    expect(second).toHaveSuccessfulTx<BuybackTon>({
        from: fixture.defi.address,
        to: fixture.qsrMaster.address,
    });
    val quoteC = fixture.defi.estimateSwapToTon(qsrIn as int);
    val third = fixture
        .defi
        .sendTokenNotification(
            poolWallet,
            9603,
            qsrIn,
            fixture.qsrMaster.address,
            marker,
            { bounce: false, value: grams("0.1") },
        );
    expect(third).toHaveSuccessfulTx<BuybackTon>({
        from: fixture.defi.address,
        to: fixture.qsrMaster.address,
    });
    val beforeBounceTon = fixture.defi.poolInfo().tonReserve;
    val beforeBounceFee = fixture.defi.feeAccumulatedTon();
    expect(quoteA.tonOut > 0).toBeTrue();
    expect(quoteB.tonOut > 0).toBeTrue();
    expect(quoteC.tonOut > 0).toBeTrue();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        beginCell()
            .storeUint(0x2c7e91a4, 32)
            .storeUint(9601, 64)
            .storeCoins(quoteA.tonOut as coins)
            .storeCoins(qsrIn)
            .endCell(),
        quoteA.tonOut as coins,
    );
    val bounceTrace = net.send(fixture.qsrMaster.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforeBounceTon + quoteA.tonOut);
    expect(fixture.defi.feeAccumulatedTon()).toEqual(beforeBounceFee - quoteA.fee);

    // The tombstone is consumed: a replay must not credit the reserve twice.
    val replayed = net.send(fixture.qsrMaster.address, bounced);
    expect(replayed).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(beforeBounceTon + quoteA.tonOut);
    expect(fixture.defi.feeAccumulatedTon()).toEqual(beforeBounceFee - quoteA.fee);
}

get fun `test quasar defi: forged and duplicate escrow acknowledgements are inert`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-escrow-ack-provider");
    val outsider = testing.treasury("quasar-defi-escrow-ack-outsider");
    addInitialLiquidity(fixture, provider);
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val before = fixture.defi.poolInfo();
    val forged = fixture
        .defi
        .sendPayoutEscrowed(
            outsider.address,
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(forged).toHaveFailedTx<PayoutEscrowed>({
        to: fixture.defi.address,
        exitCode: 1259,
    });
    expect(fixture.defi.poolInfo()).toEqual(before);

    val poolWallet = defiPoolWalletAddress(fixture);
    val settled = fixture
        .defi
        .sendPayoutEscrowed(
            poolWallet,
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(settled).toHaveSuccessfulTx<PayoutEscrowed>({ to: fixture.defi.address });
    val duplicate = fixture
        .defi
        .sendPayoutEscrowed(
            poolWallet,
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(duplicate).toHaveSuccessfulTx<PayoutEscrowed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo()).toEqual(before);
}

get fun `test quasar defi: ResolveQsrSwap settles a stuck payout only after the timeout`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-resolve-provider");
    addInitialLiquidity(fixture, provider);
    val tonIn = grams("0.1");
    val _quote = fixture.defi.estimateSwapToQsr(tonIn as int);
    val cursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    cursor.close();

    val early = fixture
        .defi
        .sendResolveQsrSwap(
            provider.address,
            1,
            { bounce: false, value: grams("0.1") },
        );
    expect(early).toHaveFailedTx<ResolveQsrSwap>({
        to: fixture.defi.address,
        exitCode: 1265,
    });

    testing.setNow(testing.getNow() + 3601);
    val beforeUnderfundedProbe = fixture.defi.poolInfo();
    val underfunded = fixture
        .defi
        .sendResolveQsrSwap(
            provider.address,
            1,
            { bounce: false, value: grams("0.01") },
        );
    expect(underfunded).toHaveFailedTx<ResolveQsrSwap>({
        to: fixture.defi.address,
        exitCode: 1268,
    });
    expect(fixture.defi.poolInfo()).toEqual(beforeUnderfundedProbe);

    val probe = fixture
        .defi
        .sendResolveQsrSwap(
            provider.address,
            1,
            { bounce: false, value: grams("0.1") },
        );
    val poolWallet = defiPoolWalletAddress(fixture);
    expect(probe).toHaveSuccessfulTx<ResolveQsrSwap>({ to: fixture.defi.address });
    expect(probe).toHaveSuccessfulTx<QueryPoolPayout>({
        from: fixture.defi.address,
        to: poolWallet,
    });
    expect(probe).toHaveSuccessfulTx<PoolPayoutState>({
        from: poolWallet,
        to: fixture.defi.address,
    });

    // A second probe finds no pending swap and must not revert.
    val replay = fixture
        .defi
        .sendResolveQsrSwap(
            provider.address,
            1,
            { bounce: false, value: grams("0.1") },
        );
    expect(replay).toHaveFailedTx<ResolveQsrSwap>({
        to: fixture.defi.address,
        exitCode: 1264,
    });
}

fun deployLegacyDeFi(
    owner: Treasury,
    qsrMaster: Treasury,
    recovery: cell,
): QuasarDeFi {
    // Storage is a ref chain root -> cell1 -> cell2 -> cell3 -> cell4; only the
    // recovery ref of cell4 is replaced, every other bit stays untouched.
    var base = newQuasarDeFiStorage(owner.address, qsrMaster.address);
    // A real legacy state has live reserves; without them a retry would
    // underflow the reserve accounting before the decode itself is exercised.
    base.tonReserve = grams("1");
    base.qsrReserve = grams("100");
    var root = base.toCell().beginParse();
    val rootBits = root.loadBits(root.remainingBitsCount());
    var cell1 = root.loadRef().beginParse();
    val cell1Bits = cell1.loadBits(cell1.remainingBitsCount());
    var cell2 = cell1.loadRef().beginParse();
    val cell2Bits = cell2.loadBits(cell2.remainingBitsCount());
    var cell3 = cell2.loadRef().beginParse();
    val cell3Bits = cell3.loadBits(cell3.remainingBitsCount());
    var cell4 = cell3.loadRef().beginParse();
    val cell4Bits = cell4.loadBits(cell4.remainingBitsCount());
    val rebuiltCell4 = beginCell().storeSlice(cell4Bits).storeRef(recovery).endCell();
    val rebuiltCell3 = beginCell().storeSlice(cell3Bits).storeRef(rebuiltCell4).endCell();
    val rebuiltCell2 = beginCell().storeSlice(cell2Bits).storeRef(rebuiltCell3).endCell();
    val rebuiltCell1 = beginCell().storeSlice(cell1Bits).storeRef(rebuiltCell2).endCell();
    val rebuiltRoot = beginCell().storeSlice(rootBits).storeRef(rebuiltCell1).endCell();
    val deployment: AutoDeployAddress = {
        workchain: BASECHAIN,
        stateInit: ContractState {
            code: build("QuasarDeFi"),
            data: rebuiltRoot,
        },
    };
    val defiAddress = deployment.calculateAddress();
    val deployed = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: deployment,
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployed).toHaveSuccessfulDeploy<Deploy>({ to: defiAddress });
    return QuasarDeFi.fromAddress(defiAddress);
}

fun legacySwapCell(
    status: uint8,
    swapId: uint64,
    beneficiary: address,
    tonIn: coins,
    qsrOut: coins,
): cell {
    return beginCell()
        .storeUint(status, 8)
        .storeUint(swapId, 64)
        .storeUint(0, 64)
        .storeAddress(beneficiary)
        .storeAddress(beneficiary)
        .storeCoins(tonIn)
        .storeRef(beginCell().storeCoins(qsrOut).storeCoins(0).endCell())
        .endCell();
}

get fun `test quasar defi: legacy v1 and v2 storage normalize into the swap registry`() {
    val owner = testing.treasury("quasar-defi-legacy-owner");
    val qsrMaster = testing.treasury("quasar-defi-legacy-master");
    val provider = testing.treasury("quasar-defi-legacy-provider");

    // v1: only the single swap slot.
    val v1Recovery = beginCell()
        .storeUint(1, 8)
        .storeCoins(0)
        .storeRef(legacySwapCell(2, 1, provider.address, grams("0.1"), grams("1")))
        .endCell();
    val v1 = deployLegacyDeFi(owner, qsrMaster, v1Recovery);
    val retried = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: v1.address,
            body: RetrySwapQsr {
                swapId: 1,
                destination: provider.address,
            },
        }),
    );
    // The retry is only reachable when the legacy slot was decoded as a
    // status-2 swap with the right beneficiary and amount.
    expect(retried).toHaveSuccessfulTx<RetrySwapQsr>({ to: v1.address });

    // v2: the same swap slot plus an active deferred buyback.
    val v2Recovery = beginCell()
        .storeUint(2, 8)
        .storeCoins(0)
        .storeRef(legacySwapCell(2, 3, provider.address, grams("0.1"), grams("1")))
        .storeBool(true)
        .storeUint(555, 64)
        .storeCoins(grams("2"))
        .endCell();
    val v2 = deployLegacyDeFi(owner, qsrMaster, v2Recovery);
    val missing = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: v2.address,
            body: ExecuteHeldBuyback { queryId: 999 },
        }),
    );
    expect(missing).toHaveFailedTx<ExecuteHeldBuyback>({
        to: v2.address,
        exitCode: 1266,
    });
    // The decoded deferred buyback is executable against the live reserves.
    val executed = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: v2.address,
            body: ExecuteHeldBuyback { queryId: 555 },
        }),
    );
    expect(executed).toHaveSuccessfulTx<ExecuteHeldBuyback>({ to: v2.address });
    expect(executed).toHaveSuccessfulTx<BuybackTon>({
        from: v2.address,
        to: qsrMaster.address,
    });
    val replay = net.send(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: v2.address,
            body: ExecuteHeldBuyback { queryId: 555 },
        }),
    );
    expect(replay).toHaveFailedTx<ExecuteHeldBuyback>({
        to: v2.address,
        exitCode: 1266,
    });
}

get fun `test quasar defi: T-28 repeated TON refund bounce is idempotent across retry and stale replay`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-refund-provider");
    val destination = testing.treasury("quasar-defi-ton-refund-destination");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val swapCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val swapRoot = swapCursor.executeN(1);
    expect(swapRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    swapCursor.close();

    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    refundCursor.close();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: tonIn,
        }.toCell(),
        tonIn,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(tonIn);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);
get fun `test quasar defi: T-28 repeated TON refund bounce is idempotent across retry and stale replay`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-refund-provider");
    val destination = testing.treasury("quasar-defi-ton-refund-destination");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val swapCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val swapRoot = swapCursor.executeN(1);
    expect(swapRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    swapCursor.close();

    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    refundCursor.close();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: tonIn,
        }.toCell(),
        tonIn,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(tonIn);
get fun `test quasar defi: T-28 repeated TON refund bounce is idempotent across retry and stale replay`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-ton-refund-provider");
    val destination = testing.treasury("quasar-defi-ton-refund-destination");
    addInitialLiquidity(fixture, provider);
    val before = fixture.defi.poolInfo();
    val tonIn = grams("0.1");
    val quote = fixture.defi.estimateSwapToQsr(tonIn as int);

    val swapCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: tonIn,
            dest: fixture.defi.address,
            body: SwapToQsr {
                tonAmount: tonIn,
                minQsrOut: 0,
                deadline: (testing.getNow() + 3600) as uint32,
            },
        }),
    );
    val swapRoot = swapCursor.executeN(1);
    expect(swapRoot).toHaveSuccessfulTx<SwapToQsr>({ to: fixture.defi.address });
    swapCursor.close();

    val payoutFailure = fixture
        .defi
        .sendPayoutFailed(
            defiPoolWalletAddress(fixture),
            1,
            quote.qsrOut as coins,
            provider.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(payoutFailure).toHaveSuccessfulTx<PayoutFailed>({ to: fixture.defi.address });
    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve + tonIn);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);

    val refundCursor = testing.createTraceIterationCursor(
        provider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.defi.address,
            body: ClaimSwapTonRefund { swapId: 1 },
        }),
    );
    val refundRoot = refundCursor.executeN(1);
    expect(refundRoot).toHaveSuccessfulTx<ClaimSwapTonRefund>({ to: fixture.defi.address });
    refundCursor.close();

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: tonIn,
        }.toCell(),
        tonIn,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(tonIn);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);

    expect(fixture.defi.poolInfo().tonReserve).toEqual(before.tonReserve);
    expect(fixture.defi.poolInfo().qsrReserve).toEqual(before.qsrReserve);
}

get fun `test quasar defi: T-29 repeated removal TON bounce is idempotent across retry and stale replay`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-ton-bounce-provider");
    val destination = testing.treasury("quasar-defi-removal-ton-bounce-destination");
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val removeLp = (lpBefore / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val poolBefore = fixture.defi.poolInfo();
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            removeLp,
            quote.tonReserve as coins,
            quote.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: provider.address,
    });
    val providerQsrBalance = net
        .runGetMethod<JettonWalletData>(
            providerWallet,
            "get_wallet_data",
        )
        .balance;
    expect(providerQsrBalance).toEqual(quote.qsrReserve);
    val poolAfterRemoval = fixture.defi.poolInfo();
    expect(poolAfterRemoval.tonReserve).toEqual(poolBefore.tonReserve - quote.tonReserve);
    expect(poolAfterRemoval.qsrReserve).toEqual(poolBefore.qsrReserve - quote.qsrReserve);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonReserve as coins,
        }.toCell(),
        quote.tonReserve as coins,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(quote.tonReserve);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);
get fun `test quasar defi: T-29 repeated removal TON bounce is idempotent across retry and stale replay`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-ton-bounce-provider");
    val destination = testing.treasury("quasar-defi-removal-ton-bounce-destination");
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val removeLp = (lpBefore / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val poolBefore = fixture.defi.poolInfo();
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            removeLp,
            quote.tonReserve as coins,
            quote.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: provider.address,
    });
    val providerQsrBalance = net
        .runGetMethod<JettonWalletData>(
            providerWallet,
            "get_wallet_data",
        )
        .balance;
    expect(providerQsrBalance).toEqual(quote.qsrReserve);
    val poolAfterRemoval = fixture.defi.poolInfo();
    expect(poolAfterRemoval.tonReserve).toEqual(poolBefore.tonReserve - quote.tonReserve);
    expect(poolAfterRemoval.qsrReserve).toEqual(poolBefore.qsrReserve - quote.qsrReserve);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonReserve as coins,
        }.toCell(),
        quote.tonReserve as coins,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(quote.tonReserve);
get fun `test quasar defi: T-29 repeated removal TON bounce is idempotent across retry and stale replay`() {
    val fixture = setupDeFi();
    val provider = testing.treasury("quasar-defi-removal-ton-bounce-provider");
    val destination = testing.treasury("quasar-defi-removal-ton-bounce-destination");
    addInitialLiquidity(fixture, provider);
    val lpBefore = fixture.defi.lpBalance(provider.address);
    val removeLp = (lpBefore / 2) as coins;
    val quote = fixture.defi.estimateRemoveLiquidity(removeLp as int);
    val poolBefore = fixture.defi.poolInfo();
    val providerWallet = quasarWalletAddress(
        provider.address,
        fixture.qsrMaster.address,
        quasarWalletCompiledCode(),
    );

    val removed = fixture
        .defi
        .sendRemoveLiquidity(
            provider.address,
            removeLp,
            quote.tonReserve as coins,
            quote.qsrReserve as coins,
            (testing.getNow() + 3600) as uint32,
            { bounce: false, value: grams("0.1") },
        );
    expect(removed).toHaveSuccessfulTx<RemoveLiquidity>({ to: fixture.defi.address });
    expect(removed).toHaveSuccessfulTx<PayoutEscrowed>({
        from: defiPoolWalletAddress(fixture),
        to: fixture.defi.address,
    });
    expect(removed).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: provider.address,
    });
    val claimed = claimPoolPayout(fixture, provider, 1, provider.address);
    expect(claimed).toHaveSuccessfulTx<PayoutDelivered>({
        from: defiPoolWalletAddress(fixture),
        to: provider.address,
    });
    val providerQsrBalance = net
        .runGetMethod<JettonWalletData>(
            providerWallet,
            "get_wallet_data",
        )
        .balance;
    expect(providerQsrBalance).toEqual(quote.qsrReserve);
    val poolAfterRemoval = fixture.defi.poolInfo();
    expect(poolAfterRemoval.tonReserve).toEqual(poolBefore.tonReserve - quote.tonReserve);
    expect(poolAfterRemoval.qsrReserve).toEqual(poolBefore.qsrReserve - quote.qsrReserve);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);

    val bounced = bouncedDeFiCallback(
        fixture.defi,
        TonPayout {
            queryId: 1,
            amount: quote.tonReserve as coins,
        }.toCell(),
        quote.tonReserve as coins,
    );
    val bounceTrace = net.send(provider.address, bounced);
    expect(bounceTrace).toHaveSuccessfulTx({ to: fixture.defi.address, bounced: true });
    val claim = fixture.defi.tonPayoutClaim(1);
    expect(claim.beneficiary).toEqual(provider.address);
    expect(claim.status).toEqual(1);
    expect(claim.amount).toEqual(quote.tonReserve);


    val retried = fixture
        .defi
        .sendClaimTonPayout(
            provider.address,
            1,
            destination.address,
            { bounce: false, value: grams("0.1") },
        );
    expect(retried).toHaveSuccessfulTx<ClaimTonPayout>({ to: fixture.defi.address });
    expect(retried).toHaveSuccessfulTx<TonPayout>({
        from: fixture.defi.address,
        to: destination.address,
    });
    expect(fixture.defi.tonPayoutClaim(1).status).toEqual(2);

    expect(net.runGetMethod<JettonWalletData>(providerWallet, "get_wallet_data").balance).toEqual(
        providerQsrBalance,
    );
    expect(fixture.defi.poolInfo()).toEqual(poolAfterRemoval);
    expect(fixture.defi.lpBalance(provider.address)).toEqual(lpBefore - removeLp);
}

