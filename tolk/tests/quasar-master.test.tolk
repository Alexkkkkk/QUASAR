import "@acton/crypto"
import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarMaster"
import "@contracts/QuasarMasterRecords"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarMaster.gen"

fun aiDecisionTestKeyPair(): KeyPair {
    // Deterministic test-only key; never use this seed or key in a deployment.
    return crypto.seedToKeyPair(0x51414954455354);
}

fun setupMaster(): (QuasarMaster, Treasury) {
    val owner = testing.treasury("quasar-master-owner");
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();
    val master = QuasarMaster.fromStorage(
        newQuasarMasterStorage(
            owner.address,
            content,
            quasarWalletCompiledCode(),
        ),
    );
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({
        to: master.address,
    });
    return (master, owner);
}

get fun `test quasar master: initialization retains supply, fee, pool and pause defaults`() {
    val (master, _owner) = setupMaster();
    expect(master.getMaxSupply()).toEqual(QUASAR_MAX_SUPPLY);
    expect(master.getReserveBalance()).toEqual(0);
    expect(master.getCustodyBalance()).toEqual(0);
    expect(master.getFeeConfig().feeBps).toEqual(QUASAR_WALLET_FEE_BPS);
    expect(master.getFeeConfig().burnShare).toEqual(50);
    expect(master.getFeeConfig().maxTxBps).toEqual(QUASAR_MAX_TX_BPS);
    expect(master.getFeeConfig().maxWalletBps).toEqual(QUASAR_MAX_WALLET_BPS);
    expect(master.getFeeConfig().cooldown).toEqual(QUASAR_TRANSFER_COOLDOWN);
    expect(master.getBuybackState().threshold).toEqual(10000000000);
    expect(master.isPaused()).toEqual(false);
    expect(master.isTradingEnabled()).toEqual(true);
}

get fun `test quasar master: empty internal message is a harmless top-up`() {
    val (master, owner) = setupMaster();
    val result = master.sendAny(
        owner.address,
        beginCell().endCell(),
        { bounce: false, value: grams("0.2") },
    );
    expect(result).toHaveSuccessfulTx({ from: owner.address, to: master.address });
}

get fun `test quasar master: wallet-code migration remains explicitly disabled`() {
    val (master, owner) = setupMaster();
    val attempted = master.sendAny(
        owner.address,
        ProposeWalletCode { newWalletCode: beginCell().storeUint(1, 1).endCell() }.toCell(),
        { bounce: false, value: grams("0.1") },
    );
    expect(attempted).toHaveFailedTx<ProposeWalletCode>({
        from: owner.address,
        to: master.address,
        exitCode: 1172,
    });
    expect(master.getJettonData().jettonWalletCode).toEqual(quasarWalletCompiledCode());
}

get fun `test quasar master: wallet getter uses compiled wallet code and exact owner master pair`() {
    val (master, owner) = setupMaster();
    val walletOwner = testing.treasury("quasar-master-wallet-owner");
    val expected = quasarWalletAddress(
        walletOwner.address,
        master.address,
        quasarWalletCompiledCode(),
    );
    val expectedContent = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();
    val jettonData = master.getJettonData();
    expect(master.getWalletAddress(walletOwner.address)).toEqual(expected);
    expect(jettonData.totalSupply).toEqual(0);
    expect(jettonData.mintable).toEqual(true);
    expect(jettonData.adminAddress).toEqual(owner.address);
    expect(jettonData.jettonContent).toEqual(expectedContent);
    expect(jettonData.jettonWalletCode).toEqual(quasarWalletCompiledCode());
}

get fun `test quasar master: legacy AI pause and price messages reject non-oracle senders`() {
    testing.setNow(22000);
    val (master, owner) = setupMaster();
    val outsider = testing.treasury("quasar-master-ai-outsider");
    val enabled = master.sendAiSetOracle(
        owner.address,
        owner.address,
        { bounce: false, value: grams("0.1") },
    );
    expect(enabled).toHaveSuccessfulTx<AiSetOracle>({ to: master.address });
    expect(master.getAiState().aiModeEnabled).toEqual(true);

    val forgedPause = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiEmergencyPause {
                queryId: 1,
                pause: true,
                severity: 3,
                reason: "unauthorized-pause",
            },
        }),
    );
    expect(forgedPause).toHaveFailedTx<AiEmergencyPause>({
        from: outsider.address,
        to: master.address,
        exitCode: 1001,
    });
    expect(master.isPaused()).toEqual(false);
    expect(master.isTradingEnabled()).toEqual(true);
    expect(master.getFeeConfig().feeBps).toEqual(QUASAR_WALLET_FEE_BPS as int257);
    expect(master.getFeeConfig().burnShare).toEqual(50);

    val forgedSignal = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiPriceSignal {
                queryId: 1,
                priceTon: 123,
                volatility: 6000,
                sentiment: -90,
                action: 1,
            },
        }),
    );
    expect(forgedSignal).toHaveFailedTx<AiPriceSignal>({
        from: outsider.address,
        to: master.address,
        exitCode: 1001,
    });
    expect(master.getAiState().totalSignalsReceived).toEqual(0);
    expect(master.getAiState().priceHistoryCount).toEqual(0);
    expect(master.getFeeConfig().burnShare).toEqual(50);

    val forgedProposal = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiGovernanceProposal {
                queryId: 2,
                proposalType: 2,
                newValue: 99,
                description: "unauthorized-burn-share",
                confidence: 100,
            },
        }),
    );
    expect(forgedProposal).toHaveFailedTx<AiGovernanceProposal>({
        from: outsider.address,
        to: master.address,
        exitCode: 1001,
    });
    expect(master.getAiState().totalSignalsReceived).toEqual(0);
    expect(master.getFeeConfig().burnShare).toEqual(50);
}

