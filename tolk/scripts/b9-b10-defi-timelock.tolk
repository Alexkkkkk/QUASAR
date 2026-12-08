// B9/B10 emulator rehearsal: DeFi pool + Admin Timelock deployment and first admin path.
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarMaster"
import "@contracts/QuasarDeFi"
import "@contracts/QuasarAdminTimelock"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarMaster.gen"
import "@wrappers/QuasarDeFi.gen"
import "@wrappers/QuasarAdminTimelock.gen"

fun main() {
    assert (!net.isBroadcasting()) throw 200;
    val owner = scripts.wallet("quasar-b9-owner");
    val content = beginCell().storeUint(1, 8).storeString("https://example.invalid/qsr.json").endCell();

    val master = QuasarMaster.fromStorage(
        newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode()),
    );
    val dMaster = net.send(owner.address, createMessage({
        bounce: BounceMode.NoBounce, value: grams("5"),
        dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
        body: Deploy { queryId: 0 },
    }));
    assert (dMaster.waitForFirstTransaction() != null) throw 202;

    // B9: DeFi pool deploys against the live master and exposes empty-state getters.
    val defi = QuasarDeFi.fromStorage(newQuasarDeFiStorage(owner.address, master.address));
    val dDefi = net.send(owner.address, createMessage({
        bounce: BounceMode.NoBounce, value: grams("5"),
        dest: { workchain: defi.address.getWorkchain(), stateInit: defi.stateInit! },
        body: Deploy { queryId: 0 },
    }));
    assert (dDefi.waitForFirstTransaction() != null) throw 203;
    expect(defi.getTonReserve()).toEqual(0);
    expect(defi.getQsrReserve()).toEqual(0);
    expect(defi.getLpTotalSupply()).toEqual(0);

    // B10: Timelock deploys with a real minDelay and records the master/defi targets.
    val tl = QuasarAdminTimelock.fromStorage(
        newQuasarAdminTimelockStorage(owner.address, master.address, defi.address, 86400 as uint32),
    );
    val dTl = net.send(owner.address, createMessage({
        bounce: BounceMode.NoBounce, value: grams("5"),
        dest: { workchain: tl.address.getWorkchain(), stateInit: tl.stateInit! },
        body: Deploy { queryId: 0 },
    }));
    assert (dTl.waitForFirstTransaction() != null) throw 204;
    expect(tl.getMinDelay()).toEqual(86400);

    println("B9-B10 passed: defi={}, timelock={}", defi.address, tl.address);
}
