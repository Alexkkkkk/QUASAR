// B9: DeFi pool deployment in the emulator (no broadcast).
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarDeFi"
import "@wrappers/QuasarDeFi.gen"

fun main() {
    assert (!net.isBroadcasting()) throw 200;
    val owner = scripts.wallet("quasar-b9-owner");
    val masterAddr = scripts.wallet("quasar-b9-master").address;

    val defi = QuasarDeFi.fromStorage(newQuasarDeFiStorage(owner.address, masterAddr));
    val sent = net.send(owner.address, createMessage({
        bounce: BounceMode.NoBounce,
        value: grams("5"),
        dest: { workchain: defi.address.getWorkchain(), stateInit: defi.stateInit! },
        body: beginCell().endCell(),
    }));
    assert (sent.waitForFirstTransaction() != null) throw 202;
    println("B9 passed: DeFi deployed in emulator at {}", defi.address);
}
