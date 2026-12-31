import "@acton/build"
import "@acton/fmt"
import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarMaster"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarMaster.gen"

struct WalletFixture {
    address: address
    owner: Treasury
    master: Treasury
}

fun walletDeployment(
    owner: address,
    master: address,
    workchain: int8 = BASECHAIN,
): AutoDeployAddress {
    return {
        workchain,
        stateInit: { code: build("QuasarWallet"), data: quasarWalletInitData(owner, master) },
    };
}

fun setupWallet(initialBalance: coins, workchain: int8 = BASECHAIN): WalletFixture {
    val owner = testing.treasury("wallet-owner", workchain);
    val master = testing.treasury("wallet-master", BASECHAIN);
    val deployment = walletDeployment(owner.address, master.address, workchain);
    val walletAddress = deployment.calculateAddress();
    val deployed = net.send(
        master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: deployment,
            body: InternalTransfer {
                queryId: 1,
                amount: initialBalance,
                from: master.address,
                responseDestination: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(deployed).toHaveSuccessfulTx<InternalTransfer>({
        from: master.address,
        to: walletAddress,
    });
    expect(testing.isDeployed(walletAddress)).toEqual(true);
    return {
        address: walletAddress,
        owner,
        master,
    };
}

fun WalletFixture.walletData(self): JettonWalletData {
    return net.runGetMethod(self.address, "get_wallet_data");
}

fun transferMessage(
    wallet: WalletFixture,
    queryId: uint64,
    amount: coins,
    destination: address,
    responseDestination: address?,
    forwardTonAmount: coins = 0,
    attachedValue: coins = grams("0.2"),
): OutMessage {
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: attachedValue,
        dest: wallet.address,
        body: TokenTransfer {
            queryId,
            amount,
            destination,
            responseDestination,
            customPayload: null,
            forwardTonAmount,
            forwardPayload: beginCell()
                .storeUint(0, 32)
                .storeString("wallet test")
                .endCell()
                .beginParse(),
        },
    });
}

get fun `test wallet TEP-74: transfer delivers amount and charges 30bps additionally`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-transfer-recipient");
    val response = testing.treasury("wallet-transfer-response");
    val amount: coins = 1000;
    val fee: coins = 3;
    val recipientWallet = quasarWalletAddress(
        recipient.address,
        wallet.master.address,
        build("QuasarWallet"),
    );

    val txs = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            10,
            amount,
            recipient.address,
            response.address,
            grams("0.01"),
        ),
    );

    expect(txs).toHaveSuccessfulTx<TokenTransfer>({ from: wallet
            .owner
            .address, to: wallet.address });
    expect(txs).toHaveSuccessfulTx<FeeTransfer>({ from: wallet.address, to: wallet
            .master
            .address });
    expect(txs).toHaveSuccessfulTx<InternalTransfer>({ from: wallet.address, to: recipientWallet });
    expect(
        txs,
    ).toHaveSuccessfulTx<TokenNotification>({ from: recipientWallet, to: recipient.address });
    expect(txs).toHaveSuccessfulTx<TokenExcesses>({ to: response.address });
    expect(wallet.walletData().balance).toEqual(1000000 - amount - fee);
    expect(net.runGetMethod<JettonWalletData>(recipientWallet, "get_wallet_data").balance).toEqual(
        amount,
    );
}

get fun `test wallet TEP-74: returns every TON remaining after required transfer budgets`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-residual-recipient");
    val response = testing.treasury("wallet-residual-response");
    val amount: coins = 1000;
    val txs = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            14,
            amount,
            recipient.address,
            response.address,
            0,
            grams("0.08"),
        ),
    );

    expect(txs).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    expect(txs).toHaveSuccessfulTx<TokenExcesses>({
        from: wallet.address,
        to: response.address,
        value: grams("0.01"),
    });
    expect(wallet.walletData().balance).toEqual(1000000 - amount - 3);
}

