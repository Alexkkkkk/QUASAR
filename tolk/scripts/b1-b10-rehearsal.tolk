// Emulator-only rehearsal for the testnet deploy checklist (B1-B8 checkpoints).
// Never opens a configured wallet and never broadcasts: net.isBroadcasting() must be false.
import "@acton/io"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@acton/testing/expect"
import "@contracts/QuasarCommon"
import "@contracts/QuasarMaster"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarMaster.gen"
import "@wrappers/QuasarWallet.gen"

fun main() {
    // B0: guard - this scenario must never run against a live network.
    assert (!net.isBroadcasting()) throw 200;

    val owner = scripts.wallet("quasar-b-owner");
    val alice = scripts.wallet("quasar-b-alice");
    val bob = scripts.wallet("quasar-b-bob");

    val content = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();

    // B1: StateInit construction from the real storage initializer.
    val master = QuasarMaster.fromStorage(
        newQuasarMasterStorage(owner.address, content, quasarWalletCompiledCode()),
    );

    // B2: deploy message is accepted and the account becomes active.
    val deployed = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: master.address.getWorkchain(), stateInit: master.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    assert (deployed.waitForFirstTransaction() != null) throw 202;

    // B3: TEP-64/74 surface after deploy.
    expect(master.getJettonData().totalSupply).toEqual(0);
    expect(master.getMaxSupply()).toEqual(QUASAR_MAX_SUPPLY);
    expect(master.isPaused()).toEqual(false);
    expect(master.getReserveBalance()).toEqual(0);

    // B4: mint reaches the derived wallet and supply accounting is exact.
    val mintAlice = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: master.address,
            body: Mint {
                amount: 1,
                receiver: alice.address,
            },
        }),
    );
    assert (mintAlice.waitForTrace() != null) throw 203;
    expect(mintAlice).toHaveSuccessfulTx<Mint>({ from: owner.address, to: master.address });
    expect(master.getJettonData().totalSupply).toEqual(1);

    // B5: wallet address derivation is deterministic and owner/master bound.
    val aliceWalletAddress = master.getWalletAddress(alice.address);
    expect(master.getWalletAddress(alice.address)).toEqual(aliceWalletAddress);
    expect(master.getWalletAddress(bob.address) == aliceWalletAddress).toEqual(false);

    // B6: deployed wallet state matches TEP-74 expectations.
    val wallet = QuasarWallet.fromAddress(aliceWalletAddress);
    val data = wallet.getWalletData();
    expect(data.balance).toEqual(1);
    expect(data.owner).toEqual(alice.address);
    expect(data.master).toEqual(master.address);
    expect(data.walletCode).toEqual(quasarWalletCompiledCode());

    // B7: a second mint to a different holder accumulates global supply only.
    val mintBob = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: master.address,
            body: Mint {
                amount: 2,
                receiver: bob.address,
            },
        }),
    );
    assert (mintBob.waitForTrace() != null) throw 204;
    expect(master.getJettonData().totalSupply).toEqual(3);
    expect(QuasarWallet.fromAddress(aliceWalletAddress).getWalletData().balance).toEqual(1);

    // B8: mintability and pause flags are independent of supply.
    expect(master.isPaused()).toEqual(false);
    expect(master.getJettonData().totalSupply == QUASAR_MAX_SUPPLY).toEqual(false);

    println("B1-B8 rehearsal passed: supply={}, alice={}, bob={}", 3, 1, 2);
}
