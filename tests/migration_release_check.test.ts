import test from "node:test";
import assert from "node:assert/strict";
import { build } from "../scripts/migration_snapshot.js";
import { validate } from "../scripts/migration_release_check.js";

type Evidence = Parameters<typeof validate>[0];
const addr = (digit: string) => `0:${digit.repeat(64)}`;
const oldMaster = addr("0");
const snapshot = build({
  network: "testnet",
  oldMaster,
  snapshotBlock: "123",
  snapshotTimestamp: "2026-10-25T00:00:00.000Z",
  records: [
    {
      id: "holder:alice",
      assetClass: "qsr",
      beneficiary: addr("1"),
      amount: "100",
      status: "eligible",
      source: "tx:1",
    },
    {
      id: "holder:excluded",
      assetClass: "qsr",
      beneficiary: addr("2"),
      amount: "5",
      status: "excluded",
      source: "tx:2",
      exclusionReason: "disputed source record",
    },
    {
      id: "stake:alice",
      assetClass: "stake",
      beneficiary: addr("1"),
      amount: "7",
      status: "eligible",
      source: "getter:get_stake_info",
    },
  ],
  declaredTotals: { qsr: "100", stake: "7" },
});

const evidence: Evidence = {
  snapshot,
  approvedRoot: snapshot.merkleRoot,
  oldDeployment: { network: "testnet", master: oldMaster, snapshotBlock: "123" },
  newDeployment: {
    network: "testnet",
    master: addr("f"),
    codeHash: "c".repeat(64),
    stateInitHash: "d".repeat(64),
    abiHash: "e".repeat(64),
    releaseCommit: "a".repeat(40),
  },
  reconciledTotals: Object.fromEntries(
    Object.entries(snapshot.totals).map(([assetClass, totals]) => [
      assetClass,
      { eligible: totals.eligible, excluded: totals.excluded, residual: "0" },
    ]),
  ),
  approvals: {
    governance: true,
    independentSnapshot: true,
    securityReview: true,
    testnetRehearsal: true,
    multisigGo: true,
  },
};

test("release evidence reaches GO only when the full snapshot and every gate verify", () => {
  assert.deepEqual(validate(evidence), {
    status: "GO",
    snapshotHash: snapshot.snapshotHash,
    merkleRoot: snapshot.merkleRoot,
  });
});

test("old and new deployment identities must be canonical and different", () => {
  assert.throws(
    () =>
      validate({ ...evidence, newDeployment: { ...evidence.newDeployment, master: oldMaster } }),
    /new deployment must use a new master address/,
  );
  assert.throws(
    () => validate({ ...evidence, oldDeployment: { ...evidence.oldDeployment, master: "0:old" } }),
    /valid canonical TON address/,
  );
});

test("non-zero residuals and approved-root mismatches fail closed", () => {
  assert.throws(
    () =>
      validate({
        ...evidence,
        reconciledTotals: {
          ...evidence.reconciledTotals,
          qsr: { eligible: "100", excluded: "5", residual: "1" },
        },
      }),
    /non-zero reconciliation residual/,
  );
  assert.throws(
    () => validate({ ...evidence, approvedRoot: "f".repeat(64) }),
    /approvedRoot does not match verified snapshot/,
  );
});

test("mutated snapshots and forged totals are rejected even when reconciliation agrees with them", () => {
  const mutatedRecords = snapshot.records.map((record, index) =>
    index === 0 ? { ...record, amount: "101" } : record,
  );
  assert.throws(
    () => validate({ ...evidence, snapshot: { ...snapshot, records: mutatedRecords } }),
    /eligible total mismatch/,
  );

  const forgedSnapshot = {
    ...snapshot,
    totals: { ...snapshot.totals, qsr: { eligible: "101", excluded: "5", records: 2 } },
  };
  assert.throws(
    () =>
      validate({
        ...evidence,
        snapshot: forgedSnapshot,
        reconciledTotals: {
          ...evidence.reconciledTotals,
          qsr: { eligible: "101", excluded: "5", residual: "0" },
        },
      }),
    /totals does not match recomputed snapshot data/,
  );

  assert.throws(
    () =>
      validate({
        ...evidence,
        snapshot: { ...snapshot, leaves: snapshot.leaves.slice(1) },
      }),
    /leaves does not match recomputed snapshot data/,
  );
});

test("every required approval key must be present and true", () => {
  const names = [
    "governance",
    "independentSnapshot",
    "securityReview",
    "testnetRehearsal",
    "multisigGo",
  ] as const;
  for (const name of names) {
    const approvals: Partial<Evidence["approvals"]> = { ...evidence.approvals };
    delete approvals[name];
    assert.throws(
      () => validate({ ...evidence, approvals: approvals as Evidence["approvals"] }),
      new RegExp(`required approval is missing: ${name}`),
    );
  }
  assert.throws(
    () => validate({ ...evidence, approvals: { ...evidence.approvals, securityReview: false } }),
    /required approval is missing: securityReview/,
  );
});