get fun `test wallet TEP-74: owner and excesses authorization are enforced`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val outsider = testing.treasury("wallet-outsider");
    val recipient = testing.treasury("wallet-auth-recipient");
    val response = testing.treasury("wallet-auth-response");

    val unauthorized = net.send(
        outsider.address,
        transferMessage(wallet, 11, 1000, recipient.address, response.address),
    );
    expect(unauthorized).toHaveFailedTx<TokenTransfer>({
        from: outsider.address,
        to: wallet.address,
        exitCode: 107,
    });

    val cursor = testing.createTraceIterationCursor(
        wallet.owner.address,
        transferMessage(wallet, 12, 1000, recipient.address, response.address),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    cursor.close();

    val forgedExcess = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: wallet.address,
            body: TokenExcesses { queryId: 12 },
        }),
    );
    expect(forgedExcess).toHaveFailedTx<TokenExcesses>({
        from: outsider.address,
        to: wallet.address,
        exitCode: 106,
    });
}

get fun `test wallet TEP-74: recipient bounce restores principal without double-crediting master fee`() {
    testing.setNow(100);
    val initial: coins = 1000000;
    val amount: coins = 1000;
    val wallet = setupWallet(initial);
    val recipient = testing.treasury("wallet-bounce-recipient");
    val response = testing.treasury("wallet-bounce-response");
    val cursor = testing.createTraceIterationCursor(
        wallet.owner.address,
        transferMessage(wallet, 13, amount, recipient.address, response.address),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    cursor.close();
    expect(wallet.walletData().balance).toEqual(initial - amount - 3);

    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            InternalTransfer {
                queryId: 13,
                amount,
                from: wallet.owner.address,
                responseDestination: response.address,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val bounced = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.02"),
        dest: wallet.address,
        body: bouncedBody,
    }).bounced();
    val bounceTrace = net.send(recipient.address, bounced);

    expect(bounceTrace).toHaveSuccessfulTx({ to: wallet.address, bounced: true });
    expect(bounceTrace).toHaveSuccessfulTx<TokenExcesses>({ to: response.address });
    expect(wallet.walletData().balance).toEqual(initial - 3);
}

// Each boundary value lives in its own test: setupWallet derives treasuries
// deterministically, so a second wallet in one test would collide with the
// first deployment instead of creating a fresh one.
fun bandBalance(transferValue: coins, queryId: uint64, name: string): coins {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury(format("{}-recipient", name));
    val response = testing.treasury(format("{}-response", name));
    val tx = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            queryId,
            1000,
            recipient.address,
            response.address,
            0,
            transferValue,
        ),
    );
    expect(tx).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    return wallet.walletData().balance;
}

get fun `test wallet TEP-74: exact 70 mTON value leaves no excess dispatch`() {
    // At the floor the outgoing message budgets consume the whole value:
    // nothing may be returned, and no TokenExcesses may be produced.
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-floor-recipient");
    val response = testing.treasury("wallet-floor-response");
    val tx = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            21,
            1000,
            recipient.address,
            response.address,
            0,
            grams("0.07"),
        ),
    );
    expect(tx).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    expect(wallet.walletData().balance).toEqual(1000000 - 1000 - 3);
}

get fun `test wallet TEP-74: 80 mTON value refunds exactly 10 mTON residual`() {
    val txBalance = bandBalance(grams("0.08"), 22, "wallet-mid");
    expect(txBalance).toEqual(1000000 - 1000 - 3);
}

get fun `test wallet TEP-74: 80 mTON residual reaches the response destination`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-mid-recipient");
    val response = testing.treasury("wallet-mid-response");
    val tx = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            22,
            1000,
            recipient.address,
            response.address,
            0,
            grams("0.08"),
        ),
    );
    expect(tx).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    expect(tx).toHaveSuccessfulTx<TokenExcesses>({
        from: wallet.address,
        to: response.address,
        value: grams("0.01"),
    });
}

get fun `test wallet TEP-74: 90 mTON value refunds exactly 20 mTON residual`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-top-recipient");
    val response = testing.treasury("wallet-top-response");
    val tx = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            23,
            1000,
            recipient.address,
            response.address,
            0,
            grams("0.09"),
        ),
    );
    expect(tx).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    expect(tx).toHaveSuccessfulTx<TokenExcesses>({
        from: wallet.address,
        to: response.address,
        value: grams("0.02"),
    });
    expect(wallet.walletData().balance).toEqual(1000000 - 1000 - 3);
}

