import "@acton/env"
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarCommon"
import "@contracts/QuasarDeFi"
import "@wrappers/QuasarDeFi.gen"

const TESTNET_DEPLOYER_NAME = "quasar-testnet-deployer"
const YEAR_SECONDS: uint32 = 31536000
const MAX_STATEINIT_TIME: uint32 = 4294967295 - YEAR_SECONDS

fun main() {
    val broadcast = env<bool>("BROADCAST") ?? false;
    assert (broadcast == net.isBroadcasting()) throw 260;

    val owner = env<address>("OWNER_ADDRESS");
    val qsrMaster = env<address>("QSR_MASTER_ADDRESS");
    val stateInitTime = env<int>("STATEINIT_TIME");
    assert (owner != null && qsrMaster != null && stateInitTime != null) throw 261;
    assert (stateInitTime >= 0 && stateInitTime <= (MAX_STATEINIT_TIME as int)) throw 262;
    val stateInitTime32 = stateInitTime as uint32;

    // The production constructor defaults use blockchain.now(). Pin every
    // time-dependent initial field to STATEINIT_TIME so dry-run and broadcast
    // derive the same address when the same values are supplied.
    var storage = newQuasarDeFiStorage(owner, qsrMaster);
    storage.farmStartTime = stateInitTime32;
    storage.farmEndTime = (stateInitTime32 + YEAR_SECONDS) as uint32;
    storage.farmLastUpdate = stateInitTime32 as int257;
    storage.lastPriceObservation = stateInitTime32;
    val defi = QuasarDeFi.fromStorage(storage);

    if (!broadcast) {
        println(
            "DRY_RUN network=testnet module=QuasarDeFi owner={} qsr_master={} stateinit_time={} address={}",
            owner,
            qsrMaster,
            stateInitTime32,
            defi.address,
        );
        return;
    }

    val expectedDeployer = env<address>("DEPLOYER_ADDRESS");
    assert (expectedDeployer != null) throw 263;
    val deployer = scripts.wallet(TESTNET_DEPLOYER_NAME);
    assert (deployer.address == expectedDeployer) throw 264;
    assert (scripts.fetchAccountState(defi.address) == null) throw 265;

    val sent = net.send(
        deployer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: { workchain: defi.address.getWorkchain(), stateInit: defi.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    assert (sent.waitForFirstTransaction() != null) throw 266;
    println(
        "TESTNET_BROADCAST_SUBMITTED module=QuasarDeFi owner={} qsr_master={} stateinit_time={} address={}",
        owner,
        qsrMaster,
        stateInitTime32,
        defi.address,
    );
}
