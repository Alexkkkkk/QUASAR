import "@acton/env"
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarCommon"

const TESTNET_DEPLOYER_NAME = "quasar-testnet-deployer"
const ONE_QSR: coins = 1000000000

fun main() {
    val broadcast = env<bool>("BROADCAST") ?? false;
    assert (broadcast == net.isBroadcasting()) throw 240;
    assert (env<bool>("MINT_ARMED") ?? false) throw 241;

    val master = env<address>("MINT_MASTER");
    val receiver = env<address>("MINT_RECEIVER");
    val owner = env<address>("MINT_OWNER");
    assert (master != null && receiver != null && owner != null) throw 242;

    val deployer = scripts.wallet(TESTNET_DEPLOYER_NAME);
    assert (deployer.address == owner) throw 243;
    assert (deployer.address == receiver) throw 244;

    val sent = net.send(
        deployer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: master,
            body: Mint {
                amount: ONE_QSR,
                receiver,
            },
        }),
    );
    assert (sent.waitForFirstTransaction() != null) throw 245;
    println(
        "TESTNET_MINT_SUBMITTED amount_base_units={} receiver={} master={}",
        ONE_QSR,
        receiver,
        master,
    );
}