get fun `test wallet TEP-74: above-band value refunds the full residual`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-over-recipient");
    val response = testing.treasury("wallet-over-response");
    val tx = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            24,
            1000,
            recipient.address,
            response.address,
            0,
            grams("0.1"),
        ),
    );
    expect(tx).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    expect(tx).toHaveSuccessfulTx<TokenExcesses>({
        from: wallet.address,
        to: response.address,
        value: grams("0.03"),
    });
    expect(wallet.walletData().balance).toEqual(1000000 - 1000 - 3);
}

get fun `test wallet TEP-74: transfer below the 70 mTON floor is rejected`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-underfloor-recipient");
    val underfunded = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            31,
            1000,
            recipient.address,
            null,
            0,
            grams("0.0699"),
        ),
    );
    expect(underfunded).toHaveFailedTx<TokenTransfer>({ to: wallet.address, exitCode: 115 });
    expect(wallet.walletData().balance).toEqual(1000000);
}

get fun `test wallet TEP-74: null response destination skips the excess dispatch`() {
    testing.setNow(100);
    // A transfer inside the band with a null response destination must succeed
    // without any excess dispatch: the residual path is skipped entirely.
    val wallet = setupWallet(1000000);
    val recipient = testing.treasury("wallet-noresponse-recipient");
    val accepted = net.send(
        wallet.owner.address,
        transferMessage(
            wallet,
            32,
            1000,
            recipient.address,
            null,
            0,
            grams("0.08"),
        ),
    );
    expect(accepted).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    expect(wallet.walletData().balance).toEqual(1000000 - 1000 - 3);
}

get fun `test wallet TEP-74: burn sends notification and master excesses clear pending response`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val response = testing.treasury("wallet-burn-response");
    val burn = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: TokenBurn {
                queryId: 20,
                amount: 400,
                responseDestination: response.address,
                customPayload: null,
            },
        }),
    );
    expect(burn).toHaveSuccessfulTx<TokenBurn>({ from: wallet.owner.address, to: wallet.address });
    expect(burn).toHaveSuccessfulTx<BurnNotification>({ from: wallet.address, to: wallet
            .master
            .address });
    expect(wallet.walletData().balance).toEqual(999600);

    val masterExcess = net.send(
        wallet.master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: wallet.address,
            body: TokenExcesses { queryId: 20 },
        }),
    );
    expect(masterExcess).toHaveSuccessfulTx<TokenExcesses>({
        from: wallet.master.address,
        to: wallet.address,
    });
    expect(masterExcess).toHaveSuccessfulTx<TokenExcesses>({ to: response.address });
}

