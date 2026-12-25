import "@acton/testing/expect"
import "@contracts/QuasarAIOracle"

fun aiOracleTestOwner(): address {
    return address("0:1111111111111111111111111111111111111111111111111111111111111111");
}

get fun `test AI oracle: new storage starts paused with no pending signer`() {
    val storage = newQuasarAiOracleStorage(aiOracleTestOwner(), 123456789, 300);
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
    var proposalWire = proposal.toCell().beginParse();
    var activationWire = activation.toCell().beginParse();
    val cancellation = CancelAiSignerRotation {};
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
