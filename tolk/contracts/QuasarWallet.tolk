import "QuasarCommon"

contract QuasarWallet {
    storage: QuasarWalletStorage
    incomingMessages: AllowedMessageToWallet
}

type AllowedMessageToWallet =
    | TokenTransfer
    | TokenBurn
    | InternalTransfer
    | PoolPayout
    | ClaimPoolPayout
    | QueryPoolPayout
    | TokenExcesses
    | TransferConfirmed
    | BurnConfirmed
    | ProvideWalletAddress

type BounceOpToHandle = InternalTransfer | FeeTransfer | BurnNotification

fun sendTokenExcesses(to: address, queryId: uint64, value: coins, mode: int) {
    val excessesMessage = createMessage({
        bounce: BounceMode.NoBounce,
        dest: to,
        value,
        body: TokenExcesses { queryId },
    });
    excessesMessage.send(mode);
}

fun sendNotification(
    owner: address,
    queryId: uint64,
    amount: coins,
    from: address,
    forwardTonAmount: coins,
    forwardPayload: slice,
) {
    val notificationMessage = createMessage({
        // The Tact reference uses bounce=true for the owner notification.
        bounce: BounceMode.Only256BitsOfBody,
        dest: owner,
        value: forwardTonAmount,
        body: TokenNotification { queryId, amount, from, forwardPayload },
    });
    notificationMessage.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_IGNORE_ERRORS);
}

fun sendInternalTransfer(
    deployment: AutoDeployAddress,
    queryId: uint64,
    amount: coins,
    from: address,
    responseDestination: address?,
    forwardTonAmount: coins,
    forwardPayload: slice,
    value: coins,
    sendMode: int,
) {
    val internalTransferMessage = createMessage({
        bounce: BounceMode.Only256BitsOfBody,
        dest: deployment,
        value,
        body: InternalTransfer {
            queryId,
            amount,
            from,
            responseDestination,
            forwardTonAmount,
            forwardPayload,
        },
    });
    internalTransferMessage.send(sendMode);
}

fun onBouncedMessage(in: InMessageBounced) {
    // Only the opcode, query ID, and amount are guaranteed in a normal TON
    // bounce. Never read trailing addresses from the 224-bit prefix.
    in.bouncedBody.skipBouncedPrefix();
    val bounced = lazy BounceOpToHandle.fromSlice(in.bouncedBody);
    var storage = QuasarWalletStorage.load();

    match (bounced) {
        InternalTransfer => {
            assert (bounced.amount > 0) throw 100;
            val queryKey: int257 = bounced.queryId as int257;

            // Route by the marker first. A normal user query ID that happens to
            // collide with a pool sequence must not consume the pool ledger.
            val marked = queryKey >= QUASAR_POOL_PAYOUT_MARKER;
            var localId: int257 = queryKey;
            var poolAmount: int257? = null;
            if (marked) {
                localId = queryKey - QUASAR_POOL_PAYOUT_MARKER;
                val poolLookup = storage.pendingPoolPayouts.get(localId);
                if (poolLookup.isFound) {
                    poolAmount = poolLookup.loadValue();
                }
            }
            if (poolAmount != null) {
                // The escrow is deliberately preserved: the beneficiary keeps
                // the claim and can retry to another destination. The amount
                // never left the escrow ledger entry, so the balance must not
                // be credited here; only the in-flight attempt marker clears.
                storage.pendingPoolPayoutClaims.delete(localId);
                storage.save();

                val beneficiaryLookup = storage.pendingPoolPayoutReceivers.get(localId);
                val beneficiary = beneficiaryLookup.isFound
                    ? beneficiaryLookup.loadValue()
                    : storage.owner;
                val failed = createMessage({
                    bounce: BounceMode.NoBounce,
                    dest: beneficiary,
                    value: 0,
                    body: PayoutFailed {
                        queryId: localId as uint64,
                        amount: bounced.amount,
                        destination: beneficiary,
                    },
                });
                failed.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS);
                return;
            }

            val responseLookup = storage.pendingResponses.get(queryKey);
            val response: address? = responseLookup.isFound ? responseLookup.loadValue() : null;
            storage.pendingResponseFees.delete(queryKey);
            storage.pendingResponses.delete(queryKey);
            storage.pendingResponseReceivers.delete(queryKey);
            // The master-bound FeeTransfer is an independent asynchronous leg.
            // Its bounce restores the fee itself; this recipient-leg bounce
            // restores only principal, never a fee the master may have credited.
            storage.balance += bounced.amount;
            storage.save();

            if (!isNoResponseAddress(response) && response! != contract.getAddress()) {
                sendTokenExcesses(
                    response!,
                    bounced.queryId,
                    0,
                    SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS,
                );
            }
        }

        FeeTransfer => {
            assert (bounced.amount > 0) throw 100;
            val queryKey: int257 = bounced.queryId as int257;
            storage.balance += bounced.amount;
            storage.pendingResponseFees.delete(queryKey);
            storage.pendingResponseReceivers.delete(queryKey);
            storage.pendingResponses.delete(queryKey);
            storage.save();
        }

        BurnNotification => {
            assert (bounced.amount > 0) throw 100;
            val queryKey: int257 = bounced.queryId as int257;
            storage.balance += bounced.amount;
            val responseLookup = storage.pendingBurnResponses.get(queryKey);
            val response: address? = responseLookup.isFound ? responseLookup.loadValue() : null;
            storage.pendingBurnResponses.delete(queryKey);
            storage.save();

            if (!isNoResponseAddress(response) && response! != contract.getAddress()) {
                sendTokenExcesses(
                    response!,
                    bounced.queryId,
                    0,
                    SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS,
                );
            }
        }
    }
}