get fun `test wallet policy: tx cap, holder cap and cooldown match Tact constants`() {
    testing.setNow(100);
    val wallet = setupWallet(QUASAR_MAX_TX_AMOUNT + 2);
    val recipient = testing.treasury("wallet-policy-recipient");
    val response = testing.treasury("wallet-policy-response");

    val tooLarge = net.send(
        wallet.owner.address,
        transferMessage(wallet, 30, QUASAR_MAX_TX_AMOUNT + 1, recipient.address, response.address),
    );
    expect(tooLarge).toHaveFailedTx<TokenTransfer>({ to: wallet.address, exitCode: 111 });

    val first = net.send(
        wallet.owner.address,
        transferMessage(wallet, 31, 1000, recipient.address, response.address),
    );
    expect(first).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    val cooldown = net.send(
        wallet.owner.address,
        transferMessage(wallet, 32, 1000, recipient.address, response.address),
    );
    expect(cooldown).toHaveFailedTx<TokenTransfer>({ to: wallet.address, exitCode: 110 });

    val target = setupWallet(QUASAR_MAX_WALLET_AMOUNT - 1);
    val sourceOwner = testing.treasury("wallet-holder-source");
    val sourceWallet = quasarWalletAddress(
        sourceOwner.address,
        target.master.address,
        build("QuasarWallet"),
    );
    val holderCap = net.send(
        sourceWallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: target.address,
            body: InternalTransfer {
                queryId: 33,
                amount: 2,
                from: sourceOwner.address,
                responseDestination: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(holderCap).toHaveFailedTx<InternalTransfer>({ to: target.address, exitCode: 102 });
}

get fun `test wallet TEP-74: burn bounce restores balance and returns excesses`() {
    testing.setNow(100);
    val initial: coins = 1000000;
    val wallet = setupWallet(initial);
    val response = testing.treasury("wallet-burn-bounce-response");
    val cursor = testing.createTraceIterationCursor(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: TokenBurn {
                queryId: 40,
                amount: 400,
                responseDestination: response.address,
                customPayload: null,
            },
        }),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<TokenBurn>({ to: wallet.address });
    cursor.close();
    expect(wallet.walletData().balance).toEqual(initial - 400);

    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            BurnNotification {
                queryId: 40,
                amount: 400,
                sender: wallet.owner.address,
                responseDestination: response.address,
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val bounced = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.1"),
        dest: wallet.address,
        body: bouncedBody,
    }).bounced();
    val bounceTrace = net.send(wallet.master.address, bounced);

    expect(bounceTrace).toHaveSuccessfulTx({ to: wallet.address, bounced: true });
    expect(bounceTrace).toHaveSuccessfulTx<TokenExcesses>({ to: response.address });
    expect(wallet.walletData().balance).toEqual(initial);
}

get fun `test wallet pool payout: bounced claim keeps escrow and retry delivers once`() {
    testing.setNow(100);
    val wallet = setupWallet(1000);
    val beneficiary = testing.treasury("wallet-pool-payout-rejected-recipient");
    val fallback = testing.treasury("wallet-pool-payout-fallback");
    val beneficiaryDeployment = walletDeployment(
        beneficiary.address,
        wallet.master.address,
    );
    val fallbackDeployment = walletDeployment(fallback.address, wallet.master.address);

    // The beneficiary is already at the holder cap, so every claim that targets
    // it must bounce. The escrow has to survive that bounce untouched.
    val fundBeneficiary = net.send(
        wallet.master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: beneficiaryDeployment,
            body: InternalTransfer {
                queryId: 50,
                amount: QUASAR_MAX_WALLET_AMOUNT - 1,
                from: beneficiary.address,
                responseDestination: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(fundBeneficiary).toHaveSuccessfulTx<InternalTransfer>({
        from: wallet.master.address,
        to: beneficiaryDeployment.calculateAddress(),
    });

    val before = wallet.walletData().balance;
    val payout = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: PoolPayout {
                queryId: 50,
                amount: 2,
                destination: beneficiary.address,
                responseDestination: wallet.owner.address,
            },
        }),
    );
    expect(payout).toHaveSuccessfulTx<PoolPayout>({ to: wallet.address });
    expect(payout).toHaveSuccessfulTx<PayoutEscrowed>({
        from: wallet.address,
        to: wallet.owner.address,
    });
    expect(wallet.walletData().balance).toEqual(before - 2);

    val failedClaim = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: wallet.address,
            body: ClaimPoolPayout {
                queryId: 50,
                destination: beneficiary.address,
            },
        }),
    );
    expect(failedClaim).toHaveSuccessfulTx<ClaimPoolPayout>({ to: wallet.address });
    expect(failedClaim).toHaveFailedTx<InternalTransfer>({
        to: beneficiaryDeployment.calculateAddress(),
        exitCode: 102,
    });
    expect(failedClaim).toHaveSuccessfulTx<PayoutFailed>({
        from: wallet.address,
        to: beneficiary.address,
    });
    // The escrow stays on the ledger: the bounce must not double-credit it.
    expect(wallet.walletData().balance).toEqual(before - 2);

    val probe = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.05"),
            dest: wallet.address,
            body: QueryPoolPayout { queryId: 50 },
        }),
    );
    expect(probe).toHaveSuccessfulTx<PoolPayoutState>({
        from: wallet.address,
        to: wallet.owner.address,
        body: PoolPayoutState {
            queryId: 50,
            amount: 2,
            beneficiary: beneficiary.address,
            state: 1,
        }.toCell(),
    });

    // The beneficiary may redirect a retry to a healthy destination.
    val retry = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: wallet.address,
            body: ClaimPoolPayout {
                queryId: 50,
                destination: fallback.address,
            },
        }),
    );
    expect(retry).toHaveSuccessfulTx<ClaimPoolPayout>({ to: wallet.address });
    expect(retry).toHaveSuccessfulTx<InternalTransfer>({
        to: fallbackDeployment.calculateAddress(),
    });
    expect(retry).toHaveSuccessfulTx<TokenExcesses>({ to: wallet.address });
    expect(retry).toHaveSuccessfulTx<PayoutDelivered>({
        from: wallet.address,
        to: beneficiary.address,
        body: PayoutDelivered {
            queryId: 50,
            amount: 2,
            destination: fallback.address,
        }.toCell(),
    });
    val fallbackData: JettonWalletData = net.runGetMethod(
        fallbackDeployment.calculateAddress(),
        "get_wallet_data",
    );
    expect(fallbackData.balance).toEqual(2);
    expect(wallet.walletData().balance).toEqual(before - 2);

    // The escrow is closed, so a replayed claim is rejected.
    val replay = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: wallet.address,
            body: ClaimPoolPayout {
                queryId: 50,
                destination: fallback.address,
            },
        }),
    );
    expect(replay).toHaveFailedTx<ClaimPoolPayout>({
        to: wallet.address,
        exitCode: 117,
    });
}