get fun `test quasar master: AI emergency pause is fail-safe and cannot change fees or unpause`() {
    testing.setNow(22000);
    val (master, owner) = setupMaster();
    val oracle = testing.treasury("quasar-master-ai-failsafe-oracle");
    val relayer = testing.treasury("quasar-master-ai-failsafe-relayer");
    val keyPair = aiDecisionTestKeyPair();

    val setOracle = master.sendAiSetOracle(
        owner.address,
        oracle.address,
        { bounce: false, value: grams("0.1") },
    );
    expect(setOracle).toHaveSuccessfulTx<AiSetOracle>({ to: master.address });

    val key = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: SetAiOracleKey { publicKey: keyPair.publicKey },
        }),
    );
    expect(key).toHaveSuccessfulTx<SetAiOracleKey>({ to: master.address });

    // The unsigned legacy pause lane is retired: an authorised oracle address
    // alone is not enough, every pause must be a signed AiSignedDecision.
    val legacyPause = net.send(
        oracle.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiEmergencyPause {
                queryId: 1,
                pause: true,
                severity: 3,
                reason: "critical-risk-alert",
            },
        }),
    );
    expect(legacyPause).toHaveFailedTx<AiEmergencyPause>({
        from: oracle.address,
        to: master.address,
        exitCode: 1241,
    });
    expect(master.isPaused()).toEqual(false);
    expect(master.isTradingEnabled()).toEqual(true);
    expect(master.getFeeConfig().burnShare).toEqual(50);

    val pausePayload = beginCell()
        .storeUint(master.getAiSignedDomain(), 32)
        .storeAddress(master.address)
        .storeInt(currentNetworkGlobalId(), 32)
        .storeUint(1, 64)
        .storeUint(1, 64)
        .storeUint(22600, 32)
        .storeUint(2, 8)
        .storeUint(1, 16)
        .storeUint(0, 256)
        .endCell();
    val pauseSignature = crypto.rawSign(keyPair.privateKey, pausePayload.hash());
    val pause = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 1,
                nonce: 1,
                validUntil: 22600,
                action: 2,
                value: 1,
                payloadHash: 0,
                signature: beginCell().storeSlice(pauseSignature).endCell().beginParse() as bits512,
            },
        }),
    );
    expect(pause).toHaveSuccessfulTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
    });
    expect(master.isPaused()).toEqual(true);
    expect(master.isTradingEnabled()).toEqual(false);
    expect(master.getFeeConfig().feeBps).toEqual(QUASAR_WALLET_FEE_BPS as int257);
    expect(master.getFeeConfig().burnShare).toEqual(50);

    // Resuming trading is never an AI action: the signed pause lane rejects 0.
    val unpausePayload = beginCell()
        .storeUint(master.getAiSignedDomain(), 32)
        .storeAddress(master.address)
        .storeInt(currentNetworkGlobalId(), 32)
        .storeUint(2, 64)
        .storeUint(2, 64)
        .storeUint(22600, 32)
        .storeUint(2, 8)
        .storeUint(0, 16)
        .storeUint(0, 256)
        .endCell();
    val unpauseSignature = crypto.rawSign(keyPair.privateKey, unpausePayload.hash());
    val unpause = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 2,
                nonce: 2,
                validUntil: 22600,
                action: 2,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeSlice(unpauseSignature)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(unpause).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1233,
    });
    expect(master.isPaused()).toEqual(true);
    expect(master.isTradingEnabled()).toEqual(false);
}

get fun `test quasar master: signed AI authority begins disabled and uninitialized`() {
    val (master, _) = setupMaster();
    expect(master.getAiOracleKey()).toEqual(0);
    expect(master.getAiNonce()).toEqual(0);
    expect(master.getAiSignedDecisionCount()).toEqual(0);
    expect(master.getAiSignedDomain()).toEqual(0x51a5c3d2);
}

get fun `test quasar master: signed AI decisions require enabled authority and a maximum 10-minute validity window`() {
    testing.setNow(1000);
    val (master, owner) = setupMaster();
    val relayer = testing.treasury("quasar-master-ai-ttl-relayer");
    val key = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: SetAiOracleKey { publicKey: 1 },
        }),
    );
    expect(key).toHaveSuccessfulTx<SetAiOracleKey>({ to: master.address });

    val disabled = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 1,
                nonce: 1,
                validUntil: 1600,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeUint(0, 256)
                    .storeUint(0, 256)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(disabled).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1230,
    });

    val enabled = master.sendAiSetOracle(
        owner.address,
        owner.address,
        { bounce: false, value: grams("0.1") },
    );
    expect(enabled).toHaveSuccessfulTx<AiSetOracle>({ to: master.address });
    expect(master.getAiState().aiModeEnabled).toEqual(true);

    val expired = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 3,
                nonce: 1,
                validUntil: 999,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeUint(0, 256)
                    .storeUint(0, 256)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(expired).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1230,
    });

    // A decision expiring at the current block time is already expired.
    val expiresNow = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 6,
                nonce: 1,
                validUntil: 1000,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeUint(0, 256)
                    .storeUint(0, 256)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(expiresNow).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1230,
    });
    expect(master.getAiNonce()).toEqual(0);
    expect(master.getAiSignedDecisionCount()).toEqual(0);

    val nonIncreasingNonce = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 4,
                nonce: 0,
                validUntil: 1500,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeUint(0, 256)
                    .storeUint(0, 256)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(nonIncreasingNonce).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1230,
    });

    val tooFar = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 2,
                nonce: 1,
                validUntil: 1601,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeUint(0, 256)
                    .storeUint(0, 256)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(tooFar).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1230,
    });

    // Valid time window and increasing nonce must still reject an invalid
    // Ed25519 signature before consuming the nonce or incrementing the count.
    val invalidSignature = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 5,
                nonce: 1,
                validUntil: 1600,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeUint(0, 256)
                    .storeUint(0, 256)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(invalidSignature).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1231,
    });
    expect(master.getAiNonce()).toEqual(0);
    expect(master.getAiSignedDecisionCount()).toEqual(0);
}

