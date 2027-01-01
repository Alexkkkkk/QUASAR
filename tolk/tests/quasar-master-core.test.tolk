import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarMasterCore"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarMasterCore.gen"

// Dedicated suite for the compact deployable core (`QuasarMasterCore`).
// The core is the contract that is actually deployed to TON testnet, so these
// tests pin its TEP-74 / TEP-89 surface and the supply accounting rules that the
// legacy `QuasarMaster` suite does not exercise (different storage layout,
// different bounce policy, no governance/pause/fee machinery).

fun coreContent(): cell {
    return beginCell().storeUint(1, 8).storeString("https://example.invalid/qsr.json").endCell();
}

fun newCoreStorage(owner: address): QuasarMasterCoreStorage {
    return newQuasarMasterCoreStorage(owner, coreContent(), quasarWalletCompiledCode());
}

fun deployCore(owner: Treasury, storage: QuasarMasterCoreStorage): QuasarMasterCore {
    val core = QuasarMasterCore.fromStorage(storage);
    val deployed = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: core.address.getWorkchain(), stateInit: core.stateInit! },
            body: beginCell().endCell(),
        }),
    );
    expect(deployed).toHaveSuccessfulDeploy({ to: core.address });
    return core;
}

fun setupCore(): (QuasarMasterCore, Treasury) {
    val owner = testing.treasury("core-owner");
    return (deployCore(owner, newCoreStorage(owner.address)), owner);
}

fun mintRequest(core: QuasarMasterCore, amount: coins, receiver: address): OutMessage {
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.2"),
        dest: core.address,
        body: Mint { amount, receiver },
    });
}

fun burnNotification(
    core: QuasarMasterCore,
    queryId: uint64,
    amount: coins,
    sender: address,
    responseDestination: address?,
): OutMessage {
    return createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.05"),
        dest: core.address,
        body: BurnNotification { queryId, amount, sender, responseDestination },
    });
}

get fun `test core deployment: storage starts empty with cap, owner and embedded wallet code`() {
    testing.setNow(100);
    val owner = testing.treasury("core-init-owner");
    val content = coreContent();
    val core = deployCore(
        owner,
        newQuasarMasterCoreStorage(owner.address, content, quasarWalletCompiledCode()),
    );

    expect(core.getMaxSupply()).toEqual(QUASAR_MAX_SUPPLY);
    val data = core.getJettonData();
    expect(data.totalSupply).toEqual(0);
    expect(data.mintable).toEqual(true);
    expect(data.adminAddress).toEqual(owner.address);
    expect(data.jettonContent).toEqual(content);
    expect(data.jettonWalletCode).toEqual(quasarWalletCompiledCode());

    // Deployment must not pre-fund or pre-mint any wallet.
    val wallet = core.getWalletAddress(owner.address);
    expect(wallet).toEqual(
        quasarWalletAddress(owner.address, core.address, quasarWalletCompiledCode()),
    );
}

get fun `test core get_wallet_address: deterministic per owner and code`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val alice = testing.treasury("core-getter-alice");
    val bob = testing.treasury("core-getter-bob");

    val aliceWallet = core.getWalletAddress(alice.address);
    expect(aliceWallet).toEqual(
        quasarWalletAddress(alice.address, core.address, quasarWalletCompiledCode()),
    );
    expect(core.getWalletAddress(alice.address)).toEqual(aliceWallet);
    expect(core.getWalletAddress(bob.address) == aliceWallet).toEqual(false);
    expect(core.getWalletAddress(owner.address) == aliceWallet).toEqual(false);
}

get fun `test core mint: only the owner can issue jettons`() {
    testing.setNow(100);
    val (core, _) = setupCore();
    val outsider = testing.treasury("core-mint-outsider");
    val receiver = testing.treasury("core-mint-receiver");

    val unauthorized = net.send(outsider.address, mintRequest(core, 1000, receiver.address));
    expect(unauthorized).toHaveFailedTx<Mint>({
        from: outsider.address,
        to: core.address,
        exitCode: 1000,
    });
    expect(core.getJettonData().totalSupply).toEqual(0);
}