struct MasterBackedWalletFixture {
    address: address
    owner: Treasury
    master: QuasarMaster
}

fun setupMasterBackedWallet(initialBalance: coins): MasterBackedWalletFixture {
    val owner = testing.treasury("wallet-master-backed-owner");
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/wallet-test.json")
        .endCell();
    var masterStorage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    masterStorage.core.totalSupply = initialBalance;
    val master = QuasarMaster.fromStorage(masterStorage);
    val deployed = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployed).toHaveSuccessfulDeploy({ to: master.address });

    val deployment = walletDeployment(owner.address, master.address);
    val funded = net.send(
        master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: deployment,
            body: InternalTransfer {
                queryId: 1,
                amount: initialBalance,
                from: master.address,
                responseDestination: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(funded).toHaveSuccessfulTx<InternalTransfer>({ to: walletDeployment(
            owner.address,
            master.address,
        ).calculateAddress() });

    val walletAddress = quasarWalletAddress(
        owner.address,
        master.address,
        quasarWalletCompiledCode(),
    );
    expect(net.runGetMethod<JettonWalletData>(walletAddress, "get_wallet_data").balance).toEqual(
        initialBalance,
    );
    return {
        address: walletAddress,
        owner,
        master,
    };
}

fun MasterBackedWalletFixture.walletData(self): JettonWalletData {
    return net.runGetMethod(self.address, "get_wallet_data");
}

fun protocolBounce(destination: address, originalBody: cell): OutMessage {
    var original = originalBody.beginParse();
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(original.loadBits(224))
        .endCell();
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.02"),
        dest: destination,
        body: bouncedBody,
    }).bounced();
}