get fun `test quasar master: signed decisions bind contract address and TON network`() {
    testing.setNow(1000);
    val (master, owner) = setupMaster();
    val relayer = testing.treasury("quasar-master-domain-relayer");
    val keyPair = aiDecisionTestKeyPair();

    val key = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: SetAiOracleKey { publicKey: keyPair.publicKey },
        }),
    );
    expect(key).toHaveSuccessfulTx<SetAiOracleKey>({ to: master.address });

    val enabled = master.sendAiSetOracle(
        owner.address,
        owner.address,
        { bounce: false, value: grams("0.1") },
    );
    expect(enabled).toHaveSuccessfulTx<AiSetOracle>({ to: master.address });

    val otherNetworkPayload = beginCell()
        .storeUint(master.getAiSignedDomain(), 32)
        .storeAddress(master.address)
        .storeInt(currentNetworkGlobalId() + 1, 32)
        .storeUint(1, 64)
        .storeUint(1, 64)
        .storeUint(1600, 32)
        .storeUint(0, 8)
        .storeUint(0, 16)
        .storeUint(0, 256)
        .endCell();
    val otherNetworkSignature = crypto.rawSign(keyPair.privateKey, otherNetworkPayload.hash());
    val crossNetworkReplay = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 1,
                nonce: 1,
                validUntil: 1600,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeSlice(otherNetworkSignature)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(crossNetworkReplay).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1231,
    });

    val otherContract = testing.treasury("quasar-master-other-contract").address;
    val otherContractPayload = beginCell()
        .storeUint(master.getAiSignedDomain(), 32)
        .storeAddress(otherContract)
        .storeInt(currentNetworkGlobalId(), 32)
        .storeUint(1, 64)
        .storeUint(1, 64)
        .storeUint(1600, 32)
        .storeUint(0, 8)
        .storeUint(0, 16)
        .storeUint(0, 256)
        .endCell();
    val otherContractSignature = crypto.rawSign(keyPair.privateKey, otherContractPayload.hash());
    val crossContractReplay = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 1,
                nonce: 1,
                validUntil: 1600,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell()
                    .storeSlice(otherContractSignature)
                    .endCell()
                    .beginParse() as bits512,
            },
        }),
    );
    expect(crossContractReplay).toHaveFailedTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
        exitCode: 1231,
    });

    val validPayload = beginCell()
        .storeUint(master.getAiSignedDomain(), 32)
        .storeAddress(master.address)
        .storeInt(currentNetworkGlobalId(), 32)
        .storeUint(1, 64)
        .storeUint(1, 64)
        .storeUint(1600, 32)
        .storeUint(0, 8)
        .storeUint(0, 16)
        .storeUint(0, 256)
        .endCell();
    val validSignature = crypto.rawSign(keyPair.privateKey, validPayload.hash());
    val accepted = net.send(
        relayer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSignedDecision {
                queryId: 1,
                nonce: 1,
                validUntil: 1600,
                action: 0,
                value: 0,
                payloadHash: 0,
                signature: beginCell().storeSlice(validSignature).endCell().beginParse() as bits512,
            },
        }),
    );
    expect(accepted).toHaveSuccessfulTx<AiSignedDecision>({
        from: relayer.address,
        to: master.address,
    });
    expect(master.getAiNonce()).toEqual(1);
    expect(master.getAiSignedDecisionCount()).toEqual(1);
}

get fun `test quasar master TEP-89: addr_none owner receives addr_none wallet response`() {
    val (master, _) = setupMaster();
    val requester = testing.treasury("quasar-master-discovery-requester");
    val result = net.send(
        requester.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.01"),
            dest: master.address,
            body: ProvideWalletAddress {
                queryId: 17,
                ownerAddress: createAddressNone(),
                includeAddress: true,
            },
        }),
    );
    expect(result).toHaveSuccessfulTx<ProvideWalletAddress>({
        from: requester.address,
        to: master.address,
    });
    expect(result).toHaveSuccessfulTx<TakeWalletAddress>({
        to: requester.address,
    });
}

get fun `test quasar master: owner mint updates supply and recipient wallet, while tx cap rejects`() {
    testing.setNow(100);
    val (master, owner) = setupMaster();
    val recipient = testing.treasury("quasar-master-mint-recipient");
    val recipientWallet = master.getWalletAddress(recipient.address);

    val minted = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.5"),
            dest: master.address,
            body: Mint {
                amount: 1000,
                receiver: recipient.address,
            },
        }),
    );
    expect(minted).toHaveSuccessfulTx<Mint>({ from: owner.address, to: master.address });
    expect(minted).toHaveSuccessfulTx<InternalTransfer>({
        from: master.address,
        to: recipientWallet,
    });
    expect(master.getJettonData().totalSupply).toEqual(1000);
    expect(net.runGetMethod<JettonWalletData>(recipientWallet, "get_wallet_data").balance).toEqual(
        1000,
    );

    val rejected = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: Mint {
                amount: QUASAR_MAX_TX_AMOUNT + 1,
                receiver: recipient.address,
            },
        }),
    );
    expect(rejected).toHaveFailedTx<Mint>({
        from: owner.address,
        to: master.address,
        exitCode: 1101,
    });
    expect(master.getJettonData().totalSupply).toEqual(1000);
}

get fun `test quasar master: real wallet burn notification decrements supply once`() {
    testing.setNow(100);
    val (master, owner) = setupMaster();
    val recipient = testing.treasury("quasar-master-burn-recipient");
    val walletAddress = master.getWalletAddress(recipient.address);

    val minted = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.5"),
            dest: master.address,
            body: Mint {
                amount: 100,
                receiver: recipient.address,
            },
        }),
    );
    expect(minted).toHaveSuccessfulTx<Mint>({ to: master.address });
    expect(master.getJettonData().totalSupply).toEqual(100);

    val burned = net.send(
        recipient.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: walletAddress,
            body: TokenBurn {
                queryId: 77,
                amount: 40,
                responseDestination: owner.address,
                customPayload: null,
            },
        }),
    );
    expect(burned).toHaveSuccessfulTx<TokenBurn>({ from: recipient.address, to: walletAddress });
    expect(burned).toHaveSuccessfulTx<BurnNotification>({
        from: walletAddress,
        to: master.address,
    });
    expect(master.getJettonData().totalSupply).toEqual(60);
    expect(net.runGetMethod<JettonWalletData>(walletAddress, "get_wallet_data").balance).toEqual(
        60,
    );
}

get fun `test quasar master: forged and invalid BurnNotification preserve supply`() {
    testing.setNow(100);
    val (master, owner) = setupMaster();
    val recipient = testing.treasury("quasar-master-burn-callback-owner");
    val attacker = testing.treasury("quasar-master-burn-callback-attacker");
    val walletAddress = master.getWalletAddress(recipient.address);
    val minted = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.5"),
            dest: master.address,
            body: Mint {
                amount: 100,
                receiver: recipient.address,
            },
        }),
    );
    expect(minted).toHaveSuccessfulTx<Mint>({ to: master.address });

    val forged = net.send(
        attacker.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: BurnNotification {
                queryId: 78,
                amount: 1,
                sender: recipient.address,
                responseDestination: null,
            },
        }),
    );
    expect(forged).toHaveFailedTx<BurnNotification>({ to: master.address, exitCode: 1103 });

    val zeroAmount = net.send(
        walletAddress,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: BurnNotification {
                queryId: 79,
                amount: 0,
                sender: recipient.address,
                responseDestination: null,
            },
        }),
    );
    expect(zeroAmount).toHaveFailedTx<BurnNotification>({ to: master.address, exitCode: 1102 });

    val overSupply = net.send(
        walletAddress,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: BurnNotification {
                queryId: 80,
                amount: 101,
                sender: recipient.address,
                responseDestination: null,
            },
        }),
    );
    expect(overSupply).toHaveFailedTx<BurnNotification>({ to: master.address, exitCode: 1102 });
    expect(master.getJettonData().totalSupply).toEqual(100);
    expect(net.runGetMethod<JettonWalletData>(walletAddress, "get_wallet_data").balance).toEqual(
        100,
    );
}

