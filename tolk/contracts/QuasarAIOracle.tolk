// QUASAR AI Oracle: verifies signed, time-bounded AI risk attestations.
// The model runs off-chain; TVM verifies only deterministic cryptographic proofs.
// This contract never transfers assets and never grants AI authority over funds.

const QAI_DOMAIN: uint32 = 0x51534149 // "QSAI"
const QAI_MAX_SCORE: uint16 = 10000

struct AIOracleAssessment {
    nonce: uint64
    validUntil: uint32
    actionHash: uint256
    riskScore: uint16
    confidence: uint16
    modelHash: uint256
}

@overflow1023_policy("suppress")
struct QuasarAIOracleStorage {
    owner: address
    signerPublicKey: uint256
    maxValiditySeconds: uint32
    paused: bool
    lastNonce: uint64
    hasAssessment: bool
    latest: AIOracleAssessment
}

fun QuasarAIOracleStorage.load(): QuasarAIOracleStorage {
    return QuasarAIOracleStorage.fromCell(contract.getData());
}

fun QuasarAIOracleStorage.save(self) {
    contract.setData(self.toCell());
}

fun newQuasarAIOracleStorage(
    owner: address,
    signerPublicKey: uint256,
    maxValiditySeconds: uint32,
): QuasarAIOracleStorage {
    return {
        owner,
        signerPublicKey,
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

struct (0x51414901) SubmitAIAssessment {
    nonce: uint64
    validUntil: uint32
    actionHash: uint256
    riskScore: uint16
    confidence: uint16
    modelHash: uint256
    signature: cell
}

struct (0x51414902) SetAISigner {
    publicKey: uint256
}

struct (0x51414903) SetAIPaused {
    paused: bool
}

type AllowedMessageToQuasarAIOracle = SubmitAIAssessment | SetAISigner | SetAIPaused

contract QuasarAIOracle {
    author: "QUASAR"
    version: "1.0.0-ai-attestation"
    description: "QUASAR signed AI risk attestation registry"
    storage: QuasarAIOracleStorage
    incomingMessages: AllowedMessageToQuasarAIOracle
}

fun onInternalMessage(in: InMessage) {
    val msg = lazy AllowedMessageToQuasarAIOracle.fromSlice(in.body);
    match (msg) {
        SetAISigner => {
            var s = QuasarAIOracleStorage.load();
            assert (in.senderAddress == s.owner) throw 2100;
            assert (msg.publicKey != 0) throw 2101;
            s.signerPublicKey = msg.publicKey;
            s.save();
        }
        SetAIPaused => {
            var s = QuasarAIOracleStorage.load();
            assert (in.senderAddress == s.owner) throw 2110;
            s.paused = msg.paused;
            s.save();
        }
        SubmitAIAssessment => {
            var s = QuasarAIOracleStorage.load();
            assert (!s.paused) throw 2120;
            assert (s.signerPublicKey != 0) throw 2121;
            assert (msg.nonce > s.lastNonce) throw 2122;
            assert (msg.riskScore <= QAI_MAX_SCORE) throw 2123;
            assert (msg.confidence <= QAI_MAX_SCORE) throw 2124;
            assert (msg.validUntil >= blockchain.now()) throw 2125;
            assert (msg.validUntil <= blockchain.now() + s.maxValiditySeconds) throw 2126;

            // Bind the signature to this contract, protocol domain, exact action,
            // model version, score, confidence, nonce and expiry. This prevents
            // cross-contract replay and substitution of an assessment payload.
            val signedPayload = beginCell()
                .storeUint(QAI_DOMAIN, 32)
                .storeAddress(contract.getAddress())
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

get fun getLatestAIAssessment(): (bool, AIOracleAssessment) {
    val s = QuasarAIOracleStorage.load();
    return (s.hasAssessment, s.latest);
}

get fun getAIOracleConfig(): (address, uint256, uint32, bool, uint64) {
    val s = QuasarAIOracleStorage.load();
    return (s.owner, s.signerPublicKey, s.maxValiditySeconds, s.paused, s.lastNonce);
}
