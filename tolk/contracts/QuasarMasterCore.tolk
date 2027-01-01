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

struct PendingCoreMint {
    receiver: address
    amount: coins
}

// Two-phase ownership transfer. Opcodes are reserved for this Core ABI and
// checked against every published ABI snapshot in the repository.
struct (0x6d7f0a21) ProposeCoreOwner {
    newOwner: address
}

struct (0x6d7f0a22) AcceptCoreOwner {}

struct (0x6d7f0a23) CancelCoreOwner {}

const CORE_OWNER_TRANSFER_DELAY: uint32 = 172800

@overflow1023_policy("suppress")
struct QuasarMasterCoreStorage {
    totalSupply: coins
    maxSupply: coins
    mintable: bool
    owner: address
    content: cell
    walletCode: cell
    nextMintQueryId: uint64
    pendingMints: map<int257, Cell<PendingCoreMint>>
    pendingOwner: address
    ownerTransferAt: uint32
    ownerTransferDelay: uint32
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
        nextMintQueryId: 0,
        pendingMints: [],
        pendingOwner: CORE_ZERO_ADDRESS,
        ownerTransferAt: 0,
        ownerTransferDelay: CORE_OWNER_TRANSFER_DELAY,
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

fun sendCoreMint(to: address, amount: coins, walletCode: cell, queryId: uint64) {
    val marker = beginCell().storeUint(QUASAR_MINT_TRANSFER_MARKER, 32).endCell().beginParse();
    val transfer = createMessage({
        bounce: BounceMode.Only256BitsOfBody,
        dest: quasarWalletDeployment(to, contract.getAddress(), walletCode),
        value: grams("0.02"),
        body: InternalTransfer {
            queryId,
            amount,
            from: contract.getAddress(),
            responseDestination: contract.getAddress(),
            forwardTonAmount: 0,
            forwardPayload: marker,
        },
    });
    transfer.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

type AllowedMessageToQuasarMasterCore =
    | Mint
    | BurnNotification
    | ProvideWalletAddress
    | TokenExcesses
    | ProposeCoreOwner
    | AcceptCoreOwner
    | CancelCoreOwner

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
        ProposeCoreOwner => {
            var s = QuasarMasterCoreStorage.load();
            assert (in.senderAddress == s.owner) throw 1000;
            assert (msg.newOwner != CORE_ZERO_ADDRESS && msg.newOwner != s.owner) throw 1005;
            s.pendingOwner = msg.newOwner;
            s.ownerTransferAt = (blockchain.now() + s.ownerTransferDelay) as uint32;
            s.save();
        }
        AcceptCoreOwner => {
            var s = QuasarMasterCoreStorage.load();
            assert (s.pendingOwner != CORE_ZERO_ADDRESS) throw 1006;
            assert (in.senderAddress == s.pendingOwner) throw 1007;
            assert (blockchain.now() >= s.ownerTransferAt) throw 1008;
            s.owner = s.pendingOwner;
            s.pendingOwner = CORE_ZERO_ADDRESS;
            s.ownerTransferAt = 0;
            s.save();
        }
        CancelCoreOwner => {
            var s = QuasarMasterCoreStorage.load();
            assert (in.senderAddress == s.owner) throw 1000;
            s.pendingOwner = CORE_ZERO_ADDRESS;
            s.ownerTransferAt = 0;
            s.save();
        }
        Mint => {
            var s = QuasarMasterCoreStorage.load();
            assert (in.senderAddress == s.owner) throw 1000;
            assert (s.mintable && msg.amount > 0 && !isZeroAddress(msg.receiver)) throw 1001;
            assert (msg.amount <= QUASAR_MAX_TX_AMOUNT) throw 1002;
            assert (s.totalSupply + msg.amount <= s.maxSupply) throw 1003;
            assert (s.nextMintQueryId < 18446744073709551615) throw 1004;
            s.nextMintQueryId += 1;
            val mintQueryId = s.nextMintQueryId;
            s.totalSupply += msg.amount;
            s
                .pendingMints
                .set(
                    mintQueryId as int257,
                    PendingCoreMint {
                        receiver: msg.receiver,
                        amount: msg.amount,
                    }.toCell(),
                );
            s.save();
            sendCoreMint(msg.receiver, msg.amount, s.walletCode, mintQueryId);
        }
        TokenExcesses => {
            var s = QuasarMasterCoreStorage.load();
            val pendingCell = s.pendingMints.get(msg.queryId as int257);
            assert (pendingCell.isFound) throw 1303;
            val pending = PendingCoreMint.fromCell(pendingCell.loadValue());
            val expectedWallet = quasarWalletAddress(
                pending.receiver,
                contract.getAddress(),
                s.walletCode,
            );
            assert (in.senderAddress == expectedWallet) throw 1301;
            s.pendingMints.delete(msg.queryId as int257);
            s.save();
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

fun onBouncedMessage(in: InMessageBounced) {
    var body = in.bouncedBody;
    body.skipBouncedPrefix();
    if (body.remainingBitsCount() < 32) {
        throw 1300;
    }
    val opcode = body.loadUint(32);
    if (opcode != 0x178d4519) {
        throw 1300;
    }
    if (body.remainingBitsCount() < 64) {
        throw 1300;
    }
    val queryId = body.loadUint(64) as uint64;
    val amount = body.loadCoins();
    var s = QuasarMasterCoreStorage.load();
    val pendingCell = s.pendingMints.get(queryId as int257);
    assert (pendingCell.isFound) throw 1300;
    val pending = PendingCoreMint.fromCell(pendingCell.loadValue());
    val expectedWallet = quasarWalletAddress(
        pending.receiver,
        contract.getAddress(),
        s.walletCode,
    );
    assert (in.senderAddress == expectedWallet && amount == pending.amount) throw 1301;
    assert (s.totalSupply >= amount) throw 1302;
    s.pendingMints.delete(queryId as int257);
    s.totalSupply -= amount;
    s.save();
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

get fun get_pending_owner(): address {
    return QuasarMasterCoreStorage.load().pendingOwner;
}

get fun get_owner_transfer_at(): int {
    return QuasarMasterCoreStorage.load().ownerTransferAt;
}

get fun get_wallet_address(owner: address): address {
    val s = QuasarMasterCoreStorage.load();
    return quasarWalletAddress(owner, contract.getAddress(), s.walletCode);
}