get fun `test quasar master: mint accepts exact max supply and rejects the next unit`() {
    testing.setNow(100);
    val owner = testing.treasury("quasar-master-max-supply-owner");
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();
    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.totalSupply = QUASAR_MAX_SUPPLY - 1;
    val master = QuasarMaster.fromStorage(storage);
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
    val recipient = testing.treasury("quasar-master-max-supply-recipient");

    val atLimit = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.5"),
            dest: master.address,
            body: Mint {
                amount: 1,
                receiver: recipient.address,
            },
        }),
    );
    expect(atLimit).toHaveSuccessfulTx<Mint>({ to: master.address });
    expect(master.getJettonData().totalSupply).toEqual(QUASAR_MAX_SUPPLY);

    val overLimit = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: Mint {
                amount: 1,
                receiver: recipient.address,
            },
        }),
    );
    expect(overLimit).toHaveFailedTx<Mint>({ to: master.address, exitCode: 1101 });
    expect(master.getJettonData().totalSupply).toEqual(QUASAR_MAX_SUPPLY);
}

get fun `test quasar master: owner transfer is delayed, cancellable and authorized`() {
    testing.setNow(100);
    val (master, owner) = setupMaster();
    val proposed = testing.treasury("quasar-master-proposed-owner");
    val attacker = testing.treasury("quasar-master-owner-attacker");

    val unauthorizedProposal = net.send(
        attacker.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: ProposeOwner { newOwner: proposed.address },
        }),
    );
    expect(unauthorizedProposal).toHaveFailedTx<ProposeOwner>({
        to: master.address,
        exitCode: 1000,
    });

    val unauthorizedCancel = net.send(
        attacker.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: CancelOwnerTransfer {},
        }),
    );
    expect(unauthorizedCancel).toHaveFailedTx<CancelOwnerTransfer>({
        to: master.address,
        exitCode: 1000,
    });

    val proposal = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: ProposeOwner { newOwner: proposed.address },
        }),
    );
    expect(proposal).toHaveSuccessfulTx<ProposeOwner>({ to: master.address });
    expect(master.getPendingOwner()).toEqual(proposed.address);
    expect(master.getOwnerTransferAt()).toEqual(100 + master.getOwnerTransferDelay());

    val prematureAcceptance = net.send(
        proposed.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AcceptOwner {},
        }),
    );
    expect(prematureAcceptance).toHaveFailedTx<AcceptOwner>({
        to: master.address,
        exitCode: 1171,
    });
    expect(master.getJettonData().adminAddress).toEqual(owner.address);

    val cancellation = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: CancelOwnerTransfer {},
        }),
    );
    expect(cancellation).toHaveSuccessfulTx<CancelOwnerTransfer>({ to: master.address });
    expect(master.getPendingOwner()).toEqual(ZERO_ADDRESS);
    expect(master.getOwnerTransferAt()).toEqual(0);

    val secondProposal = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: ProposeOwner { newOwner: proposed.address },
        }),
    );
    expect(secondProposal).toHaveSuccessfulTx<ProposeOwner>({ to: master.address });
    testing.setNow(master.getOwnerTransferAt());

    val wrongAcceptor = net.send(
        attacker.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AcceptOwner {},
        }),
    );
    expect(wrongAcceptor).toHaveFailedTx<AcceptOwner>({ to: master.address, exitCode: 1171 });

    val acceptance = net.send(
        proposed.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AcceptOwner {},
        }),
    );
    expect(acceptance).toHaveSuccessfulTx<AcceptOwner>({ to: master.address });
    expect(master.getJettonData().adminAddress).toEqual(proposed.address);
    expect(master.getPendingOwner()).toEqual(ZERO_ADDRESS);
    expect(master.getOwnerTransferAt()).toEqual(0);

    val staleOwnerProposal = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: ProposeOwner { newOwner: attacker.address },
        }),
    );
    expect(staleOwnerProposal).toHaveFailedTx<ProposeOwner>({
        to: master.address,
        exitCode: 1000,
    });
}

get fun `test quasar master: ToggleMinting changes mintability without changing trading`() {
    testing.setNow(100);
    val (master, owner) = setupMaster();
    val recipient = testing.treasury("quasar-master-mint-toggle-recipient");
    expect(master.getJettonData().mintable).toEqual(true);
    expect(master.isTradingEnabled()).toEqual(true);

    val disabled = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: ToggleMinting { enabled: false },
        }),
    );
    expect(disabled).toHaveSuccessfulTx<ToggleMinting>({ to: master.address });
    expect(master.getJettonData().mintable).toEqual(false);
    expect(master.isTradingEnabled()).toEqual(true);

    val rejected = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: Mint {
                amount: 1,
                receiver: recipient.address,
            },
        }),
    );
    expect(rejected).toHaveFailedTx<Mint>({ to: master.address, exitCode: 1101 });
    expect(master.getJettonData().totalSupply).toEqual(0);

    val enabled = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: ToggleMinting { enabled: true },
        }),
    );
    expect(enabled).toHaveSuccessfulTx<ToggleMinting>({ to: master.address });
    expect(master.getJettonData().mintable).toEqual(true);
    expect(master.isTradingEnabled()).toEqual(true);
}

get fun `test quasar master: legacy AI minting mutation is rejected`() {
    testing.setNow(22000);
    val (master, owner) = setupMaster();
    val oracleEnabled = master.sendAiSetOracle(
        owner.address,
        owner.address,
        { bounce: false, value: grams("0.1") },
    );
    expect(oracleEnabled).toHaveSuccessfulTx<AiSetOracle>({ to: master.address });
    expect(master.getAiState().aiModeEnabled).toEqual(true);

    val denied = master.sendAiToggleMinting(
        owner.address,
        1,
        false,
        "legacy-ai-minting-must-be-human-approved",
        { bounce: false, value: grams("0.1") },
    );
    expect(denied).toHaveFailedTx<AiToggleMinting>({
        to: master.address,
        exitCode: 1238,
    });
    expect(master.getJettonData().mintable).toEqual(true);
    expect(master.isTradingEnabled()).toEqual(true);
}

fun deployMasterWithBuyback(
    owner: Treasury,
    defi: Treasury,
    pending: coins,
    queryId: uint64,
): QuasarMaster {
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();
    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.defiAddress = defi.address;
    storage.core.treasury = owner.address;
    storage.core.buybackSwapPending = pending;
    storage.core.buybackSwapQueryId = queryId;
    storage.core.buybackSwapDefiAddress = defi.address;
    val master = QuasarMaster.fromStorage(storage);
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({ to: master.address });
    return master;
}