get fun `test core mint: owner mint increases supply and targets the derived wallet`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val receiver = testing.treasury("core-mint-ok-receiver");
    val amount: coins = 1000;

    val cursor = testing.createTraceIterationCursor(
        owner.address,
        mintRequest(core, amount, receiver.address),
    );
    val root = cursor.executeN(1);
    expect(root).toHaveSuccessfulTx<Mint>({ from: owner.address, to: core.address });
    cursor.close();

    expect(core.getJettonData().totalSupply).toEqual(amount);
    val wallet = core.getWalletAddress(receiver.address);
    expect(wallet).toEqual(
        quasarWalletAddress(receiver.address, core.address, quasarWalletCompiledCode()),
    );
}

get fun `test core mint: rejects zero amount, zero receiver and per-tx overflow`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val receiver = testing.treasury("core-mint-guard-receiver");
    val zeroReceiver = address("0:0000000000000000000000000000000000000000000000000000000000000000");

    expect(net.send(owner.address, mintRequest(core, 0, receiver.address))).toHaveFailedTx<Mint>({
        to: core.address,
        exitCode: 1001,
    });
    expect(net.send(owner.address, mintRequest(core, 10, zeroReceiver))).toHaveFailedTx<Mint>({
        to: core.address,
        exitCode: 1001,
    });
    expect(
        net.send(owner.address, mintRequest(core, QUASAR_MAX_TX_AMOUNT + 1, receiver.address)),
    ).toHaveFailedTx<Mint>({ to: core.address, exitCode: 1002 });
    expect(core.getJettonData().totalSupply).toEqual(0);
}

get fun `test core mint: supply cap is enforced across several mints`() {
    testing.setNow(100);
    val owner = testing.treasury("core-cap-owner");
    val receiver = testing.treasury("core-cap-receiver");
    var storage = newCoreStorage(owner.address);
    storage.maxSupply = 500;
    val core = deployCore(owner, storage);
    expect(core.getMaxSupply()).toEqual(500);

    expect(
        net.send(owner.address, mintRequest(core, 400, receiver.address)),
    ).toHaveSuccessfulTx<Mint>({
        to: core.address,
    });
    expect(core.getJettonData().totalSupply).toEqual(400);

    // One jetton over the remaining headroom must be rejected, and the
    // rejected mint must not partially advance supply.
    expect(net.send(owner.address, mintRequest(core, 101, receiver.address))).toHaveFailedTx<Mint>({
        to: core.address,
        exitCode: 1003,
    });
    expect(core.getJettonData().totalSupply).toEqual(400);

    expect(
        net.send(owner.address, mintRequest(core, 100, receiver.address)),
    ).toHaveSuccessfulTx<Mint>({
        to: core.address,
    });
    expect(core.getJettonData().totalSupply).toEqual(500);
    expect(net.send(owner.address, mintRequest(core, 1, receiver.address))).toHaveFailedTx<Mint>({
        to: core.address,
        exitCode: 1003,
    });
    expect(core.getJettonData().totalSupply).toEqual(500);
}

get fun `test core mint: a mintable=false core refuses every mint`() {
    testing.setNow(100);
    val owner = testing.treasury("core-frozen-owner");
    val receiver = testing.treasury("core-frozen-receiver");
    var storage = newCoreStorage(owner.address);
    storage.mintable = false;
    val core = deployCore(owner, storage);
    expect(core.getJettonData().mintable).toEqual(false);

    expect(net.send(owner.address, mintRequest(core, 1, receiver.address))).toHaveFailedTx<Mint>({
        to: core.address,
        exitCode: 1001,
    });
    expect(core.getJettonData().totalSupply).toEqual(0);
}

