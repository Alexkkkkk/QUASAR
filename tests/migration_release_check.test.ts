import test from "node:test";
import assert from "node:assert/strict";
import { validate } from "../scripts/migration_release_check.js";

type Evidence = Parameters<typeof validate>[0];

const evidence: Evidence = {
  snapshot: {
    schemaVersion: 1,
    domain: "QUASAR-MIGRATION-V1",
    network: "testnet",
    oldMaster: "0:old",
    snapshotBlock: "123",
    snapshotHash: "a".repeat(64),
    merkleRoot: "b".repeat(64),
    totals: { qsr: { eligible: "100", excluded: "5", records: 2 } },
  },
  approvedRoot: "b".repeat(64),
  oldDeployment: { network: "testnet", master: "0:old", snapshotBlock: "123" },
  newDeployment: {
    network: "testnet",
    master: "0:new",
    codeHash: "c".repeat(64),
    stateInitHash: "d".repeat(64),
    abiHash: "e".repeat(64),
    releaseCommit: "abc123",
  },
  reconciledTotals: { qsr: { eligible: "100", excluded: "5", residual: "0" } },
  approvals: {
    governance: true,
    independentSnapshot: true,
    securityReview: true,
    testnetRehearsal: true,
    multisigGo: true,
  },
};

test("release evidence reaches GO only when every gate is final", () => {
  assert.deepEqual(validate(evidence), {
    status: "GO",
    snapshotHash: "a".repeat(64),
    merkleRoot: "b".repeat(64),
  });
});

test("old and new deployment identities must differ", () => {
  assert.throws(
    () => validate({ ...evidence, newDeployment: { ...evidence.newDeployment, master: "0:old" } }),
    /new deployment must use a new master address/,
  );
});

test("non-zero residuals fail closed", () => {
  assert.throws(
    () =>
      validate({
        ...evidence,
        reconciledTotals: { qsr: { eligible: "100", excluded: "5", residual: "1" } },
      }),
    /non-zero reconciliation residual/,
  );
});

test("missing approvals fail closed", () => {
  assert.throws(
    () => validate({ ...evidence, approvals: { ...evidence.approvals, securityReview: false } }),
    /required approval is missing: securityReview/,
  );
});