get fun `test quasar master: BuybackHeld clears the pending swap without crediting the pool`() {
    val owner = testing.treasury("quasar-master-held-owner");
    val defi = testing.treasury("quasar-master-held-defi");
    val amount = grams("1");
    val master = deployMasterWithBuyback(owner, defi, amount, 77);
    expect(master.getBuybackState().buybackSwapPending).toEqual(amount);

    val forged = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: BuybackHeld {
                queryId: 77,
                amount,
            },
        }),
    );
    expect(forged).toHaveFailedTx<BuybackHeld>({
        to: master.address,
        exitCode: 1221,
    });

    val mismatch = net.send(
        defi.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: BuybackHeld {
                queryId: 78,
                amount,
            },
        }),
    );
    expect(mismatch).toHaveFailedTx<BuybackHeld>({
        to: master.address,
        exitCode: 1222,
    });

    val held = net.send(
        defi.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: BuybackHeld {
                queryId: 77,
                amount,
            },
        }),
    );
    expect(held).toHaveSuccessfulTx<BuybackHeld>({ to: master.address });
    expect(master.getBuybackState().buybackSwapPending).toEqual(0);
    expect(master.getBuybackState().pool).toEqual(0);
}

get fun `test quasar master: custody escrow acknowledgement closes the payout`() {
    val (master, owner) = setupMaster();
    val masterWallet = quasarWalletAddress(
        master.address,
        master.address,
        quasarWalletCompiledCode(),
    );

    // Fund custody through a QSR deposit forwarded by the Master's own wallet,
    // then release it, so a real payout record exists at the moment the wallet
    // acknowledges custody.
    val cursor = testing.createTraceIterationCursor(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: master.address,
            body: Deploy { queryId: 1 },
        }),
    );
    cursor.close();

    val amount = grams("1");
    val forged = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: PayoutEscrowed {
                queryId: 202,
                amount,
                beneficiary: owner.address,
            },
        }),
    );
    expect(forged).toHaveFailedTx<PayoutEscrowed>({
        to: master.address,
        exitCode: 1223,
    });

    // The wallet itself may acknowledge at any time; with no matching payout the
    // handler must stay inert instead of rewriting custody accounting.
    val before = master.getCustodyBalance();
    val inert = net.send(
        masterWallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: PayoutEscrowed {
                queryId: 202,
                amount,
                beneficiary: owner.address,
            },
        }),
    );
    expect(inert).toHaveSuccessfulTx<PayoutEscrowed>({ to: master.address });
    expect(master.getCustodyBalance()).toEqual(before);
}

get fun `test quasar master: unsolicited BuybackTon proceeds reach the treasury`() {
    val owner = testing.treasury("quasar-master-unsolicited-owner");
    val defi = testing.treasury("quasar-master-unsolicited-defi");
    val master = deployMasterWithBuyback(owner, defi, 0, 0);
    val tonOut = grams("0.2");

    val proceeds = net.send(
        defi.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.25"),
            dest: master.address,
            body: BuybackTon {
                queryId: 91,
                tonAmount: tonOut,
                qsrSwapped: grams("1"),
            },
        }),
    );
    expect(proceeds).toHaveSuccessfulTx<BuybackTon>({ to: master.address });
    expect(proceeds).toHaveSuccessfulTx({ to: owner.address });
    expect(master.getBuybackState().totalTonSpent).toEqual(tonOut);
}

get fun `test quasar master: legacy AI buyback minting and oracle rotation reject non-oracle senders`() {
    testing.setNow(23000);
    val (master, owner) = setupMaster();
    val outsider = testing.treasury("quasar-master-ai-mutation-outsider");
    val replacementOracle = testing.treasury("quasar-master-ai-replacement");
    val enabled = master.sendAiSetOracle(
        owner.address,
        owner.address,
        { bounce: false, value: grams("0.1") },
    );
    expect(enabled).toHaveSuccessfulTx<AiSetOracle>({ to: master.address });

    val initialAi = master.getAiState();
    val initialBuyback = master.getBuybackState();
    val initialMintable = master.getJettonData().mintable;

    val forgedBuyback = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiSetBuybackDirect {
                queryId: 1,
                enabled: true,
                threshold: 20000000000,
                cooldown: 3600,
                burnPercent: 75,
                reason: "unauthorized-buyback",
            },
        }),
    );
    expect(forgedBuyback).toHaveFailedTx<AiSetBuybackDirect>({
        from: outsider.address,
        to: master.address,
        exitCode: 1001,
    });
    expect(master.getBuybackState().enabled).toEqual(initialBuyback.enabled);
    expect(master.getBuybackState().threshold).toEqual(initialBuyback.threshold);
    expect(master.getBuybackState().cooldown).toEqual(initialBuyback.cooldown);
    expect(master.getBuybackState().burnPercent).toEqual(initialBuyback.burnPercent);

    val forgedMinting = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiToggleMinting {
                queryId: 2,
                enabled: false,
                reason: "unauthorized-minting-toggle",
            },
        }),
    );
    expect(forgedMinting).toHaveFailedTx<AiToggleMinting>({
        from: outsider.address,
        to: master.address,
        exitCode: 1001,
    });
    expect(master.getJettonData().mintable).toEqual(initialMintable);

    val forgedRotation = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: AiRotateOracle {
                queryId: 3,
                newOracle: replacementOracle.address,
                reason: "unauthorized-oracle-rotation",
            },
        }),
    );
    expect(forgedRotation).toHaveFailedTx<AiRotateOracle>({
        from: outsider.address,
        to: master.address,
        exitCode: 1001,
    });
    expect(master.getAiState().oracleAddress).toEqual(initialAi.oracleAddress);
    expect(master.getAiState().lastQueryId).toEqual(initialAi.lastQueryId);
    expect(master.getAiState().aiModeEnabled).toEqual(initialAi.aiModeEnabled);
}

