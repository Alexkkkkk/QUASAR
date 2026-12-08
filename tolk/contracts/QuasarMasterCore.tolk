import "QuasarCommon"

// Deployable core of QUASAR Jetton Master.
// Governance, AI, staking and buyback remain in the legacy QuasarMaster module
// until they are migrated behind explicit cross-contract interfaces.

const CORE_ZERO_ADDRESS: address = address("0:0000000000000000000000000000000000000000000000000000000000000000")

struct CoreJettonData {
    totalSupply: int257
    mintable: bool
    adminAddress: address
    jettonContent: cell
    jettonWalletCode: cell
}

@overflow1023_policy("suppress")
struct QuasarMasterCoreStorage {
    totalSupply: coins
    maxSupply: coins
    mintable: bool
    owner: address
    content: cell
    walletCode: cell
}

fun QuasarMasterCoreStorage.load(): QuasarMasterCoreStorage {
    return QuasarMasterCoreStorage.fromCell(contract.getData());
}

fun QuasarMasterCoreStorage.save(self) {
    contract.setData(self.toCell());
}

fun newQuasarMasterCoreStorage(
    owner: address,
    content: cell,
    walletCode: cell,
): QuasarMasterCoreStorage {
    return {
        totalSupply: 0,
        maxSupply: QUASAR_MAX_SUPPLY,
        mintable: true,
        owner,
        content,
        walletCode,
    };
}

fun newQuasarMasterCoreStorageAt(
    owner: address,
    content: cell,
    walletCode: cell,
    _now: int,
): QuasarMasterCoreStorage {
    return newQuasarMasterCoreStorage(owner, content, walletCode);
}

fun sendCoreMint(to: address, amount: coins, walletCode: cell) {
    val marker = beginCell().storeUint(QUASAR_MINT_TRANSFER_MARKER, 32).endCell().beginParse();
    val transfer = createMessage({
        bounce: BounceMode.Only256BitsOfBody,
        dest: quasarWalletDeployment(to, contract.getAddress(), walletCode),
        value: grams("0.02"),
        body: InternalTransfer {
            queryId: 18446744073709551615,
            amount,
            from: contract.getAddress(),
            responseDestination: contract.getAddress(),
            forwardTonAmount: 0,
            forwardPayload: marker,
        },
    });
    transfer.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

type AllowedMessageToQuasarMasterCore = Mint | BurnNotification | ProvideWalletAddress

contract QuasarMasterCore {
    author: "QUASAR"
    version: "3.0.0-tolk-core"
    description: "Compact QUASAR Jetton Master core"
    storage: QuasarMasterCoreStorage
    incomingMessages: AllowedMessageToQuasarMasterCore
}

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy AllowedMessageToQuasarMasterCore.fromSlice(in.body);
    match (msg) {
        Mint => {
            var s = QuasarMasterCoreStorage.load();
            assert (in.senderAddress == s.owner) throw 1000;
            assert (s.mintable && msg.amount > 0 && !isZeroAddress(msg.receiver)) throw 1001;
            assert (msg.amount <= QUASAR_MAX_TX_AMOUNT) throw 1002;
            assert (s.totalSupply + msg.amount <= s.maxSupply) throw 1003;
            s.totalSupply += msg.amount;
            s.save();
            sendCoreMint(msg.receiver, msg.amount, s.walletCode);
        }
        BurnNotification => {
            var s = QuasarMasterCoreStorage.load();
            assert (msg.amount > 0 && msg.amount <= s.totalSupply) throw 1010;
            val wallet = quasarWalletAddress(
                msg.sender,
                contract.getAddress(),
                s.walletCode,
            );
            assert (in.senderAddress == wallet) throw 1011;
            s.totalSupply -= msg.amount;
            s.save();
            val confirmation = createMessage({
                bounce: BounceMode.NoBounce,
                dest: wallet,
                value: 0,
                body: BurnConfirmed { queryId: msg.queryId },
            });
            confirmation.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_IGNORE_ERRORS);
            if (msg.responseDestination != null && !isZeroAddress(msg.responseDestination)) {
                val excesses = createMessage({
                    bounce: BounceMode.NoBounce,
                    dest: msg.responseDestination,
                    value: 0,
                    body: TokenExcesses { queryId: msg.queryId },
                });
                excesses.send(
                    SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS,
                );
            }
        }
        ProvideWalletAddress => {
            assert (in.valueCoins >= grams("0.0061")) throw 1020;
            val ownerRef: Cell<any_address>? = msg.includeAddress
                ? msg.ownerAddress.toCell()
                : null;
            if (!msg.ownerAddress.isInternal()) {
                val response = createMessage({
                    bounce: BounceMode.NoBounce,
                    dest: in.senderAddress,
                    value: 0,
                    body: TakeWalletAddress {
                        queryId: msg.queryId,
                        walletAddress: createAddressNone(),
                        ownerAddress: ownerRef,
                    },
                });
                response.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
                return;
            }
            val owner = msg.ownerAddress.castToInternal();
            val wallet = quasarWalletAddress(
                owner,
                contract.getAddress(),
                QuasarMasterCoreStorage.load().walletCode,
            );
            val response = createMessage({
                bounce: BounceMode.NoBounce,
                dest: in.senderAddress,
                value: 0,
                body: TakeWalletAddress {
                    queryId: msg.queryId,
                    walletAddress: wallet as any_address,
                    ownerAddress: ownerRef,
                },
            });
            response.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
        }
    }
}

fun onBouncedMessage(_in: InMessageBounced) {
    // The core deliberately does not mutate supply on an uncorrelated bounce:
    // the 224-bit bounce prefix does not identify the intended mint receiver.
    // Wallet deployment and mint failure handling remain in the legacy master.
}

get fun get_jetton_data(): CoreJettonData {
    val s = QuasarMasterCoreStorage.load();
    return CoreJettonData {
        totalSupply: s.totalSupply as int257,
        mintable: s.mintable,
        adminAddress: s.owner,
        jettonContent: s.content,
        jettonWalletCode: s.walletCode,
    };
}

get fun get_max_supply(): int {
    return QuasarMasterCoreStorage.load().maxSupply;
}

get fun get_wallet_address(owner: address): address {
    val s = QuasarMasterCoreStorage.load();
    return quasarWalletAddress(owner, contract.getAddress(), s.walletCode);
}
