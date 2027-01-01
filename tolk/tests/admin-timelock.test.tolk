import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarAdminTimelock"
import "@contracts/QuasarDeFi"
import "@contracts/QuasarMasterCore"
import "@gen/QuasarWallet.code"
import "@wrappers/QuasarAdminTimelock.gen"
import "@wrappers/QuasarDeFi.gen"
import "@wrappers/QuasarMasterCore.gen"

const MIN_DELAY: uint32 = 259200

// Keep the MasterCore mint wire type local: importing QuasarCommon directly
// alongside QuasarAdminTimelock would reintroduce its duplicate Deploy ABI.
struct (0x642b7d07) Mint {
    amount: coins
    receiver: address
}

fun setupUnboundTimelockWithValue(value: coins): (
    QuasarAdminTimelock,
    Treasury,
    Treasury,
    Treasury,
) {
    val admin = testing.treasury("admin-timelock-admin");
    val master = testing.treasury("admin-timelock-master");
    val defi = testing.treasury("admin-timelock-defi");

    val timelock = QuasarAdminTimelock.fromStorage(
        newQuasarAdminTimelockStorage(admin.address, zeroAddress(), zeroAddress(), MIN_DELAY),
    );

    val deployResult = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value,
            dest: { workchain: timelock.address.getWorkchain(), stateInit: timelock.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(deployResult).toHaveSuccessfulDeploy<Deploy>({
        from: admin.address,
        to: timelock.address,
    });
    expect(deployResult).toNotHaveTx({
        from: timelock.address,
        to: admin.address,
        bounced: true,
    });

    return (timelock, admin, master, defi);
}

fun setupTimelockWithValue(value: coins): (QuasarAdminTimelock, Treasury, Treasury, Treasury) {
    val (timelock, admin, master, defi) = setupUnboundTimelockWithValue(value);
    val bindResult = timelock.sendBindManagedTargets(
        admin.address,
        master.address,
        defi.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(bindResult).toHaveSuccessfulTx<BindManagedTargets>({
        from: admin.address,
        to: timelock.address,
    });
    return (timelock, admin, master, defi);
}

fun setupTimelock(): (QuasarAdminTimelock, Treasury, Treasury, Treasury) {
    return setupTimelockWithValue(grams("10"));
}

fun callBody(): cell {
    return beginCell().storeUint(0x12345678, 32).endCell();
}

get fun `test admin timelock: deploy initializes the contract`() {
    val (timelock, admin, master, defi) = setupTimelock();
    expect(timelock.getAdmin()).toEqual(admin.address);
    expect(timelock.getMaster()).toEqual(master.address);
    expect(timelock.getDefi()).toEqual(defi.address);
    expect(timelock.getPendingAdmin()).toEqual(zeroAddress());
    expect(timelock.getMinDelay()).toEqual(MIN_DELAY);
    expect(timelock.getLastQueuedCallId()).toEqual(0);
}

get fun `test admin timelock: target binding is atomic, admin-only, one-shot, and required before use`() {
    val (timelock, admin, master, defi) = setupUnboundTimelockWithValue(grams("10"));
    expect(timelock.getMaster()).toEqual(zeroAddress());
    expect(timelock.getDefi()).toEqual(zeroAddress());

    val outsider = testing.treasury("admin-timelock-bind-outsider");
    val unauthorized = timelock.sendBindManagedTargets(
        outsider.address,
        master.address,
        defi.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(unauthorized).toHaveFailedTx<BindManagedTargets>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 45352,
    });

    val queueBeforeBind = timelock.sendQueueAdminCall(
        admin.address,
        1,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueBeforeBind).toHaveFailedTx<QueueAdminCall>({
        from: admin.address,
        to: timelock.address,
        exitCode: 45355,
    });

    val executeBeforeBind = timelock.sendExecuteAdminCall(
        outsider.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(executeBeforeBind).toHaveFailedTx<ExecuteAdminCall>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 45355,
    });

    val bound = timelock.sendBindManagedTargets(
        admin.address,
        master.address,
        defi.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(bound).toHaveSuccessfulTx<BindManagedTargets>({ to: timelock.address });
    expect(timelock.getMaster()).toEqual(master.address);
    expect(timelock.getDefi()).toEqual(defi.address);

    val rebound = timelock.sendBindManagedTargets(
        admin.address,
        master.address,
        defi.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(rebound).toHaveFailedTx<BindManagedTargets>({
        from: admin.address,
        to: timelock.address,
        exitCode: 45356,
    });
}

get fun `test admin timelock: binding rejects zero, duplicate, and self targets without partial writes`() {
    val (timelock, admin, master, defi) = setupUnboundTimelockWithValue(grams("10"));

    val zeroTarget = timelock.sendBindManagedTargets(
        admin.address,
        zeroAddress(),
        defi.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(
        zeroTarget,
    ).toHaveFailedTx<BindManagedTargets>({ to: timelock.address, exitCode: 45357 });
    expect(timelock.getMaster()).toEqual(zeroAddress());
    expect(timelock.getDefi()).toEqual(zeroAddress());

    val duplicateTarget = timelock.sendBindManagedTargets(
        admin.address,
        master.address,
        master.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(
        duplicateTarget,
    ).toHaveFailedTx<BindManagedTargets>({ to: timelock.address, exitCode: 45357 });

    val selfTarget = timelock.sendBindManagedTargets(
        admin.address,
        timelock.address,
        defi.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(
        selfTarget,
    ).toHaveFailedTx<BindManagedTargets>({ to: timelock.address, exitCode: 45357 });
    expect(timelock.getMaster()).toEqual(zeroAddress());
    expect(timelock.getDefi()).toEqual(zeroAddress());
}

get fun `test admin timelock: empty internal message is a harmless top-up`() {
    val (timelock, admin, _, _) = setupTimelock();
    val result = timelock.sendAny(
        admin.address,
        beginCell().endCell(),
        { bounce: false, value: grams("0.2") },
    );
    expect(result).toHaveSuccessfulTx({ from: admin.address, to: timelock.address });
}

get fun `test admin timelock: deploy reply covers funded reserve branch`() {
    val (timelock, admin, _, _) = setupTimelockWithValue(grams("1"));
    expect(timelock.getAdmin()).toEqual(admin.address);
    expect(timelock.getMinDelay()).toEqual(MIN_DELAY);
    val secondDeploy = timelock.sendDeploy(
        admin.address,
        1,
        { bounce: false, value: grams("1") },
    );
    expect(secondDeploy).toHaveSuccessfulTx<Deploy>({
        from: admin.address,
        to: timelock.address,
    });
}

get fun `test admin timelock: unknown message is rejected`() {
    val (timelock, admin, _, _) = setupTimelock();
    val result = timelock.sendAny(
        admin.address,
        beginCell().storeUint(0xdeadbeef, 32).endCell(),
        { bounce: false, value: grams("0.2") },
    );
    expect(result).toHaveFailedTx({
        from: admin.address,
        to: timelock.address,
        exitCode: 130,
    });
}

get fun `test admin timelock: authorized queue stores managed call`() {
    val (timelock, admin, master, _) = setupTimelock();
    val queuedAt = testing.getNow();
    val result = timelock.sendQueueAdminCall(
        admin.address,
        7,
        master.address,
        grams("0.1"),
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(result).toHaveSuccessfulTx<QueueAdminCall>({
        from: admin.address,
        to: timelock.address,
    });
    expect(timelock.getLastQueuedCallId()).toEqual(7);

    val pending = timelock.getPendingCall(7);
    expect(pending).toBeNotNull();
    if (pending == null) {
        return;
    }
    expect(pending.target).toEqual(master.address);
    expect(pending.value).toEqual(grams("0.1"));
    expect(pending.executeAt).toEqual((queuedAt + MIN_DELAY) as int);
}

get fun `test admin timelock: unauthorized queue cancel and propose are rejected`() {
    val (timelock, admin, master, _) = setupTimelock();
    val outsider = testing.treasury("admin-timelock-outsider");

    val queueResult = timelock.sendQueueAdminCall(
        outsider.address,
        1,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueResult).toHaveFailedTx<QueueAdminCall>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 45352,
    });

    val cancelResult = timelock.sendCancelAdminCall(
        outsider.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(cancelResult).toHaveFailedTx<CancelAdminCall>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 45352,
    });

    val proposeResult = timelock.sendProposeAdmin(
        outsider.address,
        admin.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(proposeResult).toHaveFailedTx<ProposeAdmin>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 45352,
    });

    val zeroAdminResult = timelock.sendProposeAdmin(
        admin.address,
        zeroAddress(),
        { bounce: false, value: grams("0.2") },
    );
    expect(zeroAdminResult).toHaveFailedTx<ProposeAdmin>({
        from: admin.address,
        to: timelock.address,
        exitCode: 29685,
    });
}

get fun `test admin timelock: only master and nonzero defi are managed targets`() {
    val (timelock, admin, master, defi) = setupTimelock();
    val unmanaged = testing.treasury("admin-timelock-unmanaged");

    val masterResult = timelock.sendQueueAdminCall(
        admin.address,
        1,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(masterResult).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    val defiResult = timelock.sendQueueAdminCall(
        admin.address,
        2,
        defi.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(defiResult).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    val unmanagedResult = timelock.sendQueueAdminCall(
        admin.address,
        3,
        unmanaged.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(unmanagedResult).toHaveFailedTx<QueueAdminCall>({
        from: admin.address,
        to: timelock.address,
        exitCode: 42797,
    });
}

get fun `test admin timelock: queue ids must strictly increase`() {
    val (timelock, admin, master, _) = setupTimelock();

    val first = timelock.sendQueueAdminCall(
        admin.address,
        10,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(first).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    val duplicate = timelock.sendQueueAdminCall(
        admin.address,
        10,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(duplicate).toHaveFailedTx<QueueAdminCall>({
        from: admin.address,
        to: timelock.address,
        exitCode: 36252,
    });

    val lower = timelock.sendQueueAdminCall(
        admin.address,
        9,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(lower).toHaveFailedTx<QueueAdminCall>({
        from: admin.address,
        to: timelock.address,
        exitCode: 36252,
    });

    val higher = timelock.sendQueueAdminCall(
        admin.address,
        11,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(higher).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });
    expect(timelock.getLastQueuedCallId()).toEqual(11);
}

get fun `test admin timelock: execution is delayed, permissionless, and deletes first`() {
    val (timelock, admin, master, _) = setupTimelock();
    val outsider = testing.treasury("admin-timelock-executor");

    val queueResult = timelock.sendQueueAdminCall(
        admin.address,
        1,
        master.address,
        grams("0.1"),
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueResult).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    val early = timelock.sendExecuteAdminCall(
        outsider.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(early).toHaveFailedTx<ExecuteAdminCall>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 28248,
    });
    expect(timelock.getPendingCall(1)).toBeNotNull();

    val pending = timelock.getPendingCall(1);
    expect(pending).toBeNotNull();
    if (pending == null) {
        return;
    }
    testing.setNow(pending.executeAt as uint32);

    val ready = timelock.sendExecuteAdminCall(
        outsider.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(ready).toHaveSuccessfulTx<ExecuteAdminCall>({
        from: outsider.address,
        to: timelock.address,
    });
    expect(ready).toHaveSuccessfulTx({
        from: timelock.address,
        to: master.address,
        value: grams("0.1"),
        body: callBody(),
    });
    expect(timelock.getPendingCall(1)).toBeNull();
}

get fun `test admin timelock: insufficient execution funds leave call cancellable`() {
    val (timelock, admin, master, _) = setupTimelockWithValue(grams("1"));
    val queueResult = timelock.sendQueueAdminCall(
        admin.address,
        1,
        master.address,
        grams("10"),
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueResult).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    val pending = timelock.getPendingCall(1);
    expect(pending).toBeNotNull();
    if (pending == null) {
        return;
    }
    testing.setNow(pending.executeAt as uint32);
    val beforeState = testing.getAccountState(timelock.address);
    expect(beforeState).toBeNotNull();
    if (beforeState == null) {
        return;
    }
    val balanceBeforeExecute = beforeState.storage.balance.grams;
    expect(balanceBeforeExecute).toBeGreater(grams("0.05"));
    expect(balanceBeforeExecute + grams("0.2")).toBeLess(grams("10"));

    val underfunded = timelock.sendExecuteAdminCall(
        admin.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(underfunded).toHaveTx<ExecuteAdminCall>({
        from: admin.address,
        to: timelock.address,
        actionExitCode: 37,
    });
    expect(timelock.getPendingCall(1)).toBeNotNull();
    val afterFailureState = testing.getAccountState(timelock.address);
    expect(afterFailureState).toBeNotNull();
    if (afterFailureState == null) {
        return;
    }
    expect(afterFailureState.storage.balance.grams).toBeGreater(grams("0.05"));

    val cancelled = timelock.sendCancelAdminCall(
        admin.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(cancelled).toHaveSuccessfulTx<CancelAdminCall>({ to: timelock.address });
    expect(timelock.getPendingCall(1)).toBeNull();
    val afterCancelState = testing.getAccountState(timelock.address);
    expect(afterCancelState).toBeNotNull();
    if (afterCancelState == null) {
        return;
    }
    expect(afterCancelState.storage.balance.grams).toBeGreater(grams("0.05"));
}

get fun `test admin timelock: bounced managed call is one-shot and can be safely requeued or cancelled`() {
    val admin = testing.treasury("admin-timelock-bounce-admin");
    val defi = testing.treasury("admin-timelock-bounce-defi");
    // The target is configured as the managed master but intentionally has no
    // deployed account/code, so TON must bounce the execute message.
    val master = address("0:7777777777777777777777777777777777777777777777777777777777777777");
    val timelock = QuasarAdminTimelock.fromStorage(
        newQuasarAdminTimelockStorage(admin.address, master, defi.address, MIN_DELAY),
    );
    val timelockDeployment = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("10"),
            dest: { workchain: timelock.address.getWorkchain(), stateInit: timelock.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(timelockDeployment).toHaveSuccessfulDeploy({ to: timelock.address });

    val queued = timelock.sendQueueAdminCall(
        admin.address,
        1,
        master,
        grams("0.1"),
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queued).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });
    val original = timelock.getPendingCall(1);
    expect(original).toBeNotNull();
    if (original == null) {
        return;
    }
    testing.setNow(original.executeAt as uint32);

    val failedTargetExecution = timelock.sendExecuteAdminCall(
        admin.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(failedTargetExecution).toHaveSuccessfulTx<ExecuteAdminCall>({
        from: admin.address,
        to: timelock.address,
    });
    expect(failedTargetExecution).toHaveTx({
        from: master,
        to: timelock.address,
        bounced: true,
    });
    expect(timelock.getPendingCall(1)).toBeNull();

    // A failed one-shot call is not silently retried with the same ID. Admin
    // explicitly re-queues under a fresh monotonic ID and may cancel that call.
    val requeued = timelock.sendQueueAdminCall(
        admin.address,
        2,
        master,
        grams("0.1"),
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(requeued).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });
    val retry = timelock.getPendingCall(2);
    expect(retry).toBeNotNull();
    if (retry != null) {
        expect(retry.executeAt).toEqual((testing.getNow() + MIN_DELAY) as int);
    }
    val cancelled = timelock.sendCancelAdminCall(
        admin.address,
        2,
        { bounce: false, value: grams("0.2") },
    );
    expect(cancelled).toHaveSuccessfulTx<CancelAdminCall>({ to: timelock.address });
    expect(timelock.getPendingCall(2)).toBeNull();
}

get fun `test admin timelock: admin can cancel a call and cancellation is authorized`() {
    val (timelock, admin, master, _) = setupTimelock();
    val outsider = testing.treasury("admin-timelock-cancel-outsider");

    val queueResult = timelock.sendQueueAdminCall(
        admin.address,
        1,
        master.address,
        0,
        callBody(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueResult).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    val unauthorized = timelock.sendCancelAdminCall(
        outsider.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(unauthorized).toHaveFailedTx<CancelAdminCall>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 45352,
    });

    val cancelled = timelock.sendCancelAdminCall(
        admin.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(cancelled).toHaveSuccessfulTx<CancelAdminCall>({ to: timelock.address });
    expect(timelock.getPendingCall(1)).toBeNull();
}

get fun `test admin timelock: admin transfer is cancellable and delayed`() {
    val (timelock, admin, _master, _) = setupTimelock();
    val newAdmin = testing.treasury("admin-timelock-new-admin");
    val outsider = testing.treasury("admin-timelock-transfer-outsider");

    val propose = timelock.sendProposeAdmin(
        admin.address,
        newAdmin.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(propose).toHaveSuccessfulTx<ProposeAdmin>({ to: timelock.address });
    expect(timelock.getPendingAdmin()).toEqual(newAdmin.address);

    val unauthorizedCancel = timelock.sendCancelAdminTransfer(
        outsider.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(unauthorizedCancel).toHaveFailedTx<CancelAdminTransfer>({
        from: outsider.address,
        to: timelock.address,
        exitCode: 45352,
    });

    val cancelled = timelock.sendCancelAdminTransfer(
        admin.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(cancelled).toHaveSuccessfulTx<CancelAdminTransfer>({ to: timelock.address });
    expect(timelock.getPendingAdmin()).toEqual(zeroAddress());

    val proposeAgain = timelock.sendProposeAdmin(
        admin.address,
        newAdmin.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(proposeAgain).toHaveSuccessfulTx<ProposeAdmin>({ to: timelock.address });
    val transferAt = timelock.getAdminTransferAt();
    expect(transferAt).toBeGreaterOrEqual(testing.getNow());

    val earlyAccept = timelock.sendAcceptAdmin(
        newAdmin.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(earlyAccept).toHaveFailedTx<AcceptAdmin>({
        from: newAdmin.address,
        to: timelock.address,
        exitCode: 51627,
    });

    testing.setNow(transferAt as uint32);
    val accepted = timelock.sendAcceptAdmin(
        newAdmin.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(accepted).toHaveSuccessfulTx<AcceptAdmin>({
        from: newAdmin.address,
        to: timelock.address,
    });
    expect(timelock.getAdmin()).toEqual(newAdmin.address);
    expect(timelock.getPendingAdmin()).toEqual(zeroAddress());
}

get fun `test admin timelock: real MasterCore and DeFi accept privileged calls only through delayed timelock execution`() {
    testing.setNow(100);
    val admin = testing.treasury("admin-timelock-e2e-admin");
    val receiver = testing.treasury("admin-timelock-e2e-receiver");

    // Deploy the Timelock without targets so its address can be used as the
    // owner in both target StateInit cells (no circular address dependency).
    val timelock = QuasarAdminTimelock.fromStorage(
        newQuasarAdminTimelockStorage(admin.address, zeroAddress(), zeroAddress(), MIN_DELAY),
    );
    val timelockDeploy = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("10"),
            dest: { workchain: timelock.address.getWorkchain(), stateInit: timelock.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(timelockDeploy).toHaveSuccessfulDeploy<Deploy>({ to: timelock.address });

    val coreContent = beginCell()
        .storeUint(1, 8)
        .storeString("https://example.invalid/qsr.json")
        .endCell();
    val core = QuasarMasterCore.fromStorage(
        newQuasarMasterCoreStorage(timelock.address, coreContent, quasarWalletCompiledCode()),
    );
    val coreDeploy = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: core.address.getWorkchain(), stateInit: core.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(coreDeploy).toHaveSuccessfulDeploy<Deploy>({ to: core.address });

    val defi = QuasarDeFi.fromStorage(newQuasarDeFiStorage(timelock.address, core.address));
    val defiDeploy = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("5"),
            dest: { workchain: defi.address.getWorkchain(), stateInit: defi.stateInit! },
            body: Deploy { queryId: 0 },
        }),
    );
    expect(defiDeploy).toHaveSuccessfulDeploy<Deploy>({ to: defi.address });

    // Bind only after both deployed contracts already have Timelock ownership.
    val bind = timelock.sendBindManagedTargets(
        admin.address,
        core.address,
        defi.address,
        { bounce: false, value: grams("0.2") },
    );
    expect(bind).toHaveSuccessfulTx<BindManagedTargets>({ to: timelock.address });
    expect(timelock.getMaster()).toEqual(core.address);
    expect(timelock.getDefi()).toEqual(defi.address);
    expect(core.getJettonData().adminAddress).toEqual(timelock.address);
    expect(defi.owner()).toEqual(timelock.address);

    // Direct EOA privilege must fail at each actual target.
    val directMint = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: core.address,
            body: Mint {
                amount: 1000,
                receiver: receiver.address,
            },
        }),
    );
    expect(directMint).toHaveFailedTx<Mint>({ to: core.address, exitCode: 1000 });

    val directFeeChange = net.send(
        admin.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.2"),
            dest: defi.address,
            body: SetFeeBps { feeBps: 25 },
        }),
    );
    expect(directFeeChange).toHaveFailedTx<SetFeeBps>({ to: defi.address, exitCode: 1200 });

    // Queue actual privileged target messages. Neither target sees the EOA:
    // the outbound sender is the Timelock contract itself.
    val queueCore = timelock.sendQueueAdminCall(
        admin.address,
        1,
        core.address,
        grams("0.2"),
        Mint {
            amount: 1000,
            receiver: receiver.address,
        }.toCell(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueCore).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    val queueDefi = timelock.sendQueueAdminCall(
        admin.address,
        2,
        defi.address,
        grams("0.2"),
        SetFeeBps { feeBps: 25 }.toCell(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueDefi).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });
    // Cancellation is also exercised against the real managed Core target.
    val queueCancelled = timelock.sendQueueAdminCall(
        admin.address,
        3,
        core.address,
        grams("0.2"),
        Mint {
            amount: 5,
            receiver: receiver.address,
        }.toCell(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueCancelled).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });
    expect(timelock.getPendingCall(3)).toBeNotNull();
    val cancel = timelock.sendCancelAdminCall(
        admin.address,
        3,
        { bounce: false, value: grams("0.2") },
    );
    expect(cancel).toHaveSuccessfulTx<CancelAdminCall>({ to: timelock.address });
    expect(timelock.getPendingCall(3)).toBeNull();

    // Queue a deliberately invalid fee against the real DeFi target. The
    // target must reject it and bounce the message; Timelock consumes the
    // one-shot call before sending, so the failed call cannot be replayed.
    val queueRejectedFee = timelock.sendQueueAdminCall(
        admin.address,
        4,
        defi.address,
        grams("0.2"),
        SetFeeBps { feeBps: 31 }.toCell(),
        { bounce: false, value: grams("0.2") },
    );
    expect(queueRejectedFee).toHaveSuccessfulTx<QueueAdminCall>({ to: timelock.address });

    expect(core.getJettonData().totalSupply).toEqual(0);
    expect(defi.pendingFee()).toEqual(0);

    val early = timelock.sendExecuteAdminCall(
        admin.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(early).toHaveFailedTx<ExecuteAdminCall>({ to: timelock.address, exitCode: 28248 });

    // The full 72-hour delay is respected for both calls.
    testing.setNow(100 + MIN_DELAY);
    val rejectedFeeExecution = timelock.sendExecuteAdminCall(
        admin.address,
        4,
        { bounce: false, value: grams("0.2") },
    );
    expect(rejectedFeeExecution).toHaveSuccessfulTx<ExecuteAdminCall>({ to: timelock.address });
    expect(rejectedFeeExecution).toHaveFailedTx<SetFeeBps>({
        from: timelock.address,
        to: defi.address,
        exitCode: 1201,
    });
    // The bounce itself is expected to reach Timelock; the contract does
    // not consume bounced target messages, so do not assert its success.
    expect(rejectedFeeExecution).toHaveTx({
        from: defi.address,
        to: timelock.address,
        bounced: true,
    });
    expect(timelock.getPendingCall(4)).toBeNull();
    expect(defi.pendingFee()).toEqual(0);
    val rejectedFeeReplay = timelock.sendExecuteAdminCall(
        admin.address,
        4,
        { bounce: false, value: grams("0.2") },
    );
    expect(rejectedFeeReplay).toHaveFailedTx<ExecuteAdminCall>({
        to: timelock.address,
        exitCode: 45026,
    });

    val cancelledReplay = timelock.sendExecuteAdminCall(
        admin.address,
        3,
        { bounce: false, value: grams("0.2") },
    );
    expect(cancelledReplay).toHaveFailedTx<ExecuteAdminCall>({
        to: timelock.address,
        exitCode: 45026,
    });

    val executeCore = timelock.sendExecuteAdminCall(
        admin.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(executeCore).toHaveSuccessfulTx<ExecuteAdminCall>({ to: timelock.address });
    expect(executeCore).toHaveSuccessfulTx<Mint>({ from: timelock.address, to: core.address });
    expect(core.getJettonData().totalSupply).toEqual(1000);

    val executeDefi = timelock.sendExecuteAdminCall(
        admin.address,
        2,
        { bounce: false, value: grams("0.2") },
    );
    expect(executeDefi).toHaveSuccessfulTx<ExecuteAdminCall>({ to: timelock.address });
    expect(executeDefi).toHaveSuccessfulTx<SetFeeBps>({ from: timelock.address, to: defi.address });
    expect(defi.pendingFee()).toEqual(25);
    expect(defi.pendingFeeAt()).toEqual(100 + MIN_DELAY + 172800);

    // Consumed calls cannot be replayed, and the admin cannot re-run them.
    val replayCore = timelock.sendExecuteAdminCall(
        admin.address,
        1,
        { bounce: false, value: grams("0.2") },
    );
    expect(replayCore).toHaveFailedTx<ExecuteAdminCall>({ to: timelock.address, exitCode: 45026 });
    expect(core.getJettonData().totalSupply).toEqual(1000);
}