fun onInternalMessage(in: InMessage) {
    // TON empty-body transfers are balance top-ups, not protocol messages.
    if (in.body.isEmpty()) {
        return;
    }
    val message = lazy AllowedMessageToWallet.fromSlice(in.body);

    match (message) {
        InternalTransfer => {
            var storage = QuasarWalletStorage.load();
            val derived = quasarWalletAddress(message.from, storage.master, contract.getCode());
            assert (in.senderAddress == storage.master || in.senderAddress == derived) throw 100;
            assert (message.amount > 0) throw 101;

            // Master-owned custody is aggregate accounting and is deliberately
            // exempt. Ordinary Master-funded DeFi deposits are also aggregate.
            // User credits, mint-marked credits, and escrow payouts retain the
            // per-holder cap: pool payout query IDs carry the dedicated marker.
            if (storage.owner != storage.master) {
                if (
                    message.from != storage.master ||
                    (message.queryId as int257) >= QUASAR_POOL_PAYOUT_MARKER ||
                    isMintMarkedPayload(message.forwardPayload)
                ) {
                    assert (storage.balance + message.amount <= QUASAR_MAX_WALLET_AMOUNT) throw 102;
                }
            }

            storage.balance += message.amount;
            storage.save();

            if (message.forwardTonAmount > 0) {
                sendNotification(
                    storage.owner,
                    message.queryId,
                    message.amount,
                    message.from,
                    message.forwardTonAmount,
                    message.forwardPayload,
                );
            }

            if (!isNoResponseAddress(message.responseDestination)) {
                sendTokenExcesses(
                    message.responseDestination!,
                    message.queryId,
                    0,
                    SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS,
                );
            }
        }

        TransferConfirmed => {
            var storage = QuasarWalletStorage.load();
            val receiverLookup = storage.pendingResponseReceivers.get(message.queryId as int257);
            if (!receiverLookup.isFound) {
                return;
            }
            assert (in.senderAddress == storage.master) throw 103;
            storage.pendingResponseFees.delete(message.queryId as int257);
            storage.pendingResponseReceivers.delete(message.queryId as int257);
            storage.pendingResponses.delete(message.queryId as int257);
            storage.save();
        }

        BurnConfirmed => {
            var storage = QuasarWalletStorage.load();
            assert (storage.pendingBurnResponses.exists(message.queryId as int257)) throw 104;
            assert (in.senderAddress == storage.master) throw 103;
            storage.pendingBurnResponses.delete(message.queryId as int257);
            storage.save();
        }

        TokenExcesses => {
            var storage = QuasarWalletStorage.load();
            val queryKey: int257 = message.queryId as int257;
            val feeLookup = storage.pendingResponseFees.get(queryKey);
            if (feeLookup.isFound) {
                val receiverLookup = storage.pendingResponseReceivers.get(queryKey);
                assert (receiverLookup.isFound) throw 105;
                val receiver = receiverLookup.loadValue();
                assert (
                    in.senderAddress ==
                    quasarWalletAddress(receiver, storage.master, contract.getCode())
                ) throw 106;
                storage.pendingResponseFees.delete(queryKey);
                storage.pendingResponses.delete(queryKey);
                storage.pendingResponseReceivers.delete(queryKey);
                storage.save();
                return;
            }

            // Pool IDs are stored without the marker, while the downstream
            // InternalTransfer and its excesses carry the marked query ID.
            val localId: int257 = queryKey >= QUASAR_POOL_PAYOUT_MARKER
                ? queryKey - QUASAR_POOL_PAYOUT_MARKER
                : queryKey;
            val poolLookup = storage.pendingPoolPayouts.get(localId);
            if (poolLookup.isFound) {
                val claimLookup = storage.pendingPoolPayoutClaims.get(localId);
                if (!claimLookup.isFound) {
                    // No claim is in flight, so this callback cannot belong to
                    // the current escrow record.
                    return;
                }
                val claimedDestination = claimLookup.loadValue();
                assert (
                    in.senderAddress ==
                    quasarWalletAddress(
                        claimedDestination,
                        storage.master,
                        contract.getCode(),
                    )
                ) throw 106;
                val beneficiaryLookup = storage.pendingPoolPayoutReceivers.get(localId);
                val beneficiary = beneficiaryLookup.isFound
                    ? beneficiaryLookup.loadValue()
                    : storage.owner;
                val delivered = poolLookup.loadValue() as coins;
                storage.pendingPoolPayouts.delete(localId);
                storage.pendingPoolPayoutReceivers.delete(localId);
                storage.pendingPoolPayoutClaims.delete(localId);
                storage.save();

                // Best-effort receipt for the beneficiary: the escrow is already
                // closed, so a failed notification must not revert it.
                val deliveredMessage = createMessage({
                    bounce: BounceMode.NoBounce,
                    dest: beneficiary,
                    value: 0,
                    body: PayoutDelivered {
                        queryId: localId as uint64,
                        amount: delivered,
                        destination: claimedDestination,
                    },
                });
                deliveredMessage.send(
                    SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS,
                );
                return;
            }

            val burnLookup = storage.pendingBurnResponses.get(queryKey);
            if (burnLookup.isFound) {
                assert (in.senderAddress == storage.master) throw 103;
                val burnResponse = burnLookup.loadValue();
                storage.pendingBurnResponses.delete(queryKey);
                storage.save();
                if (!isNoResponseAddress(burnResponse) && burnResponse! != contract.getAddress()) {
                    sendTokenExcesses(
                        burnResponse!,
                        message.queryId,
                        0,
                        SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS,
                    );
                }
            }
        }

        TokenTransfer => {
            var storage = QuasarWalletStorage.load();
            assert (in.senderAddress == storage.owner) throw 107;
            assert (message.amount > 0) throw 101;
            assert (!isZeroAddress(message.destination)) throw 108;

            val currentTime = blockchain.now();
            assert (currentTime - storage.lastTxTime >= QUASAR_TRANSFER_COOLDOWN) throw 110;
            if (storage.owner != storage.master) {
                assert (message.amount <= QUASAR_MAX_TX_AMOUNT) throw 111;
            }
            val queryKey: int257 = message.queryId as int257;
            assert (!storage.pendingResponseFees.exists(queryKey)) throw 112;
            if (queryKey >= QUASAR_POOL_PAYOUT_MARKER) {
                assert (
                    !storage.pendingPoolPayouts.exists(queryKey - QUASAR_POOL_PAYOUT_MARKER)
                ) throw 112;
            }

            val fee: coins = max(1, (message.amount * QUASAR_WALLET_FEE_BPS) / 10000);
            // TEP-74 `amount` is the amount the recipient receives. QUASAR's
            // fixed wallet fee is an additional debit, never a deduction from
            // the standard InternalTransfer amount.
            val totalDebit: coins = message.amount + fee;
            assert (storage.balance >= totalDebit) throw 109;
            // Tact's myBalance() includes the current account balance after the
            // storage phase; BALANCE FIRST is the corresponding safe primitive.
            assert (contract.getOriginalBalance() >= 75000000) throw 114;
            assert (in.valueCoins >= 70000000) throw 115;

            storage.lastTxTime = currentTime;
            storage.balance -= totalDebit;
            storage.pendingResponseFees.set(message.queryId as int257, fee as int257);
            storage.pendingResponseReceivers.set(message.queryId as int257, message.destination);
            storage.pendingResponses.set(message.queryId as int257, message.responseDestination);
            storage.save();

            val recipient = quasarWalletDeployment(
                message.destination,
                storage.master,
                contract.getCode(),
            );
            val feeMessage = createMessage({
                bounce: BounceMode.Only256BitsOfBody,
                dest: storage.master,
                value: 50000000,
                body: FeeTransfer {
                    queryId: message.queryId,
                    amount: fee,
                    originalSender: storage.owner,
                    originalReceiver: message.destination,
                },
            });
            feeMessage.send(SEND_MODE_PAY_FEES_SEPARATELY);

            sendInternalTransfer(
                recipient,
                message.queryId,
                message.amount,
                storage.owner,
                message.responseDestination,
                message.forwardTonAmount,
                message.forwardPayload,
                20000000,
                SEND_MODE_PAY_FEES_SEPARATELY,
            );

            // The outgoing message budgets above total 0.07 TON. Return every
            // positive remainder to a supplied response destination instead of
            // retaining an additional fixed 0.02 TON from each transfer.
            val residual = in.valueCoins - 70000000;
            // Preserve QUASAR's legacy all-zero internal no-response sentinel.
            if (residual > 0 && !isNoResponseAddress(message.responseDestination)) {
                val excess = createMessage({
                    bounce: BounceMode.NoBounce,
                    dest: message.responseDestination!,
                    value: residual,
                    body: TokenExcesses { queryId: message.queryId },
                });
                excess.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_IGNORE_ERRORS);
            }
        }

        PoolPayout => {
            var storage = QuasarWalletStorage.load();
            assert (in.senderAddress == storage.owner) throw 107;
            assert (message.amount > 0) throw 101;
            assert (storage.balance >= message.amount) throw 109;
            val poolId: int257 = message.queryId as int257;
            assert (poolId < QUASAR_POOL_PAYOUT_MARKER) throw 112;
            assert (!storage.pendingPoolPayouts.exists(message.queryId as int257)) throw 112;
            assert (!storage.pendingPoolPayoutClaims.exists(poolId)) throw 112;
            val markedQueryKey: int257 = poolId + QUASAR_POOL_PAYOUT_MARKER;
            assert (!storage.pendingResponseFees.exists(markedQueryKey)) throw 112;
            assert (message.responseDestination != null) throw 118;
            assert (!isZeroAddress(message.destination)) throw 108;

            // Escrow, never forward: the QSR stays on this wallet until the
            // beneficiary claims it, so a payout can never be lost in an
            // unresponsive or non-existent recipient wallet.
            storage.balance -= message.amount;
            storage.pendingPoolPayouts.set(message.queryId as int257, message.amount as int257);
            storage.pendingPoolPayoutReceivers.set(message.queryId as int257, message.destination);
            storage.save();

            // Value-critical acknowledgement: it is sent without IGNORE_ERRORS,
            // so an action-phase failure reverts the escrow and the incoming
            // PoolPayout bounces back to DeFi as a terminal rejection.
            val acknowledgement = createMessage({
                bounce: BounceMode.NoBounce,
                dest: message.responseDestination,
                value: 0,
                body: PayoutEscrowed {
                    queryId: message.queryId,
                    amount: message.amount,
                    beneficiary: message.destination,
                },
            });
            acknowledgement.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
        }

        ClaimPoolPayout => {
            var storage = QuasarWalletStorage.load();
            val poolId: int257 = message.queryId as int257;
            val escrow = storage.pendingPoolPayouts.get(poolId);
            assert (escrow.isFound) throw 117;
            val beneficiaryLookup = storage.pendingPoolPayoutReceivers.get(poolId);
            assert (beneficiaryLookup.isFound) throw 118;
            val beneficiary = beneficiaryLookup.loadValue();
            assert (!storage.pendingPoolPayoutClaims.exists(poolId)) throw 119;
            assert (!isZeroAddress(message.destination)) throw 108;
            assert (in.valueCoins >= QUASAR_POOL_CLAIM_MIN_VALUE) throw 120;
            // The beneficiary may redirect the payout; anyone else may only
            // trigger delivery to the beneficiary itself.
            assert (
                in.senderAddress == beneficiary || message.destination == beneficiary
            ) throw 121;

            storage.pendingPoolPayoutClaims.set(poolId, message.destination);
            storage.save();

            val recipient = quasarWalletDeployment(
                message.destination,
                storage.master,
                contract.getCode(),
            );
            val markedQueryId: uint64 = message.queryId + QUASAR_POOL_PAYOUT_MARKER;
            // Excesses return to this wallet, not to the beneficiary: only the
            // wallet may delete the escrow, and only after confirmed delivery.
            sendInternalTransfer(
                recipient,
                markedQueryId,
                escrow.loadValue() as coins,
                storage.owner,
                contract.getAddress(),
                0,
                createEmptySlice(),
                0,
                SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE,
            );
        }

        QueryPoolPayout => {
            val storage = QuasarWalletStorage.load();
            val poolId: int257 = message.queryId as int257;
            val escrow = storage.pendingPoolPayouts.get(poolId);
            val beneficiary = storage.pendingPoolPayoutReceivers.get(poolId);
            var state: uint8 = 0;
            if (escrow.isFound) {
                state = storage.pendingPoolPayoutClaims.exists(poolId) ? 2 : 1;
            }
            val reply = createMessage({
                bounce: BounceMode.NoBounce,
                dest: in.senderAddress,
                value: 0,
                body: PoolPayoutState {
                    queryId: message.queryId,
                    amount: escrow.isFound ? escrow.loadValue() as coins : 0,
                    beneficiary: beneficiary.isFound ? beneficiary.loadValue() : null,
                    state,
                },
            });
            reply.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS);
        }

        TokenBurn => {
            var storage = QuasarWalletStorage.load();
            assert (in.senderAddress == storage.owner) throw 107;
            assert (message.amount > 0) throw 101;
            assert (storage.balance >= message.amount) throw 109;
            assert (!storage.pendingBurnResponses.exists(message.queryId as int257)) throw 112;

            storage.balance -= message.amount;
            storage
                .pendingBurnResponses
                .set(message.queryId as int257, message.responseDestination);
            storage.save();

            val burn = createMessage({
                bounce: BounceMode.Only256BitsOfBody,
                dest: storage.master,
                value: 0,
                body: BurnNotification {
                    queryId: message.queryId,
                    amount: message.amount,
                    sender: storage.owner,
                    responseDestination: message.responseDestination,
                },
            });
            burn.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
        }

        ProvideWalletAddress => {
            val storage = QuasarWalletStorage.load();
            assert (in.valueCoins >= 6100000) throw 116;
            var walletAddress: any_address = createAddressNone();
            if (message.ownerAddress.isInternal()) {
                val requestedOwner = message.ownerAddress.castToInternal();
                val derivedWallet = quasarWalletAddress(
                    requestedOwner,
                    storage.master,
                    contract.getCode(),
                );
                val requestedOwnerAny = message.ownerAddress;
                val derivedWalletAny = derivedWallet as any_address;
                val (ownerWc, _) = requestedOwnerAny.getWorkchainAndHash();
                val (walletWc, _) = derivedWalletAny.getWorkchainAndHash();
                if (ownerWc == walletWc) {
                    walletAddress = derivedWalletAny;
                }
            }
            val ownerRef: Cell<any_address>? = message.includeAddress
                ? message.ownerAddress.toCell()
                : null;
            val response = createMessage({
                bounce: BounceMode.NoBounce,
                dest: in.senderAddress,
                value: 0,
                body: TakeWalletAddress {
                    queryId: message.queryId,
                    walletAddress,
                    ownerAddress: ownerRef,
                },
            });
            response.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
        }
    }
}

get fun get_wallet_data(): JettonWalletData {
    val storage = QuasarWalletStorage.load();
    return JettonWalletData {
        balance: storage.balance,
        owner: storage.owner,
        master: storage.master,
        walletCode: contract.getCode(),
    };
}
