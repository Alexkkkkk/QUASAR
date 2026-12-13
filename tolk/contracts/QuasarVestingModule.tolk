import "QuasarCommon"

struct (0x71a31001) ConfigureVesting {
    qsrMaster: address
}

struct (0x71a31002) CreateVestingSchedule {
    beneficiary: address
    amount: coins
    startAt: uint32
    cliffAt: uint32
    endAt: uint32
}

struct (0x71a31003) ClaimVested {
    scheduleId: uint64
}

struct (0x71a31004) ReconcileVestingPayout {
    queryId: uint64
}

struct VestingSchedule {
    sponsor: address
    beneficiary: address
    amount: coins
    startAt: uint32
    cliffAt: uint32
    endAt: uint32
    claimed: coins
    activePayout: uint64
}

struct VestingPayout {
    scheduleId: uint64
    beneficiary: address
    amount: coins
    status: uint8
}

@overflow1023_policy("suppress")
struct QuasarVestingStorage {
    owner: address
    qsrMaster: address
    walletCode: cell
    configured: bool
    depositSeq: uint64
    scheduleSeq: uint64
    payoutSeq: uint64
    deposits: map<address, int257>
    schedules: map<int257, Cell<VestingSchedule>>
    payouts: map<int257, Cell<VestingPayout>>
}

fun QuasarVestingStorage.load(): QuasarVestingStorage {
    return QuasarVestingStorage.fromCell(contract.getData());
}

fun QuasarVestingStorage.save(self) {
    contract.setData(self.toCell());
}

fun newQuasarVestingStorage(owner: address, walletCode: cell): QuasarVestingStorage {
    return {
        owner,
        qsrMaster: address("0:0000000000000000000000000000000000000000000000000000000000000000"),
        walletCode,
        configured: false,
        depositSeq: 0,
        scheduleSeq: 0,
        payoutSeq: 0,
        deposits: [],
        schedules: [],
        payouts: [],
    };
}

type VestingMessages =
    | ConfigureVesting
    | CreateVestingSchedule
    | ClaimVested
    | ReconcileVestingPayout
    | TokenNotification
    | PayoutEscrowed
    | PoolPayoutState

contract QuasarVestingModule {
    storage: QuasarVestingStorage
    incomingMessages: VestingMessages
}

fun getSchedule(m: map<int257, Cell<VestingSchedule>>, id: uint64): VestingSchedule? {
    val found = m.get(id as int257);
    return found.isFound ? found.loadValue().load() : null;
}

fun getPayout(m: map<int257, Cell<VestingPayout>>, id: uint64): VestingPayout? {
    val found = m.get(id as int257);
    return found.isFound ? found.loadValue().load() : null;
}

fun moduleWallet(s: QuasarVestingStorage): address {
    return quasarWalletAddress(contract.getAddress(), s.qsrMaster, s.walletCode);
}

fun availableDeposit(m: map<address, int257>, sponsor: address): int257 {
    val found = m.get(sponsor);
    return found.isFound ? found.loadValue() : 0;
}

fun markPayoutEscrowed(mutate s: QuasarVestingStorage, id: uint64, p: VestingPayout) {
    var schedule = getSchedule(s.schedules, p.scheduleId);
    assert (schedule != null && schedule.activePayout != 0) throw 1508;
    assert (schedule.activePayout == id) throw 1508;
    schedule.claimed += p.amount;
    schedule.activePayout = 0;
    s.schedules.set(p.scheduleId as int257, schedule.toCell());
    s
        .payouts
        .set(
            id as int257,
            VestingPayout {
                scheduleId: p.scheduleId,
                beneficiary: p.beneficiary,
                amount: p.amount,
                status: 1,
            }.toCell(),
        );
}

