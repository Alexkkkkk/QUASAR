// Testnet-only rehearsal helper. Broadcast is disabled unless explicitly armed.
import "@acton/env"
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarCommon"
import "@gen/QuasarWallet.code"

const TESTNET_DEPLOYER_NAME = "quasar-testnet-deployer"
const DEFAULT_TRANSFER_AMOUNT: coins = 500000000
const DEFAULT_FORWARD_TON: coins = 50000000
const ATTACHED_TON: coins = 200000000

fun main() {
    val broadcast = env<bool>("BROADCAST") ?? false;
    assert (broadcast == net.isBroadcasting()) throw 250;
    assert (env<bool>("TRANSFER_ARMED") ?? false) throw 251;

    val master = env<address>("TRANSFER_MASTER");
    val senderOwner = env<address>("TRANSFER_SENDER");
    val receiver = env<address>("TRANSFER_RECEIVER");
    val amount = env<coins>("TRANSFER_AMOUNT") ?? DEFAULT_TRANSFER_AMOUNT;
    val queryId = env<uint64>("TRANSFER_QUERY_ID");
    assert (master != null && senderOwner != null && receiver != null) throw 252;
    assert (queryId != null) throw 253;
    assert (amount > 0) throw 254;
    assert (senderOwner != receiver) throw 255;

    val deployer = scripts.wallet(TESTNET_DEPLOYER_NAME);
    assert (deployer.address == senderOwner) throw 256;

    val sourceWallet = quasarWalletDeployment(
        senderOwner,
        master,
        quasarWalletCompiledCode(),
    );
    val sent = net.send(
        deployer.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: ATTACHED_TON,
            dest: sourceWallet,
            body: TokenTransfer {
                queryId,
                amount,
                destination: receiver,
                responseDestination: deployer.address,
                customPayload: null,
                forwardTonAmount: DEFAULT_FORWARD_TON,
                forwardPayload: createEmptySlice(),
            },
        }),
    );
    assert (sent.waitForFirstTransaction() != null) throw 257;
    println(
        "TESTNET_TRANSFER_SUBMITTED query_id={} amount_base_units={} sender={} receiver={} master={}",
        queryId,
        amount,
        senderOwner,
        receiver,
        master,
    );
}
