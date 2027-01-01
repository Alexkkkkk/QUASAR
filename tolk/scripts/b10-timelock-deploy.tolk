// B10: Admin Timelock deployment in the emulator (no broadcast).
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@contracts/QuasarAdminTimelock"
import "@wrappers/QuasarAdminTimelock.gen"

fun main() {
    assert (!net.isBroadcasting()) throw 200;
    val admin = scripts.wallet("quasar-b10-admin");
    val masterAddr = scripts.wallet("quasar-b10-master").address;
    val defiAddr = scripts.wallet("quasar-b10-defi").address;

    val tl = QuasarAdminTimelock.fromStorage(
        newQuasarAdminTimelockStorage(
            admin.address,
            zeroAddress(),
            zeroAddress(),
            259200 as uint32,
        ),
    );
    val sent = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: tl.address.getWorkchain(), stateInit: tl.stateInit! },
            body: beginCell().endCell(),
        }),
    );
    assert (sent.waitForFirstTransaction() != null) throw 202;
    val bind = tl.sendBindManagedTargets(
        admin.address,
        masterAddr,
        defiAddr,
        { bounce: false, value: grams("0.2") },
    );
    assert (bind.waitForFirstTransaction() != null) throw 203;
    assert (tl.getMaster() == masterAddr && tl.getDefi() == defiAddr) throw 204;
    println(
        "B10 passed: Timelock deployed unbound, then both targets atomically bound at {}",
        tl.address,
    );
}