fun sendVestingPayout(s: QuasarVestingStorage, id: uint64, p: VestingPayout) {
    val command = createMessage({
        bounce: BounceMode.Only256BitsOfBody,
        dest: moduleWallet(s),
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

fun sendVestingProbe(s: QuasarVestingStorage, id: uint64) {
    val probe = createMessage({
        bounce: BounceMode.NoBounce,
        dest: moduleWallet(s),
        value: grams("0.02"),
        body: QueryPoolPayout { queryId: id },
    });
    probe.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

fun onInternalMessage(in: InMessage) {
    if (in.body.isEmpty()) {
        return;
    }
    val msg = lazy VestingMessages.fromSlice(in.body);
    match (msg) {
        ConfigureVesting => {
            var s = QuasarVestingStorage.load();
            assert (in.senderAddress == s.owner) throw 1500;
            assert (!s.configured) throw 1501;
            assert (!isZeroAddress(msg.qsrMaster)) throw 1502;
            s.qsrMaster = msg.qsrMaster;
            s.configured = true;
            s.save();
        }
        TokenNotification => {
            var s = QuasarVestingStorage.load();
            assert (s.configured) throw 1503;
            assert (in.senderAddress == moduleWallet(s)) throw 1504;
            assert (msg.amount > 0 && !isZeroAddress(msg.from)) throw 1505;
            s.deposits.set(msg.from, availableDeposit(s.deposits, msg.from) + msg.amount);
            s.save();
        }
        CreateVestingSchedule => {
            var s = QuasarVestingStorage.load();
            assert (s.configured) throw 1503;
            assert (!isZeroAddress(in.senderAddress) && !isZeroAddress(msg.beneficiary)) throw 1505;
            assert (
                msg.amount > 0 && msg.startAt < msg.endAt && msg.startAt <= msg.cliffAt &&
                msg.cliffAt <= msg.endAt
            ) throw 1507;
            val funded = availableDeposit(s.deposits, in.senderAddress);
            assert (funded >= msg.amount) throw 1509;
            assert (s.scheduleSeq < 9223372036854775807) throw 1510;
            s.scheduleSeq += 1;
            s.deposits.set(in.senderAddress, funded - msg.amount);
            s
                .schedules
                .set(
                    s.scheduleSeq as int257,
                    VestingSchedule {
                        sponsor: in.senderAddress,
                        beneficiary: msg.beneficiary,
                        amount: msg.amount,
                        startAt: msg.startAt,
                        cliffAt: msg.cliffAt,
                        endAt: msg.endAt,
                        claimed: 0,
                        activePayout: 0,
                    }.toCell(),
                );
            s.save();
        }
        ClaimVested => {
            var s = QuasarVestingStorage.load();
            assert (s.configured) throw 1503;
            val selectedId = msg.scheduleId;
            var selected = getSchedule(s.schedules, selectedId);
            assert (selected != null) throw 1511;
            assert (selected.beneficiary == in.senderAddress) throw 1520;
            assert (selected.activePayout == 0) throw 1521;
            val now = blockchain.now();
            var vested: coins = 0;
            if (now >= selected.cliffAt) {
                vested = now >= selected.endAt
                    ? selected.amount
                    : ((selected.amount * (now - selected.startAt)) /
                        (selected.endAt - selected.startAt)) as coins;
            }
            assert (vested > selected.claimed) throw 1511;
            assert (s.payoutSeq < 9223372036854775807) throw 1510;
            s.payoutSeq += 1;
            val due = vested - selected.claimed;
            selected.activePayout = s.payoutSeq;
            s.schedules.set(selectedId as int257, selected.toCell());
            val payout = VestingPayout {
                scheduleId: selectedId,
                beneficiary: in.senderAddress,
                amount: due,
                status: 0,
            };
            s.payouts.set(s.payoutSeq as int257, payout.toCell());
            s.save();
            sendVestingPayout(s, s.payoutSeq, payout);
        }
        PayoutEscrowed => {
            var s = QuasarVestingStorage.load();
            assert (in.senderAddress == moduleWallet(s)) throw 1512;
            val p = getPayout(s.payouts, msg.queryId);
            if (p == null || p.status != 0) {
                return;
            }
            assert (p.amount == msg.amount && p.beneficiary == msg.beneficiary) throw 1513;
            markPayoutEscrowed(mutate s, msg.queryId, p);
            s.save();
        }
        ReconcileVestingPayout => {
            val s = QuasarVestingStorage.load();
            assert (s.configured) throw 1503;
            val p = getPayout(s.payouts, msg.queryId);
            assert (p != null) throw 1514;
            assert (in.senderAddress == p.beneficiary || in.senderAddress == s.owner) throw 1500;
            sendVestingProbe(s, msg.queryId);
        }
        PoolPayoutState => {
            var s = QuasarVestingStorage.load();
            assert (in.senderAddress == moduleWallet(s)) throw 1512;
            val p = getPayout(s.payouts, msg.queryId);
            if (p == null || p.status != 0) {
                return;
            }
            if (msg.state == 1) {
                assert (
                    msg.amount == p.amount && msg.beneficiary != null &&
                    msg.beneficiary == p.beneficiary
                ) throw 1515;
                markPayoutEscrowed(mutate s, msg.queryId, p);
                s.save();
            } else if (msg.state == 0 || msg.state == 2) {
                // Unknown, absent, or in-flight is not proof; retain pending and never resend.
                return;
            } else {
                throw 1516;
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
    var s = QuasarVestingStorage.load();
    assert (in.senderAddress == moduleWallet(s)) throw 1517;
    val p = getPayout(s.payouts, id);
    assert (p != null && p.status == 0 && p.amount == amount) throw 1518;
    var schedule = getSchedule(s.schedules, p.scheduleId);
    assert (schedule != null && schedule.activePayout == id) throw 1519;
    schedule.activePayout = 0;
    s.schedules.set(p.scheduleId as int257, schedule.toCell());
    s.payouts.delete(id as int257);
    s.save();
}

get fun get_vesting_config(): (address, bool) {
    val s = QuasarVestingStorage.load();
    return (s.qsrMaster, s.configured);
}

get fun get_vesting_schedule(id: uint64): VestingSchedule? {
    return getSchedule(QuasarVestingStorage.load().schedules, id);
}

get fun get_vesting_payout(id: uint64): VestingPayout? {
    return getPayout(QuasarVestingStorage.load().payouts, id);
}
