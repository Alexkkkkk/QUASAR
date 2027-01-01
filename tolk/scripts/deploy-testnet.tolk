import "@acton/env"
// Deterministic QUASAR Master testnet deployment entry point.
// StateInit is constructed by the pinned Tolk/Acton implementation itself;
// this deliberately avoids relying on the incomplete third-party TypeScript
// custom-serializer wrappers. No broadcast happens unless both BROADCAST=1 and
// the TypeScript runner's hard-coded `acton script --net testnet` are supplied.
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarMasterCore"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarMasterCore.gen"

const TESTNET_DEPLOYER_NAME = "quasar-testnet-deployer"
const DEFAULT_METADATA_URL = "https://alexkkkkk.github.io/QUASAR/metadata.json"

fun main() {
    val broadcast = env<bool>("BROADCAST") ?? false;
    assert (broadcast == net.isBroadcasting()) throw 231;

    val metadataUrl = env<string>("METADATA_URL") ?? DEFAULT_METADATA_URL;
    val ownerOverride = env<address>("OWNER_ADDRESS");
    val stateInitTime = env<int>("STATEINIT_TIME") ?? blockchain.now();
    assert (ownerOverride != null) throw 237;
    if (broadcast) {
        // A fresh Core may intentionally be owned by the deployed Timelock.
        // Require an explicit second copy of the address to prevent accidental
        // ownership transfer caused by a mistyped OWNER_ADDRESS.
        val confirmedOwner = env<address>("CONFIRM_OWNER_ADDRESS");
        assert (confirmedOwner != null && confirmedOwner == ownerOverride) throw 235;
    }
    val ownerAddress = ownerOverride;
    val content = beginCell().storeUint(1, 8).storeString(metadataUrl).endCell();
    val master = QuasarMasterCore.fromStorage(
        newQuasarMasterCoreStorageAt(
            ownerAddress,
            content,
            quasarWalletCompiledCode(),
            stateInitTime,
        ),
    );

    if (!broadcast) {
        println("DRY_RUN network=testnet time={} master={}", stateInitTime, master.address);
    } else {
        val deployer = scripts.wallet(TESTNET_DEPLOYER_NAME);
        val expectedDeployer = env<address>("DEPLOYER_ADDRESS");
        assert (expectedDeployer != null && deployer.address == expectedDeployer) throw 236;
        val existing = scripts.fetchAccountState(master.address);
        assert (existing == null) throw 233;

        val sent = net.send(
            deployer.address,
            createMessage({
                bounce: BounceMode.NoBounce,
                value: grams("1"),
                dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            }),
        );
        assert (sent.waitForFirstTransaction() != null) throw 234;
        println("TESTNET_BROADCAST_SUBMITTED time={} master={}", stateInitTime, master.address);
    }
}
