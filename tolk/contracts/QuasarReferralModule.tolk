import "QuasarCommon"

// Qualification is accepted only from the configured trusted authority; no
// TokenNotification payload or other user-controlled data can qualify a referral.
struct (0x71a42001) ConfigureReferrals {
    qsrMaster: address
    trustedQualifier: address
    rewardAmount: coins
}

struct (0x71a42002) QualifyReferral {
    referred: address
    referrer: address
}

struct (0x71a42003) RetryReferralPayout {
    referred: address
}

struct (0x71a42004) ReconcileReferralPayout {
    queryId: uint64
}

struct (0x71a42005) ReferralPayoutState {
    queryId: uint64
    referred: address
    referrer: address
    amount: coins
    status: uint8
}

struct ReferralPayout {
    referred: address
    referrer: address
    amount: coins
    status: uint8
}

@overflow1023_policy("suppress")
struct QuasarReferralStorage {
    owner: address
    qsrMaster: address
    trustedQualifier: address
    walletCode: cell
    configured: bool
    rewardAmount: coins
    fundedTotal: coins
    availableFunding: coins
    pendingFunding: coins
    paidTotal: coins
    payoutSeq: uint64
    referrals: map<address, address>
    payouts: map<int257, Cell<ReferralPayout>>
}

fun QuasarReferralStorage.load(): QuasarReferralStorage {
    return QuasarReferralStorage.fromCell(contract.getData());
}

fun QuasarReferralStorage.save(self) {
    contract.setData(self.toCell());
}

fun newQuasarReferralStorage(owner: address, walletCode: cell): QuasarReferralStorage {
    return {
        owner,
        qsrMaster: address("0:0000000000000000000000000000000000000000000000000000000000000000"),
        trustedQualifier: address("0:0000000000000000000000000000000000000000000000000000000000000000"),
        walletCode,
        configured: false,
        rewardAmount: 0,
        fundedTotal: 0,
        availableFunding: 0,
        pendingFunding: 0,
        paidTotal: 0,
        payoutSeq: 0,
        referrals: [],
        payouts: [],
    };
}

type ReferralMessages =
    | ConfigureReferrals
    | QualifyReferral
    | RetryReferralPayout
    | ReconcileReferralPayout
    | TokenNotification
    | PayoutEscrowed
    | PoolPayoutState

contract QuasarReferralModule {
    storage: QuasarReferralStorage
    incomingMessages: ReferralMessages
}

fun referralWallet(s: QuasarReferralStorage): address {
    return quasarWalletAddress(contract.getAddress(), s.qsrMaster, s.walletCode);
}

fun referralPayout(m: map<int257, Cell<ReferralPayout>>, id: uint64): ReferralPayout? {
    val found = m.get(id as int257);
    return found.isFound ? found.loadValue().load() : null;
}

