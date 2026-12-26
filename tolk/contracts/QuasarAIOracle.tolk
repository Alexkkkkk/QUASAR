// QUASAR AI Oracle: verifies signed, time-bounded AI risk attestations.
// The model runs off-chain; TVM verifies only deterministic cryptographic proofs.
// This contract never transfers assets and never grants AI authority over funds.

const QAI_DOMAIN: uint32 = 0x51534149 // "QSAI"
const QAI_MAX_SCORE: uint16 = 10000
const QAI_SIGNER_ROTATION_DELAY: uint32 = 86400 // 24-hour owner-controlled rotation delay

// GLOBALID binds attestations to the active TON network (mainnet, testnet, etc.).
// SAFETY: GLOBALID reads the transaction's active network ID without changing state.
@pure
fun currentNetworkGlobalId(): int
    asm "GLOBALID"

struct AiOracleAssessment {
    nonce: uint64
    validUntil: uint32
    actionHash: uint256
    riskScore: uint16
    confidence: uint16
    modelHash: uint256
}

struct QuasarAiOracleStorage {
    owner: address
    signerPublicKey: uint256
    pendingSignerPublicKey: uint256
    signerActivationAt: uint32
    maxValiditySeconds: uint32
    paused: bool
    lastNonce: uint64
    hasAssessment: bool
    latest: AiOracleAssessment
}

// Keep the fixed-width control plane in the root cell and place the 640-bit
// assessment snapshot in a reference. The previous flat layout exceeded TON's
// 1023-bit cell limit when StateInit was built.
fun QuasarAiOracleStorage.unpackFromSlice(mutate root: slice): QuasarAiOracleStorage {
    val owner = root.loadAddress();
    val signerPublicKey = root.loadUint(256);
    val pendingSignerPublicKey = root.loadUint(256);
    val signerActivationAt = root.loadUint(32) as uint32;
    val maxValiditySeconds = root.loadUint(32) as uint32;
    val paused = root.loadBool();
    val lastNonce = root.loadUint(64) as uint64;
    val hasAssessment = root.loadBool();
    val latest = AiOracleAssessment.fromCell(root.loadRef());
    root.assertEnd();
    return {
        owner,
        signerPublicKey,
        pendingSignerPublicKey,
        signerActivationAt,
        maxValiditySeconds,
        paused,
        lastNonce,
        hasAssessment,
        latest,
    };
}

fun QuasarAiOracleStorage.packToBuilder(self, mutate root: builder) {
    root.storeAddress(self.owner);
    root.storeUint(self.signerPublicKey, 256);
    root.storeUint(self.pendingSignerPublicKey, 256);
    root.storeUint(self.signerActivationAt, 32);
    root.storeUint(self.maxValiditySeconds, 32);
    root.storeBool(self.paused);
    root.storeUint(self.lastNonce, 64);
    root.storeBool(self.hasAssessment);
    root.storeRef(self.latest.toCell());
}

fun QuasarAiOracleStorage.load(): QuasarAiOracleStorage {
    return QuasarAiOracleStorage.fromCell(contract.getData());
}

fun QuasarAiOracleStorage.save(self) {
    contract.setData(self.toCell());
}

fun newQuasarAiOracleStorage(
    owner: address,
    signerPublicKey: uint256,
    maxValiditySeconds: uint32,
): QuasarAiOracleStorage {
    return {
        owner,
        signerPublicKey,
        pendingSignerPublicKey: 0,
        signerActivationAt: 0,
        maxValiditySeconds,
        paused: true,
        lastNonce: 0,
        hasAssessment: false,
        latest: {
            nonce: 0,
            validUntil: 0,
            actionHash: 0,
            riskScore: 0,
            confidence: 0,
            modelHash: 0,
        },
    };
}

struct (0x51414901) SubmitAiAssessment {
    nonce: uint64
    validUntil: uint32
    actionHash: uint256
    riskScore: uint16
    confidence: uint16
    modelHash: uint256
    signature: cell
}

struct (0x51414902) SetAiSigner {
    publicKey: uint256
}

struct (0x51414903) SetAiPaused {
    paused: bool
}

struct (0x51414904) ActivateAiSigner {}

// Owner can revoke a proposed signer before its delayed activation.
struct (0x51414905) CancelAiSignerRotation {}

type AllowedMessageToQuasarAiOracle =
    | SubmitAiAssessment
    | SetAiSigner
    | SetAiPaused
    | ActivateAiSigner
    | CancelAiSignerRotation

