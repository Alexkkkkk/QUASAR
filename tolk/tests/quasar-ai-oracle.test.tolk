import "@acton/crypto"
import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarAIOracle"
import "@wrappers/QuasarAIOracle.gen"

fun aiOracleTestKeyPair(): KeyPair {
    // Deterministic test-only key; never use this seed or key in a deployment.
    return crypto.seedToKeyPair(0x51415341525);
}

fun setupAiOracle(): (QuasarAIOracle, Treasury, Treasury) {
    val testKeyPair = aiOracleTestKeyPair();
    val owner = testing.treasury("ai-oracle-owner");
    val outsider = testing.treasury("ai-oracle-outsider");
    val oracle = QuasarAIOracle.fromStorage(
        newQuasarAiOracleStorage(
            owner.address,
            testKeyPair.publicKey,
            300,
        ),
    );

    // Initialize the contract with an owner-authenticated message. The oracle
    // intentionally has no asset-moving deploy path or implicit AI authority.
    val initialized = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: { workchain: oracle.address.getWorkchain(), stateInit: oracle.stateInit! },
            body: SetAiPaused { paused: true },
        }),
    );
    expect(initialized).toHaveSuccessfulTx<SetAiPaused>({
        from: owner.address,
        to: oracle.address,
    });

    return (oracle, owner, outsider);
}

get fun `test AI oracle: only owner can propose a signer rotation`() {
    val (oracle, owner, outsider) = setupAiOracle();
    val forged = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiSigner { publicKey: 987654321 },
        }),
    );
    expect(forged).toHaveFailedTx<SetAiSigner>({
        from: outsider.address,
        to: oracle.address,
        exitCode: 2100,
    });

    val proposal = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiSigner { publicKey: 987654321 },
        }),
    );
    expect(proposal).toHaveSuccessfulTx<SetAiSigner>({
        from: owner.address,
        to: oracle.address,
    });
}

get fun `test AI oracle: signer activation is delayed and owner controlled`() {
    testing.setNow(1000);
    val (oracle, owner, outsider) = setupAiOracle();

    val proposal = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiSigner { publicKey: 987654321 },
        }),
    );
    expect(proposal).toHaveSuccessfulTx<SetAiSigner>({ to: oracle.address });

    val earlyActivation = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: ActivateAiSigner {},
        }),
    );
    expect(earlyActivation).toHaveFailedTx<ActivateAiSigner>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2105,
    });

    val forgedActivation = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: ActivateAiSigner {},
        }),
    );
    expect(forgedActivation).toHaveFailedTx<ActivateAiSigner>({
        from: outsider.address,
        to: oracle.address,
        exitCode: 2103,
    });

    testing.setNow(87400);
    val activation = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: ActivateAiSigner {},
        }),
    );
    expect(activation).toHaveSuccessfulTx<ActivateAiSigner>({
        from: owner.address,
        to: oracle.address,
    });

    val duplicate = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiSigner { publicKey: 987654321 },
        }),
    );
    expect(duplicate).toHaveFailedTx<SetAiSigner>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2102,
    });
}

get fun `test AI oracle: owner can cancel pending signer rotation and outsider cannot`() {
    val (oracle, owner, outsider) = setupAiOracle();

    val proposal = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiSigner { publicKey: 987654321 },
        }),
    );
    expect(proposal).toHaveSuccessfulTx<SetAiSigner>({ to: oracle.address });

    val forgedCancellation = net.send(
        outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: CancelAiSignerRotation {},
        }),
    );
    expect(forgedCancellation).toHaveFailedTx<CancelAiSignerRotation>({
        from: outsider.address,
        to: oracle.address,
        exitCode: 2106,
    });

    val cancellation = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: CancelAiSignerRotation {},
        }),
    );
    expect(cancellation).toHaveSuccessfulTx<CancelAiSignerRotation>({
        from: owner.address,
        to: oracle.address,
    });

    val activationAfterCancellation = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: ActivateAiSigner {},
        }),
    );
    expect(activationAfterCancellation).toHaveFailedTx<ActivateAiSigner>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2104,
    });
}

get fun `test AI oracle: cancellation without a pending signer is rejected`() {
    val (oracle, owner, _) = setupAiOracle();
    val cancellation = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: CancelAiSignerRotation {},
        }),
    );
    expect(cancellation).toHaveFailedTx<CancelAiSignerRotation>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2107,
    });
}

