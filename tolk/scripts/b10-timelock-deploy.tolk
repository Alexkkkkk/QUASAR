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
        newQuasarAdminTimelockStorage(admin.address, masterAddr, defiAddr, 259200 as uint32),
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
    println("B10 passed: Timelock deployed in emulator at {}", tl.address);
}