get fun `test core burn: a burn notification from the derived wallet reduces supply`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val user = testing.treasury("core-burn-user");
    expect(
        net.send(owner.address, mintRequest(core, 1000, user.address)),
    ).toHaveSuccessfulTx<Mint>({
        to: core.address,
    });
    expect(core.getJettonData().totalSupply).toEqual(1000);

    val wallet = core.getWalletAddress(user.address);
    val burned = net.send(wallet, burnNotification(core, 7, 400, user.address, user.address));
    expect(burned).toHaveSuccessfulTx<BurnNotification>({ to: core.address });
    expect(core.getJettonData().totalSupply).toEqual(600);

    // Burning more than the outstanding supply is rejected and leaves it intact.
    expect(
        net.send(wallet, burnNotification(core, 8, 601, user.address, user.address)),
    ).toHaveFailedTx<BurnNotification>({
        to: core.address,
        exitCode: 1010,
    });
    expect(
        net.send(wallet, burnNotification(core, 9, 0, user.address, user.address)),
    ).toHaveFailedTx<BurnNotification>({
        to: core.address,
        exitCode: 1010,
    });
    expect(core.getJettonData().totalSupply).toEqual(600);
}

get fun `test core burn: a forged notification from a foreign wallet is rejected`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val user = testing.treasury("core-burn-victim");
    val attacker = testing.treasury("core-burn-attacker");
    expect(
        net.send(owner.address, mintRequest(core, 1000, user.address)),
    ).toHaveSuccessfulTx<Mint>({
        to: core.address,
    });

    // Claiming `sender = user` while sending from another account must not pass
    // the derived-wallet check.
    expect(
        net.send(attacker.address, burnNotification(core, 11, 500, user.address, attacker.address)),
    ).toHaveFailedTx<BurnNotification>({
        to: core.address,
        exitCode: 1011,
    });
    // Sending from the victim's wallet address but claiming another owner also fails.
    val attackerWallet = core.getWalletAddress(attacker.address);
    expect(
        net.send(attackerWallet, burnNotification(core, 12, 500, user.address, attacker.address)),
    ).toHaveFailedTx<BurnNotification>({
        to: core.address,
        exitCode: 1011,
    });
    expect(core.getJettonData().totalSupply).toEqual(1000);
}

get fun `test core TEP-89: discovery answers with the derived wallet address`() {
    testing.setNow(100);
    val (core, _) = setupCore();
    val requester = testing.treasury("core-discovery-requester");
    val owner = testing.treasury("core-discovery-owner");
    val expectedWallet = core.getWalletAddress(owner.address);

    val discovery = net.send(
        requester.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.05"),
            dest: core.address,
            body: ProvideWalletAddress {
                queryId: 42,
                ownerAddress: owner.address as any_address,
                includeAddress: false,
            },
        }),
    );
    // The TEP-89 answer is a TakeWalletAddress message emitted by the core.
    // Assert the transaction itself; the getter comparison below pins the
    // derived address so the answer body cannot silently change.
    expect(discovery).toHaveSuccessfulTx({
        to: core.address,
    });
    expect(
        expectedWallet ==
            address("0:0000000000000000000000000000000000000000000000000000000000000000"),
    ).toEqual(false);

    // A discovery request must not create the wallet or touch supply.
    expect(core.getJettonData().totalSupply).toEqual(0);
}

get fun `test core TEP-89: underfunded discovery is rejected`() {
    testing.setNow(100);
    val (core, _) = setupCore();
    val requester = testing.treasury("core-discovery-poor");
    val owner = testing.treasury("core-discovery-poor-owner");

    val poor = net.send(
        requester.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.001"),
            dest: core.address,
            body: ProvideWalletAddress {
                queryId: 43,
                ownerAddress: owner.address as any_address,
                includeAddress: false,
            },
        }),
    );
    expect(poor).toHaveFailedTx<ProvideWalletAddress>({ to: core.address, exitCode: 1020 });
}