get fun `test AI oracle: new storage starts paused with no pending signer`() {
    val storage = newQuasarAiOracleStorage(
        address("0:1111111111111111111111111111111111111111111111111111111111111111"),
        123456789,
        300,
    );
    expect(storage.paused).toEqual(true);
    expect(storage.signerPublicKey).toEqual(123456789);
    expect(storage.pendingSignerPublicKey).toEqual(0);
    expect(storage.signerActivationAt).toEqual(0);
    expect(storage.lastNonce).toEqual(0);
    expect(storage.hasAssessment).toEqual(false);

    val decoded = QuasarAiOracleStorage.fromCell(storage.toCell());
    expect(decoded.pendingSignerPublicKey).toEqual(0);
    expect(decoded.signerActivationAt).toEqual(0);
    expect(decoded.maxValiditySeconds).toEqual(300);
}

get fun `test AI oracle: signer proposal and activation have distinct stable opcodes`() {
    val proposal = SetAiSigner { publicKey: 0x123456789abcdef };
    val activation = ActivateAiSigner {};
    val cancellation = CancelAiSignerRotation {};
    var proposalWire = proposal.toCell().beginParse();
    var activationWire = activation.toCell().beginParse();
    var cancellationWire = cancellation.toCell().beginParse();

    expect(proposalWire.loadUint(32)).toEqual(0x51414902);
    expect(proposalWire.loadUint(256)).toEqual(0x123456789abcdef);
    proposalWire.assertEnd();

    expect(activationWire.loadUint(32)).toEqual(0x51414904);
    activationWire.assertEnd();

    expect(cancellationWire.loadUint(32)).toEqual(0x51414905);
    cancellationWire.assertEnd();
}

get fun `test AI oracle: assessment scores preserve basis-point boundaries`() {
    val assessment = AiOracleAssessment {
        nonce: 1,
        validUntil: 2000000000,
        actionHash: 0x1234,
        riskScore: 10000,
        confidence: 0,
        modelHash: 0x5678,
    };
    val decoded = AiOracleAssessment.fromCell(assessment.toCell());
    expect(decoded.riskScore).toEqual(10000);
    expect(decoded.confidence).toEqual(0);
    expect(decoded.actionHash).toEqual(0x1234);
    expect(decoded.modelHash).toEqual(0x5678);
}

get fun `test AI oracle: invalid assessment signature is rejected without consuming nonce`() {
    testing.setNow(1000);
    val (oracle, owner, _) = setupAiOracle();

    val unpause = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiPaused { paused: false },
        }),
    );
    expect(unpause).toHaveSuccessfulTx<SetAiPaused>({ to: oracle.address });

    val rejected = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SubmitAiAssessment {
                nonce: 1,
                validUntil: 1100,
                actionHash: 0x1234,
                riskScore: 8500,
                confidence: 9500,
                modelHash: 0x5678,
                signature: beginCell().storeUint(0, 256).storeUint(0, 256).endCell(),
            },
        }),
    );
    expect(rejected).toHaveFailedTx<SubmitAiAssessment>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2128,
    });

    val (currentOwner, signerKey, maxValidity, paused, lastNonce) = oracle.getAiOracleConfig();
    expect(currentOwner).toEqual(owner.address);
    expect(signerKey).toEqual(aiOracleTestKeyPair().publicKey);
    expect(maxValidity).toEqual(300);
    expect(paused).toEqual(false);
    expect(lastNonce).toEqual(0);
    val (hasAssessment, _latest) = oracle.getLatestAiAssessment();
    expect(hasAssessment).toEqual(false);
}