get fun `test quasar master: real custody wallet bounce restores pending deposit and custody exactly once`() {
    testing.setNow(100);
    val owner = testing.treasury("quasar-master-custody-bounce-owner");
    val beneficiary = testing.treasury("quasar-master-custody-bounce-beneficiary");
    val amount = grams("1");
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();

    // Seed the Master accounting ledger independently of the wallet balance.
    // The Master wallet is deliberately left with zero QSR, so its real
    // PoolPayout message must fail with 109.
    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.custodyBalance = amount;
    storage.user.pendingQsrDeposits.set(beneficiary.address, amount as int257);
    val master = QuasarMaster.fromStorage(storage);
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({ to: master.address });

    val masterWallet = quasarWalletAddress(
        master.address,
        master.address,
        quasarWalletCompiledCode(),
    );

    // A forged PayoutFailed from an ordinary account must not restore anything.
    val forged = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: PayoutFailed {
                queryId: 1,
                amount,
                destination: beneficiary.address,
            },
        }),
    );
    expect(forged).toHaveFailedTx<PayoutFailed>({
        from: owner.address,
        to: master.address,
        exitCode: 1221,
    });
    expect(master.getCustodyBalance()).toEqual(amount);
    expect(master.getPendingQsrDeposit(beneficiary.address)).toEqual(amount);

    // RefundPendingDeposit creates the actual Master -> MasterWallet PoolPayout.
    // The wallet rejects it because its QSR balance is zero; TON bounces the
    // original PoolPayout back and Master restores both sides of the liability.
    val refund = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: master.address,
            body: RefundPendingDeposit {},
        }),
    );
    expect(refund).toHaveSuccessfulTx<RefundPendingDeposit>({ to: master.address });
    expect(refund).toHaveFailedTx<PoolPayout>({
        from: master.address,
        to: masterWallet,
        exitCode: 109,
    });
    expect(refund).toHaveSuccessfulTx({
        from: masterWallet,
        to: master.address,
        bounced: true,
    });
    expect(master.getCustodyBalance()).toEqual(amount);
    expect(master.getPendingQsrDeposit(beneficiary.address)).toEqual(amount);

    // Replay the same bounced PoolPayout from the only authorized wallet address.
    // The payout record was consumed by the first bounce, so replay is inert.
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            PoolPayout {
                queryId: 1,
                amount,
                destination: beneficiary.address,
                responseDestination: master.address,
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val replayMessage = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.02"),
        dest: master.address,
        body: bouncedBody,
    }).bounced();
    val replay = net.send(masterWallet, replayMessage);
    expect(replay).toHaveSuccessfulTx({ to: master.address, bounced: true });
    expect(master.getCustodyBalance()).toEqual(amount);
    expect(master.getPendingQsrDeposit(beneficiary.address)).toEqual(amount);
}

get fun `test quasar master: recipient wallet bounce preserves master wallet escrow and retry settles once`() {
    testing.setNow(100);
    val owner = testing.treasury("quasar-master-recipient-bounce-owner");
    val beneficiary = testing.treasury("quasar-master-recipient-bounce-beneficiary");
    val fallback = testing.treasury("quasar-master-recipient-bounce-fallback");
    val amount: coins = 2;
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();

    // Seed a mature stake and matching custody liability. Mint the same amount
    // to the Master's own jetton wallet so Unstake follows the real payout path.
    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.custodyBalance = amount;
    storage.user.totalStaked = amount;
    storage
        .user
        .stakers
        .set(
            beneficiary.address,
            StakeInfo {
                amount: amount as int257,
                startTime: 100,
                lastClaim: 100,
                lockEnd: 0,
            },
        );
    val master = QuasarMaster.fromStorage(storage);
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({ to: master.address });

    val masterWallet = quasarWalletAddress(
        master.address,
        master.address,
        quasarWalletCompiledCode(),
    );
    val mint = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: master.address,
            body: Mint {
                amount,
                receiver: master.address,
            },
        }),
    );
    expect(mint).toHaveSuccessfulTx<Mint>({ to: master.address });
    expect(mint).toHaveSuccessfulTx<InternalTransfer>({
        from: master.address,
        to: masterWallet,
    });

    // Pre-fill the beneficiary wallet to one unit below its holder cap. The
    // real Master -> Master Wallet payout is accepted into escrow first.
    val beneficiaryWalletDeployment: AutoDeployAddress = {
        workchain: BASECHAIN,
        stateInit: {
            code: quasarWalletCompiledCode(),
            data: quasarWalletInitData(beneficiary.address, master.address),
        },
    };
    val fundBeneficiary = net.send(
        master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: beneficiaryWalletDeployment,
            body: InternalTransfer {
                queryId: 70,
                amount: QUASAR_MAX_WALLET_AMOUNT - 1,
                from: beneficiary.address,
                responseDestination: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(fundBeneficiary).toHaveSuccessfulTx<InternalTransfer>({
        to: beneficiaryWalletDeployment.calculateAddress(),
    });

    val unstake = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: master.address,
            body: Unstake { amount },
        }),
    );
    expect(unstake).toHaveSuccessfulTx<Unstake>({ to: master.address });
    expect(unstake).toHaveSuccessfulTx<PoolPayout>({
        from: master.address,
        to: masterWallet,
    });
    expect(unstake).toHaveSuccessfulTx<PayoutEscrowed>({
        from: masterWallet,
        to: master.address,
        body: PayoutEscrowed {
            queryId: 1,
            amount,
            beneficiary: beneficiary.address,
        }.toCell(),
    });
    expect(master.getCustodyBalance()).toEqual(0);
    expect(master.getStakingConfig().totalStaked).toEqual(0);

    val failedClaim = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: masterWallet,
            body: ClaimPoolPayout {
                queryId: 1,
                destination: beneficiary.address,
            },
        }),
    );
    expect(failedClaim).toHaveSuccessfulTx<ClaimPoolPayout>({ to: masterWallet });
    expect(failedClaim).toHaveFailedTx<InternalTransfer>({
        to: beneficiaryWalletDeployment.calculateAddress(),
        exitCode: 102,
    });
    expect(failedClaim).toHaveSuccessfulTx<PayoutFailed>({
        from: masterWallet,
        to: beneficiary.address,
    });

    // A recipient rejection clears only the in-flight marker. The Master
    // Wallet still owns the escrow, and Master custody/stake are not re-credited.
    val escrowAfterBounce = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.05"),
            dest: masterWallet,
            body: QueryPoolPayout { queryId: 1 },
        }),
    );
    expect(escrowAfterBounce).toHaveSuccessfulTx<PoolPayoutState>({
        from: masterWallet,
        to: owner.address,
        body: PoolPayoutState {
            queryId: 1,
            amount,
            beneficiary: beneficiary.address,
            state: 1,
        }.toCell(),
    });
    expect(master.getCustodyBalance()).toEqual(0);
    expect(master.getStakingConfig().totalStaked).toEqual(0);

    // The beneficiary redirects the same escrow to a healthy wallet. Delivery
    // closes the escrow exactly once; it must not mint a second obligation.
    val fallbackDeployment: AutoDeployAddress = {
        workchain: BASECHAIN,
        stateInit: {
            code: quasarWalletCompiledCode(),
            data: quasarWalletInitData(fallback.address, master.address),
        },
    };
    val retry = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: masterWallet,
            body: ClaimPoolPayout {
                queryId: 1,
                destination: fallback.address,
            },
        }),
    );
    expect(retry).toHaveSuccessfulTx<ClaimPoolPayout>({ to: masterWallet });
    expect(retry).toHaveSuccessfulTx<InternalTransfer>({
        to: fallbackDeployment.calculateAddress(),
    });
    expect(retry).toHaveSuccessfulTx<TokenExcesses>({ to: masterWallet });
    expect(retry).toHaveSuccessfulTx<PayoutDelivered>({
        from: masterWallet,
        to: beneficiary.address,
        body: PayoutDelivered {
            queryId: 1,
            amount,
            destination: fallback.address,
        }.toCell(),
    });
    val fallbackData: JettonWalletData = net.runGetMethod(
        fallbackDeployment.calculateAddress(),
        "get_wallet_data",
    );
    expect(fallbackData.balance).toEqual(amount);

    val closedEscrow = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.05"),
            dest: masterWallet,
            body: QueryPoolPayout { queryId: 1 },
        }),
    );
    expect(closedEscrow).toHaveSuccessfulTx<PoolPayoutState>({
        from: masterWallet,
        to: owner.address,
        body: PoolPayoutState {
            queryId: 1,
            amount: 0,
            beneficiary: null,
            state: 0,
        }.toCell(),
    });
    expect(master.getCustodyBalance()).toEqual(0);
    expect(master.getStakingConfig().totalStaked).toEqual(0);

    val replay = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: masterWallet,
            body: ClaimPoolPayout {
                queryId: 1,
                destination: fallback.address,
            },
        }),
    );
    expect(replay).toHaveFailedTx<ClaimPoolPayout>({
        to: masterWallet,
        exitCode: 117,
    });
    expect(fallbackData.balance).toEqual(amount);
}

