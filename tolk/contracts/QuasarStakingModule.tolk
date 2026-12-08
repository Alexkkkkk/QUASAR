import "QuasarCommon"

// Staking is intentionally disabled until the owner commits a nonzero QSR master,
// lock duration, and reward rate. Reward rate is QSR base units per second per
// QSR principal, scaled by STAKING_SCALE.
const STAKING_SCALE: int257 = 1000000000
const STAKING_FUND_MARKER = 0x51535246

struct (0x49af0311) ConfigureStaking {
    qsrMaster: address
    lockSeconds: uint32
    rewardRate: coins
}

struct (0x52c3d701) WithdrawStake {}

struct (0x52c3d702) ReconcileWithdrawal {
    queryId: uint64
}

struct (0x52c3d704) WithdrawUnallocatedStake {}

struct (0x52c3d703) StakingWithdrawalState {
    queryId: uint64
    amount: coins
    beneficiary: address
    state: uint8
}

struct StakePosition {
    principal: coins
    startedAt: uint32
    unlockAt: uint32
}

struct StakePayout {
    beneficiary: address
    amount: coins
    principal: coins
    reward: coins
    kind: uint8
    startedAt: uint32
    unlockAt: uint32
    status: uint8
}

@overflow1023_policy("suppress")
struct QuasarStakingStorage {
    owner: address
    qsrMaster: address
    walletCode: cell
    configured: bool
    lockSeconds: uint32
    rewardRate: coins
    rewardAvailable: coins
    rewardPending: coins
    payoutSeq: uint64
    positions: map<address, Cell<StakePosition>>
    unallocated: map<address, int257>
    payouts: map<int257, Cell<StakePayout>>
}

fun QuasarStakingStorage.load(): QuasarStakingStorage {
    return QuasarStakingStorage.fromCell(contract.getData());
}

fun QuasarStakingStorage.save(self) {
    contract.setData(self.toCell());
}

fun newQuasarStakingStorage(owner: address, walletCode: cell): QuasarStakingStorage {
    return {
        owner,
        qsrMaster: address("0:0000000000000000000000000000000000000000000000000000000000000000"),
        walletCode,
        configured: false,
        lockSeconds: 0,
        rewardRate: 0,
        rewardAvailable: 0,
        rewardPending: 0,
        payoutSeq: 0,
        positions: [],
        unallocated: [],
        payouts: [],
    };
}

type StakingMessages =
    | ConfigureStaking
    | WithdrawStake
    | ReconcileWithdrawal
    | WithdrawUnallocatedStake
    | TokenNotification
    | PayoutEscrowed
    | PoolPayoutState

contract QuasarStakingModule {
    storage: QuasarStakingStorage
    incomingMessages: StakingMessages
}

fun stakePosition(m: map<address, Cell<StakePosition>>, beneficiary: address): StakePosition? {
    val found = m.get(beneficiary);
    return found.isFound ? found.loadValue().load() : null;
}

fun payoutRecord(m: map<int257, Cell<StakePayout>>, id: uint64): StakePayout? {
    val found = m.get(id as int257);
    return found.isFound ? found.loadValue().load() : null;
}

fun unallocatedStake(m: map<address, int257>, beneficiary: address): coins {
    val found = m.get(beneficiary);
    return found.isFound ? found.loadValue() as coins : 0;
}

fun nextWithdrawalId(mutate s: QuasarStakingStorage): uint64 {
    assert (s.payoutSeq < 9223372036854775807) throw 1400;
    s.payoutSeq += 1;
    return s.payoutSeq;
}

fun stakingWallet(s: QuasarStakingStorage): address {
    return quasarWalletAddress(contract.getAddress(), s.qsrMaster, s.walletCode);
}