fun sendReferralPayout(s: QuasarReferralStorage, id: uint64, p: ReferralPayout) {
    val command = createMessage({
        bounce: BounceMode.Only256BitsOfBody,
        dest: referralWallet(s),
        value: grams("0.02"),
        body: PoolPayout {
            queryId: id,
            amount: p.amount,
            destination: p.referrer,
            responseDestination: contract.getAddress(),
        },
    });
    command.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

fun sendReferralProbe(s: QuasarReferralStorage, id: uint64) {
    val probe = createMessage({
        bounce: BounceMode.NoBounce,
        dest: referralWallet(s),
        value: grams("0.02"),
        body: QueryPoolPayout { queryId: id },
    });
    probe.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

fun startReferralPayout(mutate s: QuasarReferralStorage, referred: address) {
    val referrerLookup = s.referrals.get(referred);
    assert (referrerLookup.isFound) throw 1605;
    assert (s.availableFunding >= s.rewardAmount) throw 1606;
    assert (s.payoutSeq < 9223372036854775807) throw 1607;
    s.payoutSeq += 1;
    val id = s.payoutSeq;
    val p = ReferralPayout {
        referred,
        referrer: referrerLookup.loadValue(),
        amount: s.rewardAmount,
        status: 0,
    };
    // Reserve cap before dispatch. Sending a message is not proof of delivery.
    s.availableFunding -= p.amount;
    s.pendingFunding += p.amount;
    s.payouts.set(id as int257, p.toCell());
    s.save();
    sendReferralPayout(s, id, p);
}

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy ReferralMessages.fromSlice(in.body);
    match (msg) {
        ConfigureReferrals => {
            var s = QuasarReferralStorage.load();
            assert (in.senderAddress == s.owner) throw 1600;
            assert (!s.configured) throw 1601;
            assert (
                !isZeroAddress(msg.qsrMaster) && !isZeroAddress(msg.trustedQualifier) &&
                msg.rewardAmount > 0
            ) throw 1602;
            s.qsrMaster = msg.qsrMaster;
            s.trustedQualifier = msg.trustedQualifier;
            s.rewardAmount = msg.rewardAmount;
            s.configured = true;
            s.save();
        }
        TokenNotification => {
            var s = QuasarReferralStorage.load();
            assert (s.configured) throw 1603;
            assert (in.senderAddress == referralWallet(s)) throw 1604;
            assert (msg.amount > 0 && !isZeroAddress(msg.from)) throw 1608;
            s.fundedTotal += msg.amount;
            s.availableFunding += msg.amount;
            s.save();
        }
        QualifyReferral => {
            var s = QuasarReferralStorage.load();
            assert (s.configured) throw 1603;
            assert (in.senderAddress == s.trustedQualifier) throw 1610;
            assert (!isZeroAddress(msg.referred) && !isZeroAddress(msg.referrer)) throw 1608;
            assert (msg.referred != msg.referrer) throw 1611;
            assert (!s.referrals.exists(msg.referred)) throw 1612;
            assert (s.availableFunding >= s.rewardAmount) throw 1606;
            // The referred address is recorded once and can never be reassigned.
            s.referrals.set(msg.referred, msg.referrer);
            s.save();
            startReferralPayout(mutate s, msg.referred);
        }
        RetryReferralPayout => {
            var s = QuasarReferralStorage.load();
            assert (s.configured) throw 1603;
            val referrerLookup = s.referrals.get(msg.referred);
            assert (referrerLookup.isFound) throw 1605;
            assert (
                in.senderAddress == referrerLookup.loadValue() || in.senderAddress == s.owner
            ) throw 1600;
            var entry = s.payouts.findFirst();
            var existingPending = false;
            var latestId: int257 = 0;
            var latestStatus: uint8 = 0;
            while (entry.isFound) {
                val p = entry.loadValue().load();
                if (p.referred == msg.referred && p.status == 0) {
                    existingPending = true;
                }
                val entryId = entry.getKey() as int257;
                if (p.referred == msg.referred && entryId > latestId) {
                    latestId = entryId;
                    latestStatus = p.status;
                }
                entry = s.payouts.iterateNext(entry);
            }
            assert (!existingPending) throw 1613;
            // Retry is allowed only after an authenticated command bounce changed
            // the previous attempt to failed; unknown/query states never authorize it.
            assert (latestId > 0 && latestStatus == 2) throw 1621;
            startReferralPayout(mutate s, msg.referred);
        }
        PayoutEscrowed => {
            var s = QuasarReferralStorage.load();
            assert (in.senderAddress == referralWallet(s)) throw 1614;
            val p = referralPayout(s.payouts, msg.queryId);
            if (p == null || p.status != 0) {
                return;
            }
            assert (msg.amount == p.amount && msg.beneficiary == p.referrer) throw 1615;
            s.pendingFunding -= p.amount;
            s.paidTotal += p.amount;
            s
                .payouts
                .set(
                    msg.queryId as int257,
                    ReferralPayout {
                        referred: p.referred,
                        referrer: p.referrer,
                        amount: p.amount,
                        status: 1,
                    }.toCell(),
                );
            s.save();
        }
        ReconcileReferralPayout => {
            val s = QuasarReferralStorage.load();
            assert (s.configured) throw 1603;
            val p = referralPayout(s.payouts, msg.queryId);
            assert (p != null) throw 1616;
            assert (in.senderAddress == p.referrer || in.senderAddress == s.owner) throw 1600;
            sendReferralProbe(s, msg.queryId);
        }
        PoolPayoutState => {
            var s = QuasarReferralStorage.load();
            assert (in.senderAddress == referralWallet(s)) throw 1614;
            val p = referralPayout(s.payouts, msg.queryId);
            if (p == null || p.status != 0) {
                return;
            }
            if (msg.state == 1) {
                assert (
                    msg.amount == p.amount && msg.beneficiary != null &&
                    msg.beneficiary == p.referrer
                ) throw 1617;
                s.pendingFunding -= p.amount;
                s.paidTotal += p.amount;
                s
                    .payouts
                    .set(
                        msg.queryId as int257,
                        ReferralPayout {
                            referred: p.referred,
                            referrer: p.referrer,
                            amount: p.amount,
                            status: 1,
                        }.toCell(),
                    );
                s.save();
            } else if (msg.state == 0 || msg.state == 2) {
                // State 0 is ambiguous with an already-claimed escrow; state 2 is
                // in flight. Neither proves failure or permits duplicate payout.
                return;
            } else {
                throw 1618;
            }
        }
    }
}

fun onBouncedMessage(in: InMessageBounced) {
    var body = in.bouncedBody;
    body.skipBouncedPrefix();
    val opcode = body.loadUint(32);
    if (opcode != 0x51a5c3d1) {
        return;
    }
    val id = body.loadUint(64) as uint64;
    val amount = body.loadCoins();
    var s = QuasarReferralStorage.load();
    assert (in.senderAddress == referralWallet(s)) throw 1619;
    val p = referralPayout(s.payouts, id);
    // Only opcode/query/amount are present in the guaranteed bounce prefix.
    // The trailing PoolPayout addresses are deliberately never decoded here.
    assert (p != null && p.status == 0 && p.amount == amount) throw 1620;
    s.pendingFunding -= p.amount;
    s.availableFunding += p.amount;
    s
        .payouts
        .set(
            id as int257,
            ReferralPayout {
                referred: p.referred,
                referrer: p.referrer,
                amount: p.amount,
                status: 2,
            }.toCell(),
        );
    s.save();
}

get fun get_referral_config(): (
    address,
    address,
    bool,
    coins,
    coins,
    coins,
    coins,
) {
    val s = QuasarReferralStorage.load();
    return (
        s.qsrMaster,
        s.trustedQualifier,
        s.configured,
        s.rewardAmount,
        s.fundedTotal,
        s.availableFunding,
        s.pendingFunding,
    );
}

get fun get_referrer(referred: address): address? {
    val found = QuasarReferralStorage.load().referrals.get(referred);
    return found.isFound ? found.loadValue() : null;
}

get fun get_referral_payout(id: uint64): ReferralPayout? {
    return referralPayout(QuasarReferralStorage.load().payouts, id);
}

get fun get_referral_paid_total(): coins {
    return QuasarReferralStorage.load().paidTotal;
}
