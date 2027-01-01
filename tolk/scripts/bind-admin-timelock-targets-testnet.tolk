import "@acton/env"
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarAdminTimelock"
import "@wrappers/QuasarAdminTimelock.gen"

const DEFAULT_MIN_DELAY: uint32 = 259200

// This helper is for a testnet EOA admin. A production multisig must submit
// BindManagedTargets through its own transaction interface.
fun main() {
    val broadcast = env<bool>("BROADCAST") ?? false;
    assert (broadcast == net.isBroadcasting()) throw 280;

    val admin = env<address>("ADMIN_ADDRESS");
    val master = env<address>("MASTER_ADDRESS");
    val defi = env<address>("DEFI_ADDRESS");
    val expectedTimelock = env<address>("TIMELOCK_ADDRESS");
    val delay = env<int>("MIN_DELAY") ?? (DEFAULT_MIN_DELAY as int);
    assert (admin != null && master != null && defi != null && expectedTimelock != null) throw 281;
    assert (delay >= (DEFAULT_MIN_DELAY as int) && delay <= 4294967295) throw 282;
    assert (master != zeroAddress() && defi != zeroAddress() && master != defi) throw 283;

    val timelock = QuasarAdminTimelock.fromStorage(
        newQuasarAdminTimelockStorage(admin, zeroAddress(), zeroAddress(), delay as uint32),
    );
    assert (timelock.address == expectedTimelock) throw 284;

    if (!broadcast) {
        println(
            "DRY_RUN network=testnet timelock={} master={} defi={} min_delay={} targets_remain_unbound=true",
            timelock.address,
            master,
            defi,
            delay,
        );
        println("Before broadcast, independently verify both target owner getters equal the Timelock address.");
        return;
    }

    val adminWalletName = env<string>("ADMIN_WALLET_NAME") ?? "quasar-testnet-admin";
    val adminWallet = scripts.wallet(adminWalletName);
    assert (adminWallet.address == admin) throw 285;
    assert (scripts.fetchAccountState(timelock.address) != null) throw 286;
    assert (scripts.fetchAccountState(master) != null) throw 287;
    assert (scripts.fetchAccountState(defi) != null) throw 288;

    // This is an explicit operator attestation, not an on-chain getter check.
    // The operator must first verify MasterCore.owner and DeFi.owner on-chain.
    val ownershipVerified = env<bool>("OWNERSHIP_VERIFIED") ?? false;
    assert (ownershipVerified) throw 289;

    val sent = net.send(
        adminWallet.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: timelock.address,
            body: BindManagedTargets { master, defi },
        }),
    );
    assert (sent.waitForFirstTransaction() != null) throw 290;
    println(
        "TESTNET_BIND_SUBMITTED timelock={} master={} defi={}",
        timelock.address,
        master,
        defi,
    );
}