get fun `test wallet bounce: FeeTransfer bounce restores only fee and clears pending query`() {
    testing.setNow(100);
    val initial: coins = 1000000;
    val amount: coins = 1000;
    val fee: coins = 3;
    val wallet = setupMasterBackedWallet(initial);
    val recipient = testing.treasury("wallet-fee-bounce-recipient");
    val response = testing.treasury("wallet-fee-bounce-response");
    val transfer = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.2"),
        dest: wallet.address,
        body: TokenTransfer {
            queryId: 60,
            amount,
            destination: recipient.address,
            responseDestination: response.address,
            customPayload: null,
            forwardTonAmount: 0,
            forwardPayload: createEmptySlice(),
        },
    });
    val cursor = testing.createTraceIterationCursor(wallet.owner.address, transfer);
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    cursor.close();
    expect(wallet.walletData().balance).toEqual(initial - amount - fee);
    expect(net.runGetMethod<int>(wallet.master.address, "get_reserve_balance")).toEqual(0);

    val bouncedFee = protocolBounce(
        wallet.address,
        FeeTransfer {
            queryId: 60,
            amount: fee,
            originalSender: wallet.owner.address,
            originalReceiver: recipient.address,
        }.toCell(),
    );
    val bounceTrace = net.send(wallet.master.address, bouncedFee);
    expect(bounceTrace).toHaveSuccessfulTx({ to: wallet.address, bounced: true });
    expect(wallet.walletData().balance).toEqual(initial - amount);
    expect(net.runGetMethod<int>(wallet.master.address, "get_reserve_balance")).toEqual(0);

    testing.setNow(105);
    val reusedQuery = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: TokenTransfer {
                queryId: 60,
                amount: 2000,
                destination: recipient.address,
                responseDestination: response.address,
                customPayload: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(reusedQuery).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
}

get fun `test wallet T-24: accepted master fee is not credited again after recipient bounce`() {
    testing.setNow(100);
    val initial: coins = 1000000;
    val amount: coins = 1000;
    val fee: coins = 3;
    val retainedMasterFee: coins = fee - (fee * 50 / 100);
    val wallet = setupMasterBackedWallet(initial);
    val recipient = testing.treasury("wallet-t24-recipient");
    val response = testing.treasury("wallet-t24-response");
    val transfer = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.2"),
        dest: wallet.address,
        body: TokenTransfer {
            queryId: 61,
            amount,
            destination: recipient.address,
            responseDestination: response.address,
            customPayload: null,
            forwardTonAmount: 0,
            forwardPayload: createEmptySlice(),
        },
    });
    val cursor = testing.createTraceIterationCursor(wallet.owner.address, transfer);
    val feeLeg = cursor.executeTill<FeeTransfer>({ to: wallet.master.address });
    expect(feeLeg).toHaveSuccessfulTx<FeeTransfer>({
        from: wallet.address,
        to: wallet.master.address,
    });
    cursor.close();
    expect(wallet.walletData().balance).toEqual(initial - amount - fee);
    expect(net.runGetMethod<int>(wallet.master.address, "get_reserve_balance")).toEqual(
        retainedMasterFee,
    );

    val confirmation = net.send(
        wallet.master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.005"),
            dest: wallet.address,
            body: TransferConfirmed { queryId: 61 },
        }),
    );
    expect(confirmation).toHaveSuccessfulTx<TransferConfirmed>({
        from: wallet.master.address,
        to: wallet.address,
    });
    expect(wallet.walletData().balance).toEqual(initial - amount - fee);

    val recipientWallet = quasarWalletAddress(
        recipient.address,
        wallet.master.address,
        quasarWalletCompiledCode(),
    );
    val bouncedRecipientLeg = protocolBounce(
        wallet.address,
        InternalTransfer {
            queryId: 61,
            amount,
            from: wallet.owner.address,
            responseDestination: response.address,
            forwardTonAmount: 0,
            forwardPayload: createEmptySlice(),
        }.toCell(),
    );
    val bounceTrace = net.send(recipientWallet, bouncedRecipientLeg);
    expect(bounceTrace).toHaveSuccessfulTx({ to: wallet.address, bounced: true });
    expect(wallet.walletData().balance).toEqual(initial - fee);
    expect(net.runGetMethod<int>(wallet.master.address, "get_reserve_balance")).toEqual(
        retainedMasterFee,
    );

    val delayedConfirmation = net.send(
        wallet.master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.005"),
            dest: wallet.address,
            body: TransferConfirmed { queryId: 61 },
        }),
    );
    expect(delayedConfirmation).toHaveSuccessfulTx<TransferConfirmed>({ to: wallet.address });
    expect(wallet.walletData().balance).toEqual(initial - fee);

    testing.setNow(105);
    val reusedQuery = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: TokenTransfer {
                queryId: 61,
                amount: 2000,
                destination: recipient.address,
                responseDestination: response.address,
                customPayload: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(reusedQuery).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
}

