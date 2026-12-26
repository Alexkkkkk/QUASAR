import "@acton/emulation/network"
import "@acton/emulation/testing"
import "@acton/testing/expect"
import "@contracts/QuasarHealthRegistry"
import "@wrappers/QuasarHealthRegistry.gen"

struct HealthRegistryFixture {
    registry: QuasarHealthRegistry
    owner: Treasury
    reporter: Treasury
    outsider: Treasury
}

fun setupHealthRegistry(): HealthRegistryFixture {
    testing.setNow(1000);
    val owner = testing.treasury("health-registry-owner");
    val reporter = testing.treasury("health-registry-master-reporter");
    val outsider = testing.treasury("health-registry-outsider");
    val registry = QuasarHealthRegistry.fromStorage(
        newQuasarHealthRegistryStorage(owner.address, 300),
    );
    val initialized = net.send(
        owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("1"),
            dest: { workchain: registry.address.getWorkchain(), stateInit: registry.stateInit! },
            body: SetHealthReporter {
                moduleId: 1,
                reporter: reporter.address,
            },
        }),
    );
    expect(initialized).toHaveSuccessfulTx<SetHealthReporter>({
        from: owner.address,
        to: registry.address,
    });
    return {
        registry,
        owner,
        reporter,
        outsider,
    };
}

get fun `test health registry: only owner can configure module reporters`() {
    val fixture = setupHealthRegistry();
    val forged = net.send(
        fixture.outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SetHealthReporter {
                moduleId: 2,
                reporter: fixture.outsider.address,
            },
        }),
    );
    expect(forged).toHaveFailedTx<SetHealthReporter>({
        from: fixture.outsider.address,
        to: fixture.registry.address,
        exitCode: 2200,
    });
}

get fun `test health registry: only configured reporter can submit an attestation`() {
    val fixture = setupHealthRegistry();
    val forged = net.send(
        fixture.outsider.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 1,
                invariantHash: 0x1234,
            },
        }),
    );
    expect(forged).toHaveFailedTx<SubmitModuleHealth>({
        from: fixture.outsider.address,
        to: fixture.registry.address,
        exitCode: 2213,
    });

    val accepted = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 1,
                invariantHash: 0x1234,
            },
        }),
    );
    expect(accepted).toHaveSuccessfulTx<SubmitModuleHealth>({
        from: fixture.reporter.address,
        to: fixture.registry.address,
    });
    val record = fixture.registry.getModuleHealth(1);
    assert (record != null) throw 2299;
    expect(record.nonce).toEqual(1);
    expect(record.status).toEqual(1);
    expect(record.invariantHash).toEqual(0x1234);
    expect(record.reportHash != 0).toBeTrue();
}

get fun `test health registry: repeated nonce is rejected`() {
    val fixture = setupHealthRegistry();
    val first = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 7,
                checkedAt: 1000,
                validUntil: 1200,
                status: 1,
                invariantHash: 0x11,
            },
        }),
    );
    expect(first).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });

    val replay = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 7,
                checkedAt: 1000,
                validUntil: 1200,
                status: 3,
                invariantHash: 0x22,
            },
        }),
    );
    expect(replay).toHaveFailedTx<SubmitModuleHealth>({
        from: fixture.reporter.address,
        to: fixture.registry.address,
        exitCode: 2214,
    });
    val current = fixture.registry.getModuleHealth(1);
    assert (current != null) throw 2299;
    expect(current.status).toEqual(1);
}

get fun `test health registry: expired and overlong reports are rejected`() {
    val fixture = setupHealthRegistry();
    val expired = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 1,
                checkedAt: 700,
                validUntil: 999,
                status: 1,
                invariantHash: 0x11,
            },
        }),
    );
    expect(expired).toHaveFailedTx<SubmitModuleHealth>({
        to: fixture.registry.address,
        exitCode: 2217,
    });

    val overlong = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1400,
                status: 1,
                invariantHash: 0x11,
            },
        }),
    );
    expect(overlong).toHaveFailedTx<SubmitModuleHealth>({
        to: fixture.registry.address,
        exitCode: 2219,
    });
}

