import "@acton/env"
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarCommon"
import "@gen/QuasarWallet.code"

const TESTNET_DEPLOYER_NAME = "quasar-testnet-deployer"

// A QUASAR wallet is per owner and per master. This script deploys exactly the
// deterministic wallet StateInit used by QuasarMasterCore; it is not a
// standalone singleton wallet deployment.
fun main() {
    val broadcast = env<bool>("BROADCAST") ?? false;
    assert (broadcast == net.isBroadcasting()) throw 250;

    val owner = env<address>("OWNER_ADDRESS");
    val master = env<address>("QSR_MASTER_ADDRESS");
    assert (owner != null && master != null) throw 251;

    val walletInit = quasarWalletDeployment(owner, master, quasarWalletCompiledCode());
    val walletAddress = walletInit.calculateAddress();
    if (!broadcast) {
        println(
            "DRY_RUN network=testnet module=QuasarWallet owner={} master={} wallet={}",
            owner,
            master,
            walletAddress,
        );
        return;
    }

    val expectedDeployer = env<address>("DEPLOYER_ADDRESS");
    assert (expectedDeployer != null) throw 252;
    val deployer = scripts.wallet(TESTNET_DEPLOYER_NAME);
    assert (deployer.address == expectedDeployer) throw 253;
    assert (scripts.fetchAccountState(walletAddress) == null) throw 254;

    // The empty-body top-up initializes the deterministic wallet without
    // minting tokens or changing Core supply. Its 1 testnet TON is held by the
    // wallet account; callers must use a disposable testnet deployer.
    val sent = net.send(
        deployer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: walletInit,
        }),
    );
    assert (sent.waitForFirstTransaction() != null) throw 255;
    println(
        "TESTNET_BROADCAST_SUBMITTED module=QuasarWallet owner={} master={} wallet={}",
        owner,
        master,
        walletAddress,
    );
}