get fun `test wallet T-24: recipient bounce before fee acceptance keeps principal and fee ledgers consistent`() {
    testing.setNow(100);
    val initial: coins = 1000000;
    val amount: coins = 1000;
    val fee: coins = 3;
    val retainedMasterFee: coins = fee - (fee * 50 / 100);
    val wallet = setupMasterBackedWallet(initial);
    val recipient = testing.treasury("wallet-t24-reverse-recipient");
    val response = testing.treasury("wallet-t24-reverse-response");
    val transfer = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.2"),
        dest: wallet.address,
        body: TokenTransfer {
            queryId: 63,
            amount,
            destination: recipient.address,
            responseDestination: response.address,
            customPayload: null,
            forwardTonAmount: 0,
            forwardPayload: createEmptySlice(),
        },
    });
    val cursor = testing.createTraceIterationCursor(wallet.owner.address, transfer);
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<TokenTransfer>({ to: wallet.address });
    cursor.close();

    val recipientWallet = quasarWalletAddress(
        recipient.address,
        wallet.master.address,
        quasarWalletCompiledCode(),
    );
    val bouncedRecipientLeg = protocolBounce(
        wallet.address,
        InternalTransfer {
            queryId: 63,
            amount,
            from: wallet.owner.address,
            responseDestination: response.address,
            forwardTonAmount: 0,
            forwardPayload: createEmptySlice(),
        }.toCell(),
    );
    val bounceTrace = net.send(recipientWallet, bouncedRecipientLeg);
    expect(bounceTrace).toHaveSuccessfulTx({ to: wallet.address, bounced: true });
    expect(wallet.walletData().balance).toEqual(initial - fee);
    expect(net.runGetMethod<int>(wallet.master.address, "get_reserve_balance")).toEqual(0);

    val feeCursor = testing.createTraceIterationCursor(
        wallet.address,
        createMessage({
            bounce: BounceMode.Only256BitsOfBody,
            value: grams("0.05"),
            dest: wallet.master.address,
            body: FeeTransfer {
                queryId: 63,
                amount: fee,
                originalSender: wallet.owner.address,
                originalReceiver: recipient.address,
            },
        }),
    );
    val acceptedFee = feeCursor.executeTill<FeeTransfer>({ to: wallet.master.address });
    expect(acceptedFee).toHaveSuccessfulTx<FeeTransfer>({
        from: wallet.address,
        to: wallet.master.address,
    });
    expect(wallet.walletData().balance).toEqual(initial - fee);
    expect(net.runGetMethod<int>(wallet.master.address, "get_reserve_balance")).toEqual(
        retainedMasterFee,
    );
    feeCursor.close();

    val confirmation = net.send(
        wallet.master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.005"),
            dest: wallet.address,
            body: TransferConfirmed { queryId: 63 },
        }),
    );
    expect(confirmation).toHaveSuccessfulTx<TransferConfirmed>({
        from: wallet.master.address,
        to: wallet.address,
    });
    expect(wallet.walletData().balance).toEqual(initial - fee);
}

get fun `test wallet TEP-74: forwardPayload forwards the maximum four refs unchanged`() {
    testing.setNow(100);
    val initial: coins = 1000000;
    val amount: coins = 1000;
    val wallet = setupWallet(initial);
    val recipient = testing.treasury("wallet-four-ref-recipient");
    val response = testing.treasury("wallet-four-ref-response");
    val recipientWallet = quasarWalletAddress(
        recipient.address,
        wallet.master.address,
        build("QuasarWallet"),
    );
    val forwardPayload = beginCell()
        .storeUint(0xdecafbad, 32)
        .storeRef(beginCell().storeUint(1, 8).endCell())
        .storeRef(beginCell().storeUint(2, 8).endCell())
        .storeRef(beginCell().storeUint(3, 8).endCell())
        .storeRef(beginCell().storeUint(4, 8).endCell())
        .endCell();
    val txs = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: TokenTransfer {
                queryId: 62,
                amount,
                destination: recipient.address,
                responseDestination: response.address,
                customPayload: null,
                forwardTonAmount: grams("0.01"),
                forwardPayload: forwardPayload.beginParse(),
            },
        }),
    );
    val expectedNotification = TokenNotification {
        queryId: 62,
        amount,
        from: wallet.owner.address,
        forwardPayload: forwardPayload.beginParse(),
    }.toCell();
    expect(txs).toHaveSuccessfulTx<TokenNotification>({
        from: recipientWallet,
        to: recipient.address,
        body: expectedNotification,
    });
    expect(wallet.walletData().balance).toEqual(initial - amount - 3);
    expect(net.runGetMethod<JettonWalletData>(recipientWallet, "get_wallet_data").balance).toEqual(
        amount,
    );
}