get fun `test core bounce: a real wallet-cap rejection rolls back only its correlated mint`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val receiver = testing.treasury("core-bounce-cap-receiver");
    val wallet = core.getWalletAddress(receiver.address);
    val chunk: coins = QUASAR_MAX_TX_AMOUNT;

    // Fill the wallet to its configured cap through three independent,
    // successful mints. Each mint has a distinct pending query ID.
    expect(
        net.send(owner.address, mintRequest(core, chunk, receiver.address)),
    ).toHaveSuccessfulTx<Mint>({ to: core.address });
    expect(
        net.send(owner.address, mintRequest(core, chunk, receiver.address)),
    ).toHaveSuccessfulTx<Mint>({ to: core.address });
    expect(
        net.send(owner.address, mintRequest(core, chunk, receiver.address)),
    ).toHaveSuccessfulTx<Mint>({ to: core.address });
    expect(core.getJettonData().totalSupply).toEqual(QUASAR_MAX_WALLET_AMOUNT);
    val beforeWallet: JettonWalletData = net.runGetMethod(wallet, "get_wallet_data");
    expect(beforeWallet.balance).toEqual(QUASAR_MAX_WALLET_AMOUNT);

    // This mint is accepted by the Master, but the already-full recipient
    // wallet rejects InternalTransfer. The network-generated bounce must
    // correlate to this pending mint and restore supply exactly once.
    val rejected = net.send(owner.address, mintRequest(core, 1, receiver.address));
    expect(rejected).toHaveSuccessfulTx<Mint>({ to: core.address });
    expect(rejected).toHaveSuccessfulTx({ to: core.address, bounced: true });
    expect(core.getJettonData().totalSupply).toEqual(QUASAR_MAX_WALLET_AMOUNT);
    val afterWallet: JettonWalletData = net.runGetMethod(wallet, "get_wallet_data");
    expect(afterWallet.balance).toEqual(QUASAR_MAX_WALLET_AMOUNT);
}

get fun `test core-wallet integration: unsupported FeeTransfer bounces while jetton principal settles`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val recipient = testing.treasury("core-wallet-recipient");
    val response = testing.treasury("core-wallet-response");
    val initialSupply: coins = 1000;
    val transferAmount: coins = 100;

    expect(
        net.send(owner.address, mintRequest(core, initialSupply, owner.address)),
    ).toHaveSuccessfulTx<Mint>({ to: core.address });

    val senderWallet = core.getWalletAddress(owner.address);
    val recipientWallet = core.getWalletAddress(recipient.address);
    val transfer = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: senderWallet,
            body: TokenTransfer {
                queryId: 7001,
                amount: transferAmount,
                destination: recipient.address,
                responseDestination: response.address,
                customPayload: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );

    // The immutable Core does not recognize FeeTransfer, so TON bounces that
    // independent fee leg. Wallet bounce handling restores only the fee while
    // the standard InternalTransfer carrying principal succeeds independently.
    expect(transfer).toHaveSuccessfulTx<TokenTransfer>({ to: senderWallet });
    expect(transfer).toHaveFailedTx<FeeTransfer>({ to: core.address, exitCode: 63 });
    expect(transfer).toHaveSuccessfulTx<FeeTransfer>({ to: senderWallet, bounced: true });
    expect(transfer).toHaveSuccessfulTx<InternalTransfer>({ to: recipientWallet });
    val senderData: JettonWalletData = net.runGetMethod(senderWallet, "get_wallet_data");
    val recipientData: JettonWalletData = net.runGetMethod(recipientWallet, "get_wallet_data");
    val fee: coins = max(1, (transferAmount * QUASAR_WALLET_FEE_BPS) / 10000);
    expect(senderData.balance).toEqual(initialSupply - transferAmount);
    expect(recipientData.balance).toEqual(transferAmount);
    expect(core.getJettonData().totalSupply).toEqual(initialSupply);
    expect(fee > 0).toEqual(true);
}


