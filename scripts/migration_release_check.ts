#!/usr/bin/env node
import { readFileSync } from "node:fs";

type Totals = { eligible: string; excluded: string; records: number };
type Snapshot = {
  schemaVersion: number;
  domain: string;
  network: string;
  oldMaster: string;
  snapshotBlock: string;
  snapshotHash: string;
  merkleRoot: string;
  totals: Record<string, Totals>;
};

type ReleaseEvidence = {
  snapshot: Snapshot;
  approvedRoot: string;
  oldDeployment: { network: string; master: string; snapshotBlock: string };
  newDeployment: {
    network: string;
    master: string;
    codeHash: string;
    stateInitHash: string;
    abiHash: string;
    releaseCommit: string;
  };
  reconciledTotals: Record<string, { eligible: string; excluded: string; residual: string }>;
  approvals: {
    governance: boolean;
    independentSnapshot: boolean;
    securityReview: boolean;
    testnetRehearsal: boolean;
    multisigGo: boolean;
  };
};

const PLACEHOLDER = /<[^>]+>|^(?:TODO|TBD|REPLACE_ME|UNKNOWN)$/i;

function fail(message: string): never {
  throw new Error(`migration release check: ${message}`);
}

function required(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0 || PLACEHOLDER.test(value)) {
    fail(`${field} must be a final non-placeholder value`);
  }
  return value;
}

function nonNegativeInteger(value: unknown, field: string): bigint {
  const text = required(value, field);
  if (!/^(0|[1-9][0-9]*)$/.test(text)) fail(`${field} must be an unsigned base-unit integer`);
  return BigInt(text);
}

function assertFinalHash(value: unknown, field: string): string {
  const hash = required(value, field);
  if (!/^[0-9a-f]{64}$/i.test(hash)) fail(`${field} must be a 32-byte hexadecimal hash`);
  return hash.toLowerCase();
}

function validate(evidence: ReleaseEvidence): {
  status: "GO";
  snapshotHash: string;
  merkleRoot: string;
} {
  const snapshot = evidence.snapshot;
  if (snapshot.schemaVersion !== 1) fail("unsupported snapshot schema version");
  if (snapshot.domain !== "QUASAR-MIGRATION-V1") fail("unexpected snapshot domain");
  required(snapshot.network, "snapshot.network");
  required(snapshot.oldMaster, "snapshot.oldMaster");
  required(snapshot.snapshotBlock, "snapshot.snapshotBlock");
  const snapshotHash = assertFinalHash(snapshot.snapshotHash, "snapshot.snapshotHash");
  const merkleRoot = assertFinalHash(snapshot.merkleRoot, "snapshot.merkleRoot");
  if (required(evidence.approvedRoot, "approvedRoot").toLowerCase() !== merkleRoot)
    fail("approvedRoot does not match snapshot.merkleRoot");

  if (required(evidence.oldDeployment.network, "oldDeployment.network") !== snapshot.network)
    fail("old deployment network does not match snapshot");
  if (required(evidence.oldDeployment.master, "oldDeployment.master") !== snapshot.oldMaster)
    fail("old deployment master does not match snapshot");
  if (
    required(evidence.oldDeployment.snapshotBlock, "oldDeployment.snapshotBlock") !==
    snapshot.snapshotBlock
  )
    fail("old deployment snapshot block does not match snapshot");

  required(evidence.newDeployment.network, "newDeployment.network");
  required(evidence.newDeployment.master, "newDeployment.master");
  if (evidence.newDeployment.network !== snapshot.network)
    fail("new deployment network does not match migration network");
  if (evidence.newDeployment.master === snapshot.oldMaster)
    fail("new deployment must use a new master address");
  assertFinalHash(evidence.newDeployment.codeHash, "newDeployment.codeHash");
  assertFinalHash(evidence.newDeployment.stateInitHash, "newDeployment.stateInitHash");
  assertFinalHash(evidence.newDeployment.abiHash, "newDeployment.abiHash");
  required(evidence.newDeployment.releaseCommit, "newDeployment.releaseCommit");

  const assetClasses = new Set([
    ...Object.keys(snapshot.totals),
    ...Object.keys(evidence.reconciledTotals),
  ]);
  for (const assetClass of assetClasses) {
    const expected = snapshot.totals[assetClass] ?? { eligible: "0", excluded: "0", records: 0 };
    const actual = evidence.reconciledTotals[assetClass];
    if (!actual) fail(`missing reconciliation for asset class ${assetClass}`);
    if (nonNegativeInteger(actual.eligible, `${assetClass}.eligible`) !== BigInt(expected.eligible))
      fail(`eligible total mismatch for ${assetClass}`);
    if (nonNegativeInteger(actual.excluded, `${assetClass}.excluded`) !== BigInt(expected.excluded))
      fail(`excluded total mismatch for ${assetClass}`);
    if (nonNegativeInteger(actual.residual, `${assetClass}.residual`) !== 0n)
      fail(`non-zero reconciliation residual for ${assetClass}`);
  }

  for (const [name, approved] of Object.entries(evidence.approvals)) {
    if (approved !== true) fail(`required approval is missing: ${name}`);
  }
  return { status: "GO", snapshotHash, merkleRoot };
}

function main(): void {
  const [, , evidencePath] = process.argv;
  if (!evidencePath) fail("usage: tsx scripts/migration_release_check.ts <evidence.json>");
  const evidence = JSON.parse(readFileSync(evidencePath, "utf8")) as ReleaseEvidence;
  console.log(JSON.stringify(validate(evidence), null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) main();

export { validate };