get fun `test wallet pool payout: only the beneficiary may redirect a claim`() {
    testing.setNow(100);
    val wallet = setupWallet(1000);
    val beneficiary = testing.treasury("wallet-claim-auth-beneficiary");
    val outsider = testing.treasury("wallet-claim-auth-outsider");

    val payout = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: PoolPayout {
                queryId: 60,
                amount: 5,
                destination: beneficiary.address,
                responseDestination: wallet.owner.address,
            },
        }),
    );
    expect(payout).toHaveSuccessfulTx<PayoutEscrowed>({
        from: wallet.address,
        to: wallet.owner.address,
    });

    val underfunded = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.01"),
            dest: wallet.address,
            body: ClaimPoolPayout {
                queryId: 60,
                destination: beneficiary.address,
            },
        }),
    );
    expect(underfunded).toHaveFailedTx<ClaimPoolPayout>({
        to: wallet.address,
        exitCode: 120,
    });

    val forged = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: wallet.address,
            body: ClaimPoolPayout {
                queryId: 60,
                destination: outsider.address,
            },
        }),
    );
    expect(forged).toHaveFailedTx<ClaimPoolPayout>({
        to: wallet.address,
        exitCode: 121,
    });

    val delivered = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: wallet.address,
            body: ClaimPoolPayout {
                queryId: 60,
                destination: beneficiary.address,
            },
        }),
    );
    expect(delivered).toHaveSuccessfulTx<ClaimPoolPayout>({ to: wallet.address });
    expect(delivered).toHaveSuccessfulTx<PayoutDelivered>({
        from: wallet.address,
        to: beneficiary.address,
    });
}

get fun `test wallet burn confirmation: only master can clear pending burn response once`() {
    testing.setNow(100);
    val wallet = setupWallet(1000000);
    val response = testing.treasury("wallet-burn-confirmed-response");
    val outsider = testing.treasury("wallet-burn-confirmed-outsider");
    val queryId: uint64 = 91;

    val burn = net.send(
        wallet.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: wallet.address,
            body: TokenBurn {
                queryId,
                amount: 400,
                responseDestination: response.address,
                customPayload: null,
            },
        }),
    );
    expect(burn).toHaveSuccessfulTx<TokenBurn>({ from: wallet.owner.address, to: wallet.address });
    expect(burn).toHaveSuccessfulTx<BurnNotification>({
        from: wallet.address,
        to: wallet.master.address,
    });
    expect(wallet.walletData().balance).toEqual(999600);

    val forged = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: wallet.address,
            body: BurnConfirmed { queryId },
        }),
    );
    expect(forged).toHaveFailedTx<BurnConfirmed>({
        from: outsider.address,
        to: wallet.address,
        exitCode: 103,
    });
    // The forged confirmation must not consume the pending response or restore
    // the burned balance.
    expect(wallet.walletData().balance).toEqual(999600);

    val confirmed = net.send(
        wallet.master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: wallet.address,
            body: BurnConfirmed { queryId },
        }),
    );
    expect(confirmed).toHaveSuccessfulTx<BurnConfirmed>({
        from: wallet.master.address,
        to: wallet.address,
    });

    val replayed = net.send(
        wallet.master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: wallet.address,
            body: BurnConfirmed { queryId },
        }),
    );
    expect(replayed).toHaveFailedTx<BurnConfirmed>({
        from: wallet.master.address,
        to: wallet.address,
        exitCode: 104,
    });
    expect(wallet.walletData().balance).toEqual(999600);
}