get fun `test AI oracle: valid Ed25519 assessment is accepted and advances nonce`() {
    testing.setNow(1000);
    val (oracle, owner, _) = setupAiOracle();
    val keyPair = aiOracleTestKeyPair();

    val unpause = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiPaused { paused: false },
        }),
    );
    expect(unpause).toHaveSuccessfulTx<SetAiPaused>({ to: oracle.address });

    val payload = beginCell()
        .storeUint(0x51534149, 32)
        .storeAddress(oracle.address)
        .storeInt(currentNetworkGlobalId(), 32)
        .storeUint(1, 64)
        .storeUint(1100, 32)
        .storeUint(0x1234, 256)
        .storeUint(8500, 16)
        .storeUint(9500, 16)
        .storeUint(0x5678, 256)
        .endCell();
    val signature = crypto.rawSign(keyPair.privateKey, payload.hash());

    val accepted = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SubmitAiAssessment {
                nonce: 1,
                validUntil: 1100,
                actionHash: 0x1234,
                riskScore: 8500,
                confidence: 9500,
                modelHash: 0x5678,
                signature: beginCell().storeSlice(signature).endCell(),
            },
        }),
    );
    expect(accepted).toHaveSuccessfulTx<SubmitAiAssessment>({
        from: owner.address,
        to: oracle.address,
    });

    val (_, _, _, paused, lastNonce) = oracle.getAiOracleConfig();
    expect(paused).toEqual(false);
    expect(lastNonce).toEqual(1);
    val (hasAssessment, latest) = oracle.getLatestAiAssessment();
    expect(hasAssessment).toEqual(true);
    expect(latest.nonce).toEqual(1);
    expect(latest.actionHash).toEqual(0x1234);
    expect(latest.riskScore).toEqual(8500);
    expect(latest.confidence).toEqual(9500);
    expect(latest.modelHash).toEqual(0x5678);
}

get fun `test AI oracle: tampered assessment payload and duplicate nonce are rejected`() {
    testing.setNow(1000);
    val (oracle, owner, _) = setupAiOracle();
    val keyPair = aiOracleTestKeyPair();

    val unpause = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SetAiPaused { paused: false },
        }),
    );
    expect(unpause).toHaveSuccessfulTx<SetAiPaused>({ to: oracle.address });

    val payload = beginCell()
        .storeUint(0x51534149, 32)
        .storeAddress(oracle.address)
        .storeInt(currentNetworkGlobalId(), 32)
        .storeUint(1, 64)
        .storeUint(1100, 32)
        .storeUint(0x1234, 256)
        .storeUint(8500, 16)
        .storeUint(9500, 16)
        .storeUint(0x5678, 256)
        .endCell();
    val signature = crypto.rawSign(keyPair.privateKey, payload.hash());

    val tampered = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SubmitAiAssessment {
                nonce: 1,
                validUntil: 1100,
                actionHash: 0x9999,
                riskScore: 8500,
                confidence: 9500,
                modelHash: 0x5678,
                signature: beginCell().storeSlice(signature).endCell(),
            },
        }),
    );
    expect(tampered).toHaveFailedTx<SubmitAiAssessment>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2128,
    });

    // A valid signature from another TON global ID must not replay here.
    val otherNetworkPayload = beginCell()
        .storeUint(0x51534149, 32)
        .storeAddress(oracle.address)
        .storeInt(currentNetworkGlobalId() + 1, 32)
        .storeUint(1, 64)
        .storeUint(1100, 32)
        .storeUint(0x1234, 256)
        .storeUint(8500, 16)
        .storeUint(9500, 16)
        .storeUint(0x5678, 256)
        .endCell();
    val otherNetworkSignature = crypto.rawSign(keyPair.privateKey, otherNetworkPayload.hash());
    val crossNetworkReplay = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SubmitAiAssessment {
                nonce: 1,
                validUntil: 1100,
                actionHash: 0x1234,
                riskScore: 8500,
                confidence: 9500,
                modelHash: 0x5678,
                signature: beginCell().storeSlice(otherNetworkSignature).endCell(),
            },
        }),
    );
    expect(crossNetworkReplay).toHaveFailedTx<SubmitAiAssessment>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2128,
    });

    val duplicate = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SubmitAiAssessment {
                nonce: 1,
                validUntil: 1100,
                actionHash: 0x1234,
                riskScore: 8500,
                confidence: 9500,
                modelHash: 0x5678,
                signature: beginCell().storeSlice(signature).endCell(),
            },
        }),
    );
    // The nonce is still unused because the tampered payload did not verify;
    // a correctly signed payload is accepted once, then the same nonce is rejected.
    expect(duplicate).toHaveSuccessfulTx<SubmitAiAssessment>({ to: oracle.address });

    val replay = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: oracle.address,
            body: SubmitAiAssessment {
                nonce: 1,
                validUntil: 1100,
                actionHash: 0x1234,
                riskScore: 8500,
                confidence: 9500,
                modelHash: 0x5678,
                signature: beginCell().storeSlice(signature).endCell(),
            },
        }),
    );
    expect(replay).toHaveFailedTx<SubmitAiAssessment>({
        from: owner.address,
        to: oracle.address,
        exitCode: 2122,
    });
}