get fun `test health registry: reporter rotation preserves nonce and revokes old reporter`() {
    val fixture = setupHealthRegistry();
    val first = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 3,
                checkedAt: 1000,
                validUntil: 1200,
                status: 1,
                invariantHash: 0x11,
            },
        }),
    );
    expect(first).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });

    val nextReporter = testing.treasury("health-registry-next-reporter");
    val rotated = net.send(
        fixture.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SetHealthReporter {
                moduleId: 1,
                reporter: nextReporter.address,
            },
        }),
    );
    expect(rotated).toHaveSuccessfulTx<SetHealthReporter>({ to: fixture.registry.address });
    val invalidated = fixture.registry.getModuleHealth(1);
    assert (invalidated != null) throw 2299;
    expect(invalidated.status).toEqual(0);
    expect(invalidated.validUntil).toEqual(0);

    val oldReporter = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 4,
                checkedAt: 1000,
                validUntil: 1200,
                status: 3,
                invariantHash: 0x22,
            },
        }),
    );
    expect(oldReporter).toHaveFailedTx<SubmitModuleHealth>({
        from: fixture.reporter.address,
        to: fixture.registry.address,
        exitCode: 2213,
    });

    val newReport = net.send(
        nextReporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 4,
                checkedAt: 1000,
                validUntil: 1200,
                status: 3,
                invariantHash: 0x22,
            },
        }),
    );
    expect(newReport).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });
    val current = fixture.registry.getModuleHealth(1);
    assert (current != null) throw 2299;
    expect(current.nonce).toEqual(4);
    expect(current.status).toEqual(3);
}

get fun `test health registry: unsupported module IDs and statuses are rejected`() {
    val fixture = setupHealthRegistry();
    val unsupported = net.send(
        fixture.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SetHealthReporter {
                moduleId: 6,
                reporter: fixture.reporter.address,
            },
        }),
    );
    expect(unsupported).toHaveFailedTx<SetHealthReporter>({
        to: fixture.registry.address,
        exitCode: 2201,
    });

    val invalidStatus = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 0,
                invariantHash: 0x11,
            },
        }),
    );
    expect(invalidStatus).toHaveFailedTx<SubmitModuleHealth>({
        to: fixture.registry.address,
        exitCode: 2215,
    });
}

get fun `test health registry: all five protocol module IDs accept isolated reports`() {
    val fixture = setupHealthRegistry();
    val configure2 = net.send(
        fixture.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SetHealthReporter {
                moduleId: 2,
                reporter: fixture.reporter.address,
            },
        }),
    );
    expect(configure2).toHaveSuccessfulTx<SetHealthReporter>({
        to: fixture.registry.address,
    });

    val configure3 = net.send(
        fixture.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SetHealthReporter {
                moduleId: 3,
                reporter: fixture.reporter.address,
            },
        }),
    );
    expect(configure3).toHaveSuccessfulTx<SetHealthReporter>({
        to: fixture.registry.address,
    });

    val configure4 = net.send(
        fixture.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SetHealthReporter {
                moduleId: 4,
                reporter: fixture.reporter.address,
            },
        }),
    );
    expect(configure4).toHaveSuccessfulTx<SetHealthReporter>({
        to: fixture.registry.address,
    });

    val configure5 = net.send(
        fixture.owner.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SetHealthReporter {
                moduleId: 5,
                reporter: fixture.reporter.address,
            },
        }),
    );
    expect(configure5).toHaveSuccessfulTx<SetHealthReporter>({
        to: fixture.registry.address,
    });

    val master = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 1,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 1,
                invariantHash: 0x101,
            },
        }),
    );
    expect(master).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });

    val defi = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 2,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 2,
                invariantHash: 0x202,
            },
        }),
    );
    expect(defi).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });

    val staking = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 3,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 1,
                invariantHash: 0x303,
            },
        }),
    );
    expect(staking).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });

    val referral = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 4,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 3,
                invariantHash: 0x404,
            },
        }),
    );
    expect(referral).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });

    val timelock = net.send(
        fixture.reporter.address,
        createMessage({
            bounce: BounceMode.NoBounce,
            value: grams("0.1"),
            dest: fixture.registry.address,
            body: SubmitModuleHealth {
                moduleId: 5,
                nonce: 1,
                checkedAt: 1000,
                validUntil: 1200,
                status: 1,
                invariantHash: 0x505,
            },
        }),
    );
    expect(timelock).toHaveSuccessfulTx<SubmitModuleHealth>({ to: fixture.registry.address });

    val masterRecord = fixture.registry.getModuleHealth(1);
    val defiRecord = fixture.registry.getModuleHealth(2);
    val stakingRecord = fixture.registry.getModuleHealth(3);
    val referralRecord = fixture.registry.getModuleHealth(4);
    val timelockRecord = fixture.registry.getModuleHealth(5);
    assert (
        masterRecord != null && defiRecord != null && stakingRecord != null &&
        referralRecord != null &&
        timelockRecord != null
    ) throw 2299;
    expect(masterRecord.status).toEqual(1);
    expect(defiRecord.status).toEqual(2);
    expect(stakingRecord.status).toEqual(1);
    expect(referralRecord.status).toEqual(3);
    expect(timelockRecord.status).toEqual(1);
}