fun sendPayoutProbe(id: uint64, s: QuasarStakingStorage) {
    val probe = createMessage({
        bounce: BounceMode.NoBounce,
        dest: stakingWallet(s),
        value: grams("0.02"),
        body: QueryPoolPayout { queryId: id },
    });
    probe.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

fun sendWithdrawal(s: QuasarStakingStorage, id: uint64, p: StakePayout) {
    val wallet = stakingWallet(s);
    val command = createMessage({
        bounce: BounceMode.Only256BitsOfBody,
        dest: wallet,
        value: grams("0.02"),
        body: PoolPayout {
            queryId: id,
            amount: p.amount,
            destination: p.beneficiary,
            responseDestination: contract.getAddress(),
        },
    });
    command.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy StakingMessages.fromSlice(in.body);
    match (msg) {
        ConfigureStaking => {
            var s = QuasarStakingStorage.load();
            assert (in.senderAddress == s.owner) throw 1401;
            assert (!s.configured) throw 1402;
            assert (
                !isZeroAddress(msg.qsrMaster) && msg.lockSeconds > 0 && msg.rewardRate > 0 &&
                msg.rewardRate <= QUASAR_MAX_SUPPLY
            ) throw 1403;
            s.qsrMaster = msg.qsrMaster;
            s.lockSeconds = msg.lockSeconds;
            s.rewardRate = msg.rewardRate;
            s.configured = true;
            s.save();
        }
        TokenNotification => {
            var s = QuasarStakingStorage.load();
            assert (s.configured) throw 1404;
            assert (in.senderAddress == stakingWallet(s)) throw 1405;
            assert (msg.amount > 0 && !isZeroAddress(msg.from)) throw 1406;
            val funding = msg.forwardPayload.remainingBitsCount() >= 32 &&
                msg.forwardPayload.preloadUint(32) == STAKING_FUND_MARKER;
            if (funding) {
                assert (msg.from == s.owner) throw 1408;
                assert (
                    s.rewardAvailable + s.rewardPending + msg.amount <= QUASAR_MAX_SUPPLY
                ) throw 1409;
                s.rewardAvailable += msg.amount;
            } else {
                val old = stakePosition(s.positions, msg.from);
                if (old == null) {
                    val now = blockchain.now();
                    assert (now + s.lockSeconds <= 4294967295) throw 1411;
                    s
                        .positions
                        .set(
                            msg.from,
                            StakePosition {
                                principal: msg.amount,
                                startedAt: now as uint32,
                                unlockAt: (now + s.lockSeconds) as uint32,
                            }.toCell(),
                        );
                } else {
                    // Top-ups remain accounted and refundable without silently
                    // changing the existing stake's lock/reward clock.
                    s
                        .unallocated
                        .set(
                            msg.from,
                            (unallocatedStake(s.unallocated, msg.from) + msg.amount) as int257,
                        );
                }
            }
            s.save();
        }
        WithdrawStake => {
            var s = QuasarStakingStorage.load();
            assert (s.configured) throw 1404;
            val position = stakePosition(s.positions, in.senderAddress);
            assert (position != null) throw 1412;
            assert (blockchain.now() >= position.unlockAt) throw 1413;
            var reward: coins = ((position.principal * s.rewardRate *
                (blockchain.now() - position.startedAt)) /
                STAKING_SCALE) as coins;
            if (reward > s.rewardAvailable) {
                reward = s.rewardAvailable;
            }
            val id = nextWithdrawalId(mutate s);
            val amount = position.principal + reward;
            s.rewardAvailable -= reward;
            s.rewardPending += reward;
            s.positions.delete(in.senderAddress);
            val payout = StakePayout {
                beneficiary: in.senderAddress,
                amount,
                principal: position.principal,
                reward,
                kind: 0,
                startedAt: position.startedAt,
                unlockAt: position.unlockAt,
                status: 0,
            };
            s.payouts.set(id as int257, payout.toCell());
            s.save();
            // Dispatch is not delivery. The record remains pending until the
            // derived wallet proves escrow custody or a wallet query reconciles it.
            sendWithdrawal(s, id, payout);
        }
        WithdrawUnallocatedStake => {
            var s = QuasarStakingStorage.load();
            assert (s.configured) throw 1404;
            val amount = unallocatedStake(s.unallocated, in.senderAddress);
            assert (amount > 0) throw 1422;
            val id = nextWithdrawalId(mutate s);
            s.unallocated.set(in.senderAddress, 0);
            val payout = StakePayout {
                beneficiary: in.senderAddress,
                amount,
                principal: amount,
                reward: 0,
                kind: 1,
                startedAt: 0,
                unlockAt: 0,
                status: 0,
            };
            s.payouts.set(id as int257, payout.toCell());
            s.save();
            sendWithdrawal(s, id, payout);
        }
        PayoutEscrowed => {
            var s = QuasarStakingStorage.load();
            assert (in.senderAddress == stakingWallet(s)) throw 1414;
            val p = payoutRecord(s.payouts, msg.queryId);
            if (p == null || p.status != 0) {
                return;
            }
            assert (msg.amount == p.amount && msg.beneficiary == p.beneficiary) throw 1415;
            s.rewardPending -= p.reward;
            s
                .payouts
                .set(
                    msg.queryId as int257,
                    StakePayout {
                        beneficiary: p.beneficiary,
                        amount: p.amount,
                        principal: p.principal,
                        reward: p.reward,
                        kind: p.kind,
                        startedAt: p.startedAt,
                        unlockAt: p.unlockAt,
                        status: 1,
                    }.toCell(),
                );
            s.save();
        }
        ReconcileWithdrawal => {
            val s = QuasarStakingStorage.load();
            assert (s.configured) throw 1404;
            val p = payoutRecord(s.payouts, msg.queryId);
            assert (p != null) throw 1416;
            assert (in.senderAddress == p.beneficiary || in.senderAddress == s.owner) throw 1401;
            sendPayoutProbe(msg.queryId, s);
        }
        PoolPayoutState => {
            var s = QuasarStakingStorage.load();
            assert (in.senderAddress == stakingWallet(s)) throw 1414;
            val p = payoutRecord(s.payouts, msg.queryId);
            if (p == null) {
                return;
            }
            if (msg.state == 1) {
                assert (
                    msg.amount == p.amount && msg.beneficiary != null &&
                    msg.beneficiary == p.beneficiary
                ) throw 1417;
                if (p.status == 0) {
                    s.rewardPending -= p.reward;
                    s
                        .payouts
                        .set(
                            msg.queryId as int257,
                            StakePayout {
                                beneficiary: p.beneficiary,
                                amount: p.amount,
                                principal: p.principal,
                                reward: p.reward,
                                kind: p.kind,
                                startedAt: p.startedAt,
                                unlockAt: p.unlockAt,
                                status: 1,
                            }.toCell(),
                        );
                    s.save();
                }
            } else if (msg.state == 0 || msg.state == 2) {
                // State 2 is in-flight. State 0 is ambiguous (never escrowed or
                // already claimed); neither is proof permitting a second payout.
                return;
            } else {
                throw 1418;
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
    var s = QuasarStakingStorage.load();
    assert (in.senderAddress == stakingWallet(s)) throw 1419;
    val p = payoutRecord(s.payouts, id);
    // The bounce prefix contains only opcode/query/amount. Never read destination
    // or responseDestination from it. A matching bounce proves command rejection.
    assert (p != null && p.status == 0 && p.amount == amount) throw 1420;
    // This authenticated command bounce proves that no escrow was created.
    // Restore exact principal and reward capacity; do not infer this from a
    // state-0 query, which is ambiguous with an already-claimed escrow.
    s.rewardPending -= p.reward;
    s.rewardAvailable += p.reward;
    if (p.kind == 0) {
        if (!s.positions.exists(p.beneficiary)) {
            s
                .positions
                .set(
                    p.beneficiary,
                    StakePosition {
                        principal: p.principal,
                        startedAt: p.startedAt,
                        unlockAt: p.unlockAt,
                    }.toCell(),
                );
        } else {
            // A later deposit may have opened a fresh position while this payout
            // was pending. Preserve both principals; the bounced tranche is
            // refundable rather than merged into a different reward clock.
            s
                .unallocated
                .set(
                    p.beneficiary,
                    (unallocatedStake(s.unallocated, p.beneficiary) + p.principal) as int257,
                );
        }
    } else {
        assert (p.kind == 1 && p.reward == 0) throw 1423;
        s
            .unallocated
            .set(
                p.beneficiary,
                (unallocatedStake(s.unallocated, p.beneficiary) + p.principal) as int257,
            );
    }
    s.payouts.delete(id as int257);
    s.save();
}

get fun get_staking_config(): (address, bool, uint32, coins, coins) {
    val s = QuasarStakingStorage.load();
    return (s.qsrMaster, s.configured, s.lockSeconds, s.rewardRate, s.rewardAvailable);
}

get fun get_stake(user: address): StakePosition? {
    return stakePosition(QuasarStakingStorage.load().positions, user);
}

get fun get_withdrawal(id: uint64): StakePayout? {
    return payoutRecord(QuasarStakingStorage.load().payouts, id);
}

get fun get_unallocated_stake(user: address): coins {
    return unallocatedStake(QuasarStakingStorage.load().unallocated, user);
}