contract QuasarAIOracle {
    author: "QUASAR"
    version: "1.0.0-ai-attestation"
    description: "QUASAR signed AI risk attestation registry"
    storage: QuasarAiOracleStorage
    incomingMessages: AllowedMessageToQuasarAiOracle
}

fun onInternalMessage(in: InMessage) {
    val msg = lazy AllowedMessageToQuasarAiOracle.fromSlice(in.body);
    match (msg) {
        SetAiSigner => {
            var s = QuasarAiOracleStorage.load();
            assert (in.senderAddress == s.owner) throw 2100;
            assert (msg.publicKey != 0) throw 2101;
            assert (msg.publicKey != s.signerPublicKey) throw 2102;
            s.pendingSignerPublicKey = msg.publicKey;
            s.signerActivationAt = (blockchain.now() + QAI_SIGNER_ROTATION_DELAY) as uint32;
            s.save();
        }
        ActivateAiSigner => {
            var s = QuasarAiOracleStorage.load();
            assert (in.senderAddress == s.owner) throw 2103;
            assert (s.pendingSignerPublicKey != 0) throw 2104;
            assert (blockchain.now() >= s.signerActivationAt) throw 2105;
            s.signerPublicKey = s.pendingSignerPublicKey;
            s.pendingSignerPublicKey = 0;
            s.signerActivationAt = 0;
            s.save();
        }
        CancelAiSignerRotation => {
            var s = QuasarAiOracleStorage.load();
            assert (in.senderAddress == s.owner) throw 2106;
            assert (s.pendingSignerPublicKey != 0) throw 2107;
            s.pendingSignerPublicKey = 0;
            s.signerActivationAt = 0;
            s.save();
        }
        SetAiPaused => {
            var s = QuasarAiOracleStorage.load();
            assert (in.senderAddress == s.owner) throw 2110;
            s.paused = msg.paused;
            s.save();
        }
        SubmitAiAssessment => {
            var s = QuasarAiOracleStorage.load();
            assert (!s.paused) throw 2120;
            assert (s.signerPublicKey != 0) throw 2121;
            assert (msg.nonce > s.lastNonce) throw 2122;
            assert (msg.riskScore <= QAI_MAX_SCORE) throw 2123;
            assert (msg.confidence <= QAI_MAX_SCORE) throw 2124;
            assert (msg.validUntil > blockchain.now()) throw 2125;
            assert (msg.validUntil <= blockchain.now() + s.maxValiditySeconds) throw 2126;

            // Bind the signature to this contract, protocol domain, exact action,
            // model version, score, confidence, nonce and expiry. This prevents
            // cross-contract replay and substitution of an assessment payload.
            val signedPayload = beginCell()
                .storeUint(QAI_DOMAIN, 32)
                .storeAddress(contract.getAddress())
                .storeInt(currentNetworkGlobalId(), 32)
                .storeUint(msg.nonce, 64)
                .storeUint(msg.validUntil, 32)
                .storeUint(msg.actionHash, 256)
                .storeUint(msg.riskScore, 16)
                .storeUint(msg.confidence, 16)
                .storeUint(msg.modelHash, 256)
                .endCell();
            val signature = msg.signature.beginParse();
            assert (signature.remainingBitsCount() == 512) throw 2127;
            assert (signature.remainingRefsCount() == 0) throw 2127;
            assert (
                isSignatureValid(signedPayload.hash(), signature, s.signerPublicKey)
            ) throw 2128;

            s.lastNonce = msg.nonce;
            s.hasAssessment = true;
            s.latest = {
                nonce: msg.nonce,
                validUntil: msg.validUntil,
                actionHash: msg.actionHash,
                riskScore: msg.riskScore,
                confidence: msg.confidence,
                modelHash: msg.modelHash,
            };
            s.save();
        }
    }
}

get fun getLatestAIAssessment(): (bool, AiOracleAssessment) {
    val s = QuasarAiOracleStorage.load();
    return (s.hasAssessment, s.latest);
}

get fun getAIOracleConfig(): (address, uint256, uint32, bool, uint64) {
    val s = QuasarAiOracleStorage.load();
    return (s.owner, s.signerPublicKey, s.maxValiditySeconds, s.paused, s.lastNonce);
}

get fun getPendingAISigner(): (uint256, uint32, uint32) {
    val s = QuasarAiOracleStorage.load();
    return (s.pendingSignerPublicKey, s.signerActivationAt, QAI_SIGNER_ROTATION_DELAY);
}
