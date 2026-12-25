// QUASAR on-chain health registry.
// It records authenticated, time-bounded module health attestations.
// Test execution remains off-chain in Acton; this contract never executes tests,
// moves assets, or treats an untrusted observer's claim as protocol truth.

const QHR_DOMAIN: uint32 = 0x51485231 // "QHR1"
const QHR_MODULE_MASTER: uint8 = 1
const QHR_MODULE_DEFI: uint8 = 2
const QHR_MODULE_STAKING: uint8 = 3
const QHR_MODULE_REFERRAL: uint8 = 4
const QHR_MODULE_TIMELOCK: uint8 = 5

// 1 = healthy, 2 = degraded, 3 = failed. Zero means no report yet.
struct ModuleHealthRecord {
    reporter: address
    nonce: uint64
    checkedAt: uint32
    validUntil: uint32
    status: uint8
    invariantHash: uint256
    reportHash: uint256
}

struct QuasarHealthRegistryStorage {
    owner: address
    maxValiditySeconds: uint32
    modules: map<int257, Cell<ModuleHealthRecord>>
}

fun QuasarHealthRegistryStorage.load(): QuasarHealthRegistryStorage {
    return QuasarHealthRegistryStorage.fromCell(contract.getData());
}

fun QuasarHealthRegistryStorage.save(self) {
    contract.setData(self.toCell());
}

fun newQuasarHealthRegistryStorage(
    owner: address,
    maxValiditySeconds: uint32,
): QuasarHealthRegistryStorage {
    return {
        owner,
        maxValiditySeconds,
        modules: [],
    };
}

struct (0x51485201) SetHealthReporter {
    moduleId: uint8
    reporter: address
}

struct (0x51485202) SubmitModuleHealth {
    moduleId: uint8
    nonce: uint64
    checkedAt: uint32
    validUntil: uint32
    status: uint8
    invariantHash: uint256
}

type AllowedHealthRegistryMessage =
    | SetHealthReporter
    | SubmitModuleHealth

contract QuasarHealthRegistry {
    author: "QUASAR"
    version: "1.0.0-health-registry"
    description: "Authenticated module health attestation registry"
    storage: QuasarHealthRegistryStorage
    incomingMessages: AllowedHealthRegistryMessage
}

fun isZeroHealthAddress(value: address): bool {
    val (workchain, hash) = value.getWorkchainAndHash();
    return workchain == 0 && hash == 0;
}

fun isSupportedHealthModule(moduleId: uint8): bool {
    return moduleId >= QHR_MODULE_MASTER && moduleId <= QHR_MODULE_TIMELOCK;
}

fun healthRecord(
    modules: map<int257, Cell<ModuleHealthRecord>>,
    moduleId: uint8,
): ModuleHealthRecord? {
    val found = modules.get(moduleId as int257);
    return found.isFound ? found.loadValue().load() : null;
}

fun moduleHealthReportHash(
    moduleId: uint8,
    nonce: uint64,
    checkedAt: uint32,
    validUntil: uint32,
    status: uint8,
    invariantHash: uint256,
    reporter: address,
): uint256 {
    return beginCell()
        .storeUint(QHR_DOMAIN, 32)
        .storeAddress(contract.getAddress())
        .storeUint(moduleId, 8)
        .storeUint(nonce, 64)
        .storeUint(checkedAt, 32)
        .storeUint(validUntil, 32)
        .storeUint(status, 8)
        .storeUint(invariantHash, 256)
        .storeAddress(reporter)
        .endCell()
        .hash();
}

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy AllowedHealthRegistryMessage.fromSlice(in.body);
    match (msg) {
        SetHealthReporter => {
            var s = QuasarHealthRegistryStorage.load();
            assert (in.senderAddress == s.owner) throw 2200;
            assert (isSupportedHealthModule(msg.moduleId)) throw 2201;
            val old = healthRecord(s.modules, msg.moduleId);
            if (old == null) {
                s
                    .modules
                    .set(
                        msg.moduleId as int257,
                        ModuleHealthRecord {
                            reporter: msg.reporter,
                            nonce: 0,
                            checkedAt: 0,
                            validUntil: 0,
                            status: 0,
                            invariantHash: 0,
                            reportHash: 0,
                        }.toCell(),
                    );
            } else {
                s
                    .modules
                    .set(
                        msg.moduleId as int257,
                        ModuleHealthRecord {
                            reporter: msg.reporter,
                            nonce: old.nonce,
                            checkedAt: old.checkedAt,
                            validUntil: old.validUntil,
                            status: old.status,
                            invariantHash: old.invariantHash,
                            reportHash: old.reportHash,
                        }.toCell(),
                    );
            }
            s.save();
        }
        SubmitModuleHealth => {
            var s = QuasarHealthRegistryStorage.load();
            assert (isSupportedHealthModule(msg.moduleId)) throw 2210;
            val old = healthRecord(s.modules, msg.moduleId);
            assert (old != null) throw 2211;
            assert (!isZeroHealthAddress(old.reporter)) throw 2212;
            assert (in.senderAddress == old.reporter) throw 2213;
            assert (msg.nonce > old.nonce) throw 2214;
            assert (msg.status >= 1 && msg.status <= 3) throw 2215;
            assert (msg.checkedAt <= blockchain.now()) throw 2216;
            assert (msg.validUntil > blockchain.now()) throw 2217;
            assert (msg.validUntil > msg.checkedAt) throw 2218;
            assert (msg.validUntil - msg.checkedAt <= s.maxValiditySeconds) throw 2219;
            assert (msg.validUntil <= blockchain.now() + s.maxValiditySeconds) throw 2220;

            val reportHash = moduleHealthReportHash(
                msg.moduleId,
                msg.nonce,
                msg.checkedAt,
                msg.validUntil,
                msg.status,
                msg.invariantHash,
                in.senderAddress,
            );
            s
                .modules
                .set(
                    msg.moduleId as int257,
                    ModuleHealthRecord {
                        reporter: in.senderAddress,
                        nonce: msg.nonce,
                        checkedAt: msg.checkedAt,
                        validUntil: msg.validUntil,
                        status: msg.status,
                        invariantHash: msg.invariantHash,
                        reportHash,
                    }.toCell(),
                );
            s.save();
        }
    }
}

get fun getModuleHealth(moduleId: uint8): ModuleHealthRecord? {
    return healthRecord(QuasarHealthRegistryStorage.load().modules, moduleId);
}

get fun getProtocolHealth(): (uint32, uint32, uint32, uint32, uint32) {
    val s = QuasarHealthRegistryStorage.load();
    var configured: uint32 = 0;
    var healthy: uint32 = 0;
    var degraded: uint32 = 0;
    var failed: uint32 = 0;
    var stale: uint32 = 0;
    var entry = s.modules.findFirst();
    while (entry.isFound) {
        val record = entry.loadValue().load();
        if (!isZeroHealthAddress(record.reporter)) {
            configured += 1;
            if (record.validUntil <= blockchain.now()) {
                stale += 1;
            } else if (record.status == 1) {
                healthy += 1;
            } else if (record.status == 2) {
                degraded += 1;
            } else if (record.status == 3) {
                failed += 1;
            } else {
                stale += 1;
            }
        }
        entry = s.modules.iterateNext(entry);
    }
    return (configured, healthy, degraded, failed, stale);
}

get fun getHealthRegistryConfig(): (address, uint32) {
    val s = QuasarHealthRegistryStorage.load();
    return (s.owner, s.maxValiditySeconds);
}