get fun `test quasar master: unstake wallet bounce restores principal and custody exactly once`() {
    testing.setNow(100);
    val owner = testing.treasury("quasar-master-unstake-bounce-owner");
    val beneficiary = testing.treasury("quasar-master-unstake-bounce-beneficiary");
    val amount: coins = 7;
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();

    // The accounting ledger contains a mature stake, but the Master's own
    // wallet is intentionally unfunded. Its real PoolPayout must bounce.
    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.custodyBalance = amount;
    storage.user.totalStaked = amount;
    storage
        .user
        .stakers
        .set(
            beneficiary.address,
            StakeInfo {
                amount: amount as int257,
                startTime: 50,
                lastClaim: 75,
                lockEnd: 0,
            },
        );
    val master = QuasarMaster.fromStorage(storage);
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({ to: master.address });

    val masterWallet = quasarWalletAddress(
        master.address,
        master.address,
        quasarWalletCompiledCode(),
    );
    val unstake = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: master.address,
            body: Unstake { amount },
        }),
    );
    expect(unstake).toHaveSuccessfulTx<Unstake>({ to: master.address });
    expect(unstake).toHaveFailedTx<PoolPayout>({ to: masterWallet, exitCode: 109 });
    expect(unstake).toHaveSuccessfulTx({
        from: masterWallet,
        to: master.address,
        bounced: true,
    });

    val restoredStake = master.getStakeInfo(beneficiary.address);
    expect(restoredStake != null).toEqual(true);
    expect(restoredStake!.amount).toEqual(amount);
    expect(restoredStake!.startTime).toEqual(50);
    expect(restoredStake!.lastClaim).toEqual(75);
    expect(master.getStakingConfig().totalStaked).toEqual(amount);
    expect(master.getCustodyBalance()).toEqual(amount);
    expect(master.getUserLiabilities(beneficiary.address).stakedPrincipal).toEqual(amount);

    // Replaying the same authenticated bounce cannot restore the payout twice.
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            PoolPayout {
                queryId: 1,
                amount,
                destination: beneficiary.address,
                responseDestination: master.address,
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val replay = net.send(
        masterWallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: master.address,
            body: bouncedBody,
        }).bounced(),
    );
    expect(replay).toHaveSuccessfulTx({ to: master.address, bounced: true });
    expect(master.getStakeInfo(beneficiary.address)!.amount).toEqual(amount);
    expect(master.getStakingConfig().totalStaked).toEqual(amount);
    expect(master.getCustodyBalance()).toEqual(amount);
}

get fun `test quasar master: vesting wallet bounce restores claimed amount and custody exactly once`() {
    testing.setNow(200);
    val owner = testing.treasury("quasar-master-vesting-bounce-owner");
    val beneficiary = testing.treasury("quasar-master-vesting-bounce-beneficiary");
    val amount: coins = 9;
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();

    // A fully vested schedule is paired with custody accounting. The Master
    // wallet has no QSR, forcing the real custody payout to bounce.
    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.custodyBalance = amount;
    storage
        .user
        .vestingSchedules
        .set(
            beneficiary.address,
            VestingInfo {
                totalAmount: amount as int257,
                claimed: 0,
                startTime: 100,
                cliff: 0,
                duration: 100,
            },
        );
    val master = QuasarMaster.fromStorage(storage);
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({ to: master.address });

    val masterWallet = quasarWalletAddress(
        master.address,
        master.address,
        quasarWalletCompiledCode(),
    );
    val claim = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: master.address,
            body: ClaimVested {},
        }),
    );
    expect(claim).toHaveSuccessfulTx<ClaimVested>({ to: master.address });
    expect(claim).toHaveFailedTx<PoolPayout>({ to: masterWallet, exitCode: 109 });
    expect(claim).toHaveSuccessfulTx({
        from: masterWallet,
        to: master.address,
        bounced: true,
    });

    val restoredVesting = master.getVestingInfo(beneficiary.address);
    expect(restoredVesting != null).toEqual(true);
    expect(restoredVesting!.claimed).toEqual(0);
    expect(master.getCustodyBalance()).toEqual(amount);
    expect(master.getUserLiabilities(beneficiary.address).vestedUnclaimed).toEqual(amount);

    // The consumed payout ID is stale now; replaying its bounce is inert.
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            PoolPayout {
                queryId: 1,
                amount,
                destination: beneficiary.address,
                responseDestination: master.address,
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val replay = net.send(
        masterWallet,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.02"),
            dest: master.address,
            body: bouncedBody,
        }).bounced(),
    );
    expect(replay).toHaveSuccessfulTx({ to: master.address, bounced: true });
    expect(master.getVestingInfo(beneficiary.address)!.claimed).toEqual(0);
    expect(master.getCustodyBalance()).toEqual(amount);
    expect(master.getUserLiabilities(beneficiary.address).vestedUnclaimed).toEqual(amount);
}