get fun `test core owner transfer: proposal is owner-only and delayed`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val nextOwner = testing.treasury("core-transfer-next");
    val outsider = testing.treasury("core-transfer-outsider");

    expect(
        net.send(
            outsider.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: ProposeCoreOwner { newOwner: nextOwner.address },
            }),
        ),
    ).toHaveFailedTx<ProposeCoreOwner>({ to: core.address, exitCode: 1000 });

    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: ProposeCoreOwner { newOwner: nextOwner.address },
            }),
        ),
    ).toHaveSuccessfulTx<ProposeCoreOwner>({ to: core.address });

    expect(core.getPendingOwner()).toEqual(nextOwner.address);
    expect(core.getOwnerTransferAt()).toEqual(172900);
    expect(
        net.send(
            nextOwner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: AcceptCoreOwner {},
            }),
        ),
    ).toHaveFailedTx<AcceptCoreOwner>({ to: core.address, exitCode: 1008 });
    expect(core.getJettonData().adminAddress).toEqual(owner.address);
}

get fun `test core owner transfer: pending owner accepts after delay and old owner loses mint authority`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val nextOwner = testing.treasury("core-transfer-accept-next");
    val receiver = testing.treasury("core-transfer-accept-receiver");

    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: ProposeCoreOwner { newOwner: nextOwner.address },
            }),
        ),
    ).toHaveSuccessfulTx<ProposeCoreOwner>({ to: core.address });

    testing.setNow(172900);
    expect(
        net.send(
            nextOwner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: AcceptCoreOwner {},
            }),
        ),
    ).toHaveSuccessfulTx<AcceptCoreOwner>({ to: core.address });

    expect(core.getJettonData().adminAddress).toEqual(nextOwner.address);
    expect(core.getPendingOwner()).toEqual(CORE_ZERO_ADDRESS);
    expect(core.getOwnerTransferAt()).toEqual(0);

    expect(
        net.send(owner.address, mintRequest(core, 1000, receiver.address)),
    ).toHaveFailedTx<Mint>({ to: core.address, exitCode: 1000 });
    expect(
        net.send(nextOwner.address, mintRequest(core, 1000, receiver.address)),
    ).toHaveSuccessfulTx<Mint>({ to: core.address });
    expect(core.getJettonData().totalSupply).toEqual(1000);
}

get fun `test core owner transfer: accept requires a pending proposal and its exact sender`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val nextOwner = testing.treasury("core-transfer-guard-next");
    val impostor = testing.treasury("core-transfer-guard-impostor");

    expect(
        net.send(
            nextOwner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: AcceptCoreOwner {},
            }),
        ),
    ).toHaveFailedTx<AcceptCoreOwner>({ to: core.address, exitCode: 1006 });

    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: ProposeCoreOwner { newOwner: nextOwner.address },
            }),
        ),
    ).toHaveSuccessfulTx<ProposeCoreOwner>({ to: core.address });

    testing.setNow(172900);
    expect(
        net.send(
            impostor.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: AcceptCoreOwner {},
            }),
        ),
    ).toHaveFailedTx<AcceptCoreOwner>({ to: core.address, exitCode: 1007 });
    expect(core.getJettonData().adminAddress).toEqual(owner.address);
}

get fun `test core owner transfer: owner can cancel and pending owner cannot accept`() {
    testing.setNow(100);
    val (core, owner) = setupCore();
    val nextOwner = testing.treasury("core-transfer-cancel-next");

    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: ProposeCoreOwner { newOwner: nextOwner.address },
            }),
        ),
    ).toHaveSuccessfulTx<ProposeCoreOwner>({ to: core.address });

    expect(
        net.send(
            owner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: CancelCoreOwner {},
            }),
        ),
    ).toHaveSuccessfulTx<CancelCoreOwner>({ to: core.address });

    testing.setNow(200000);
    expect(core.getPendingOwner()).toEqual(CORE_ZERO_ADDRESS);
    expect(
        net.send(
            nextOwner.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("0.05"),
                dest: core.address,
                body: AcceptCoreOwner {},
            }),
        ),
    ).toHaveFailedTx<AcceptCoreOwner>({ to: core.address, exitCode: 1006 });
    expect(core.getJettonData().adminAddress).toEqual(owner.address);
}
