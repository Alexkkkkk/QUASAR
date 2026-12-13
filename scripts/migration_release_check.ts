#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Address } from "@ton/core";
import { verifySnapshot } from "./migration_snapshot.js";
import type { SnapshotDocument } from "./migration_snapshot.js";

type ReleaseEvidence = {
  snapshot: SnapshotDocument;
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

const REQUIRED_APPROVALS = [
  "governance",
  "independentSnapshot",
  "securityReview",
  "testnetRehearsal",
  "multisigGo",
] as const;
const PLACEHOLDER = /<[^>]+>|^(?:TODO|TBD|REPLACE_ME|UNKNOWN)$/i;

function fail(message: string): never {
  throw new Error(`migration release check: ${message}`);
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(`${field} must be an object`);
  return value as Record<string, unknown>;
}

function required(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    PLACEHOLDER.test(value)
  ) {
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

function canonicalAddress(value: unknown, field: string): string {
  const text = required(value, field);
  try {
    const normalized = Address.parse(text).toRawString();
    if (normalized !== text) fail(`${field} must use canonical raw TON address form`);
    return normalized;
  } catch {
    fail(`${field} must be a valid canonical TON address`);
  }
}

function validate(evidence: ReleaseEvidence): {
  status: "GO";
  snapshotHash: string;
  merkleRoot: string;
} {
  const verifiedSnapshot = verifySnapshot(evidence.snapshot);
  const snapshotHash = assertFinalHash(verifiedSnapshot.snapshotHash, "snapshot.snapshotHash");
  const merkleRoot = assertFinalHash(verifiedSnapshot.merkleRoot, "snapshot.merkleRoot");
  if (required(evidence.approvedRoot, "approvedRoot").toLowerCase() !== merkleRoot) {
    fail("approvedRoot does not match verified snapshot.merkleRoot");
  }

  if (
    required(evidence.oldDeployment.network, "oldDeployment.network") !== verifiedSnapshot.network
  ) {
    fail("old deployment network does not match snapshot");
  }
  if (
    canonicalAddress(evidence.oldDeployment.master, "oldDeployment.master") !==
    verifiedSnapshot.oldMaster
  ) {
    fail("old deployment master does not match snapshot");
  }
  if (
    required(evidence.oldDeployment.snapshotBlock, "oldDeployment.snapshotBlock") !==
    verifiedSnapshot.snapshotBlock
  ) {
    fail("old deployment snapshot block does not match snapshot");
  }

  required(evidence.newDeployment.network, "newDeployment.network");
  const newMaster = canonicalAddress(evidence.newDeployment.master, "newDeployment.master");
  if (evidence.newDeployment.network !== verifiedSnapshot.network) {
    fail("new deployment network does not match migration network");
  }
  if (newMaster === verifiedSnapshot.oldMaster)
    fail("new deployment must use a new master address");
  assertFinalHash(evidence.newDeployment.codeHash, "newDeployment.codeHash");
  assertFinalHash(evidence.newDeployment.stateInitHash, "newDeployment.stateInitHash");
  assertFinalHash(evidence.newDeployment.abiHash, "newDeployment.abiHash");
  const releaseCommit = required(
    evidence.newDeployment.releaseCommit,
    "newDeployment.releaseCommit",
  );
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(releaseCommit)) {
    fail("newDeployment.releaseCommit must be a full Git commit hash");
  }

  const assetClasses = new Set([
    ...Object.keys(verifiedSnapshot.totals),
    ...Object.keys(evidence.reconciledTotals),
  ]);
  for (const assetClass of assetClasses) {
    const expected = verifiedSnapshot.totals[assetClass] ?? {
      eligible: "0",
      excluded: "0",
      records: 0,
    };
    const actual = evidence.reconciledTotals[assetClass];
    if (!actual) fail(`missing reconciliation for asset class ${assetClass}`);
    if (
      nonNegativeInteger(actual.eligible, `${assetClass}.eligible`) !== BigInt(expected.eligible)
    ) {
      fail(`eligible total mismatch for ${assetClass}`);
    }
    if (
      nonNegativeInteger(actual.excluded, `${assetClass}.excluded`) !== BigInt(expected.excluded)
    ) {
      fail(`excluded total mismatch for ${assetClass}`);
    }
    if (nonNegativeInteger(actual.residual, `${assetClass}.residual`) !== 0n) {
      fail(`non-zero reconciliation residual for ${assetClass}`);
    }
  }

  const approvals = object(evidence.approvals, "approvals");
  for (const name of REQUIRED_APPROVALS) {
    if (!(name in approvals)) fail(`required approval is missing: ${name}`);
    if (approvals[name] !== true) fail(`required approval is missing: ${name}`);
  }
  for (const name of Object.keys(approvals)) {
    if (!(REQUIRED_APPROVALS as readonly string[]).includes(name)) {
      fail(`unsupported approval field: ${name}`);
    }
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