get fun `test quasar master: staking reward reserve payout bounce restores pool and anchors retry timestamp`() {
    testing.setNow(31536000);
    val owner = testing.treasury("quasar-master-reward-bounce-owner");
    val beneficiary = testing.treasury("quasar-master-reward-bounce-beneficiary");
    val amount: coins = 2;
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();

    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.reserveBalance = amount * 2;
    storage.user.stakingEnabled = true;
    storage.user.stakingApyBps = 10000;
    storage.user.stakingRewardsPool = amount;
    storage.user.totalStaked = amount;
    storage
        .user
        .stakers
        .set(
            beneficiary.address,
            StakeInfo {
                amount: amount as int257,
                startTime: 0,
                lastClaim: 0,
                lockEnd: 0,
            },
        );
    val master = QuasarMaster.fromStorage(storage);
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({ to: master.address });

    val masterWallet = quasarWalletAddress(
        master.address,
        master.address,
        quasarWalletCompiledCode(),
    );
    val mint = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: master.address,
            body: Mint {
                amount,
                receiver: master.address,
            },
        }),
    );
    expect(mint).toHaveSuccessfulTx<Mint>({ to: master.address });
    expect(mint).toHaveSuccessfulTx<InternalTransfer>({ from: master.address, to: masterWallet });

    val beneficiaryWallet: AutoDeployAddress = {
        workchain: BASECHAIN,
        stateInit: {
            code: quasarWalletCompiledCode(),
            data: quasarWalletInitData(beneficiary.address, master.address),
        },
    };
    val fillWallet = net.send(
        master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: beneficiaryWallet,
            body: InternalTransfer {
                queryId: 71,
                amount: QUASAR_MAX_WALLET_AMOUNT - 1,
                from: beneficiary.address,
                responseDestination: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(fillWallet).toHaveSuccessfulTx<InternalTransfer>({
        to: beneficiaryWallet.calculateAddress(),
    });

    val claim = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: master.address,
            body: ClaimRewards {},
        }),
    );
    expect(claim).toHaveSuccessfulTx<ClaimRewards>({ to: master.address });
    expect(claim).toHaveFailedTx<InternalTransfer>({
        to: beneficiaryWallet.calculateAddress(),
        exitCode: 102,
    });
    expect(claim).toHaveSuccessfulTx({
        from: beneficiaryWallet.calculateAddress(),
        to: master.address,
        bounced: true,
    });

    expect(master.getReserveSnapshot().reserveBalance).toEqual(amount * 2);
    expect(master.getReserveSnapshot().stakingRewardsPool).toEqual(amount);
    expect(master.getStakingConfig().totalStaked).toEqual(amount);
    expect(master.getStakeInfo(beneficiary.address)!.lastClaim).toEqual(31536000);

    // The failed InternalTransfer bounce was consumed. Replaying the same
    // callback cannot credit the staking pool or move the retry timestamp again.
    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            InternalTransfer {
                queryId: 9223372036854775809,
                amount,
                from: master.address,
                responseDestination: master.address,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val replayMessage = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.02"),
        dest: master.address,
        body: bouncedBody,
    }).bounced();
    val replay = net.send(beneficiaryWallet.calculateAddress(), replayMessage);
    expect(
        replay,
    ).toHaveSuccessfulTx({
        from: beneficiaryWallet.calculateAddress(),
        to: master.address,
        bounced: true,
    });
    expect(master.getReserveSnapshot().reserveBalance).toEqual(amount * 2);
    expect(master.getReserveSnapshot().stakingRewardsPool).toEqual(amount);
    expect(master.getStakeInfo(beneficiary.address)!.lastClaim).toEqual(31536000);
}

get fun `test quasar master: referral reserve payout bounce restores liability exactly once`() {
    testing.setNow(100);
    val owner = testing.treasury("quasar-master-referral-bounce-owner");
    val beneficiary = testing.treasury("quasar-master-referral-bounce-beneficiary");
    val amount: coins = 2;
    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();

    var storage = newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode());
    storage.core.reserveBalance = amount * 2;
    storage.user.pendingReferralRewards.set(beneficiary.address, amount as int257);
    storage.user.pendingReferralTotal = amount;
    val master = QuasarMaster.fromStorage(storage);
    val deployment = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployment).toHaveSuccessfulDeploy({ to: master.address });

    val masterWallet = quasarWalletAddress(
        master.address,
        master.address,
        quasarWalletCompiledCode(),
    );
    val mint = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: master.address,
            body: Mint {
                amount,
                receiver: master.address,
            },
        }),
    );
    expect(mint).toHaveSuccessfulTx<Mint>({ to: master.address });
    expect(mint).toHaveSuccessfulTx<InternalTransfer>({ from: master.address, to: masterWallet });

    val beneficiaryWallet: AutoDeployAddress = {
        workchain: BASECHAIN,
        stateInit: {
            code: quasarWalletCompiledCode(),
            data: quasarWalletInitData(beneficiary.address, master.address),
        },
    };
    val fillWallet = net.send(
        master.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: beneficiaryWallet,
            body: InternalTransfer {
                queryId: 72,
                amount: QUASAR_MAX_WALLET_AMOUNT - 1,
                from: beneficiary.address,
                responseDestination: null,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    expect(fillWallet).toHaveSuccessfulTx<InternalTransfer>({
        to: beneficiaryWallet.calculateAddress(),
    });

    val claim = net.send(
        beneficiary.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: master.address,
            body: ClaimReferralRewards {},
        }),
    );
    expect(claim).toHaveSuccessfulTx<ClaimReferralRewards>({ to: master.address });
    expect(claim).toHaveFailedTx<InternalTransfer>({
        to: beneficiaryWallet.calculateAddress(),
        exitCode: 102,
    });
    expect(claim).toHaveSuccessfulTx({
        from: beneficiaryWallet.calculateAddress(),
        to: master.address,
        bounced: true,
    });

    expect(master.getReserveSnapshot().reserveBalance).toEqual(amount * 2);
    expect(master.getReserveSnapshot().referralLiability).toEqual(amount);
    expect(master.getPendingReferralReward(beneficiary.address)).toEqual(amount);

    val bouncedBody = beginCell()
        .storeUint(0xffffffff, 32)
        .storeSlice(
            InternalTransfer {
                queryId: 9223372036854775809,
                amount,
                from: master.address,
                responseDestination: master.address,
                forwardTonAmount: 0,
                forwardPayload: createEmptySlice(),
            }
            .toCell()
            .beginParse(),
        )
        .endCell();
    val replayMessage = createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("0.02"),
        dest: master.address,
        body: bouncedBody,
    }).bounced();
    val replay = net.send(beneficiaryWallet.calculateAddress(), replayMessage);
    expect(replay).toHaveSuccessfulTx({
        from: beneficiaryWallet.calculateAddress(),
        to: master.address,
        bounced: true,
    });
    expect(master.getReserveSnapshot().reserveBalance).toEqual(amount * 2);
    expect(master.getReserveSnapshot().referralLiability).toEqual(amount);
    expect(master.getPendingReferralReward(beneficiary.address)).toEqual(amount);
}
