import "@acton/env"
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarAdminTimelock"
import "@wrappers/QuasarAdminTimelock.gen"

const TESTNET_DEPLOYER_NAME = "quasar-testnet-deployer"
const MINIMUM_ADMIN_DELAY: uint32 = 259200

fun main() {
    val broadcast = env<bool>("BROADCAST") ?? false;
    assert (broadcast == net.isBroadcasting()) throw 270;

    val admin = env<address>("ADMIN_ADDRESS");
    val master = env<address>("MASTER_ADDRESS");
    val defiAddress = env<address>("DEFI_ADDRESS");
    val delay = env<int>("MIN_DELAY") ?? (MINIMUM_ADMIN_DELAY as int);
    assert (admin != null && master != null && defiAddress != null) throw 271;
    assert (delay >= (MINIMUM_ADMIN_DELAY as int) && delay <= 4294967295) throw 272;
    val delay32 = delay as uint32;

    val storage = newQuasarAdminTimelockStorage(admin, master, defiAddress, delay32);
    val timelock = QuasarAdminTimelock.fromStorage(storage);
    if (!broadcast) {
        println(
            "DRY_RUN network=testnet module=QuasarAdminTimelock admin={} master={} defi={} min_delay={} address={}",
            admin,
            master,
            defiAddress,
            delay32,
            timelock.address,
        );
        return;
    }

    val expectedDeployer = env<address>("DEPLOYER_ADDRESS");
    assert (expectedDeployer != null) throw 273;
    val deployer = scripts.wallet(TESTNET_DEPLOYER_NAME);
    assert (deployer.address == expectedDeployer) throw 274;
    assert (scripts.fetchAccountState(timelock.address) == null) throw 275;

    val sent = net.send(
        deployer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: { workchain: timelock.address.getWorkchain(), stateInit: timelock.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    assert (sent.waitForFirstTransaction() != null) throw 276;
    println(
        "TESTNET_BROADCAST_SUBMITTED module=QuasarAdminTimelock admin={} master={} defi={} min_delay={} address={}",
        admin,
        master,
        defiAddress,
        delay32,
        timelock.address,
    );
}
