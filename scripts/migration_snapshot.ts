#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Address } from "@ton/core";

const DOMAIN = "QUASAR-MIGRATION-V3";
const SCHEMA_VERSION = 3;
const ASSET_CLASSES = [
  "qsr",
  "custody-ton",
  "lp",
  "farm-lp",
  "stake",
  "vesting",
  "referral",
  "pending-payout",
] as const;
const SNAPSHOT_INPUT_KEYS = [
  "network",
  "oldMaster",
  "snapshotBlock",
  "snapshotTimestamp",
  "records",
  "declaredTotals",
] as const;
const SNAPSHOT_OUTPUT_KEYS = [
  ...SNAPSHOT_INPUT_KEYS,
  "schemaVersion",
  "domain",
  "snapshotHash",
  "merkleRoot",
  "totals",
  "leaves",
] as const;
const RECORD_KEYS = [
  "id",
  "assetClass",
  "beneficiary",
  "amount",
  "status",
  "source",
  "metadata",
  "exclusionReason",
] as const;

type AssetClass = (typeof ASSET_CLASSES)[number];
type RecordStatus = "eligible" | "excluded";

type SnapshotRecord = {
  id: string;
  assetClass: AssetClass;
  beneficiary: string;
  amount: string;
  status: RecordStatus;
  source: string;
  metadata?: Record<string, string>;
  exclusionReason?: string;
};

type InputDocument = {
  network: "mainnet" | "testnet";
  oldMaster: string;
  snapshotBlock: string;
  snapshotTimestamp: string;
  records: SnapshotRecord[];
  declaredTotals: Record<string, string>;
};

type SnapshotLeaf = { id: string; hash: string; proof: string[] };
type AssetTotals = { eligible: string; excluded: string; records: number };

type SnapshotDocument = InputDocument & {
  schemaVersion: number;
  domain: string;
  snapshotHash: string;
  merkleRoot: string;
  totals: Record<string, AssetTotals>;
  leaves: SnapshotLeaf[];
};

type MerkleNode = { hash: string; recordIds: string[] };

function fail(message: string): never {
  throw new Error(`migration snapshot: ${message}`);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(`${field} must be an object`);
  return value as Record<string, unknown>;
}

function assertOnlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  const allowedKeys = new Set<string>(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) fail(`${field} contains unsupported field ${key}`);
  }
}

function assertString(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    fail(`${field} must be a non-empty trimmed string`);
  }
  if (/^<[^>]+>$|^(?:TODO|TBD|REPLACE_ME|UNKNOWN)$/i.test(value)) {
    fail(`${field} must not be a placeholder`);
  }
}

function address(value: unknown, field: string): string {
  assertString(value, field);
  try {
    return Address.parse(value).toRawString();
  } catch {
    fail(`${field} must be a valid TON address`);
  }
}

function amount(value: unknown, field: string): bigint {
  assertString(value, field);
  if (!/^(0|[1-9][0-9]*)$/.test(value)) fail(`${field} must be an unsigned base-unit integer`);
  return BigInt(value);
}

function canonical(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      fail("floating point or unsafe numbers are forbidden in canonical data");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      compareText(a, b),
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  fail("unsupported value in canonical data");
}

function sha256(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function nodeHash(left: string, right: string): string {
  const [first, second] = compareText(left, right) <= 0 ? [left, right] : [right, left];
  return sha256(`${DOMAIN}:node:${first}:${second}`);
}

function normalizeRecord(value: unknown, index: number): SnapshotRecord {
  const record = object(value, `records[${index}]`);
  assertOnlyKeys(record, RECORD_KEYS, `records[${index}]`);
  assertString(record.id, `records[${index}].id`);
  if (!ASSET_CLASSES.includes(record.assetClass as AssetClass)) {
    fail(`records[${index}].assetClass is unsupported`);
  }
  if (record.status !== "eligible" && record.status !== "excluded") {
    fail(`records[${index}].status is invalid`);
  }
  const status = record.status as RecordStatus;
  assertString(record.source, `records[${index}].source`);
  const normalized: SnapshotRecord = {
    id: record.id,
    assetClass: record.assetClass as AssetClass,
    beneficiary: address(record.beneficiary, `records[${index}].beneficiary`),
    amount: amount(record.amount, `records[${index}].amount`).toString(),
    status,
    source: record.source,
    metadata: Object.create(null) as Record<string, string>,
  };

  if (record.metadata !== undefined) {
    const metadata = object(record.metadata, `records[${index}].metadata`);
    const sortedMetadata = Object.create(null) as Record<string, string>;
    for (const [key, item] of Object.entries(metadata).sort(([a], [b]) => compareText(a, b))) {
      assertString(key, `records[${index}].metadata key`);
      assertString(item, `records[${index}].metadata.${key}`);
      sortedMetadata[key] = item;
    }
    normalized.metadata = sortedMetadata;
  }

  if (status === "excluded") {
    assertString(record.exclusionReason, `records[${index}].exclusionReason`);
    normalized.exclusionReason = record.exclusionReason;
  } else if (record.exclusionReason !== undefined) {
    fail(`records[${index}].exclusionReason is only valid for excluded records`);
  }
  return normalized;
}

function normalizeInput(value: unknown): InputDocument {
  const input = object(value, "input");
  assertOnlyKeys(input, SNAPSHOT_INPUT_KEYS, "input");
  if (input.network !== "mainnet" && input.network !== "testnet") {
    fail('network must be exactly "mainnet" or "testnet"');
  }
  assertString(input.snapshotBlock, "snapshotBlock");
  assertString(input.snapshotTimestamp, "snapshotTimestamp");
  try {
    if (new Date(input.snapshotTimestamp).toISOString() !== input.snapshotTimestamp) {
      fail("snapshotTimestamp must be a canonical ISO UTC timestamp with milliseconds");
    }
  } catch {
    fail("snapshotTimestamp must be a valid canonical ISO UTC timestamp");
  }

  if (!Array.isArray(input.records) || input.records.length === 0) {
    fail("records must be a non-empty array");
  }
  const records = input.records.map(normalizeRecord).sort((a, b) => compareText(a.id, b.id));
  const ids = new Set<string>();
  for (const record of records) {
    if (ids.has(record.id)) fail(`duplicate record id: ${record.id}`);
    ids.add(record.id);
  }

  const rawDeclaredTotals = object(input.declaredTotals, "declaredTotals");
  const declaredTotals: Record<string, string> = {};
  for (const [assetClass, declared] of Object.entries(rawDeclaredTotals).sort(([a], [b]) =>
    compareText(a, b),
  )) {
    if (!ASSET_CLASSES.includes(assetClass as AssetClass)) {
      fail(`declaredTotals.${assetClass} is unsupported`);
    }
    declaredTotals[assetClass] = amount(declared, `declaredTotals.${assetClass}`).toString();
  }

  const representedAssets = new Set(records.map(({ assetClass }) => assetClass));
  for (const assetClass of representedAssets) {
    if (!(assetClass in declaredTotals)) {
      fail(`declaredTotals is missing an independent total for ${assetClass}`);
    }
  }

  return {
    network: input.network,
    oldMaster: address(input.oldMaster, "oldMaster"),
    snapshotBlock: input.snapshotBlock,
    snapshotTimestamp: input.snapshotTimestamp,
    records,
    declaredTotals,
  };
}

function totals(records: SnapshotRecord[]): Record<string, AssetTotals> {
  const result: Record<string, { eligible: bigint; excluded: bigint; records: number }> = {};
  for (const record of records) {
    const current = result[record.assetClass] ?? { eligible: 0n, excluded: 0n, records: 0 };
    current[record.status] += amount(record.amount, `${record.id}.amount`);
    current.records += 1;
    result[record.assetClass] = current;
  }
  return Object.fromEntries(
    Object.entries(result)
      .sort(([a], [b]) => compareText(a, b))
      .map(([key, value]) => [
        key,
        {
          eligible: value.eligible.toString(),
          excluded: value.excluded.toString(),
          records: value.records,
        },
      ]),
  );
}

function leaf(
  record: SnapshotRecord,
  identity: Pick<InputDocument, "network" | "oldMaster" | "snapshotBlock" | "snapshotTimestamp">,
): string {
  const normalized = {
    domain: DOMAIN,
    schemaVersion: SCHEMA_VERSION,
    network: identity.network,
    oldMaster: identity.oldMaster,
    snapshotBlock: identity.snapshotBlock,
    snapshotTimestamp: identity.snapshotTimestamp,
    id: record.id,
    assetClass: record.assetClass,
    beneficiary: record.beneficiary,
    amount: record.amount,
    status: record.status,
    source: record.source,
    metadata: record.metadata ?? {},
    exclusionReason: record.exclusionReason ?? null,
  };
  return sha256(canonical(normalized));
}

function buildMerkleTree(leaves: Array<{ id: string; hash: string }>): {
  root: string;
  proofs: Map<string, string[]>;
} {
  if (leaves.length === 0) fail("cannot build a Merkle root from zero leaves");
  const proofs = new Map(leaves.map(({ id }) => [id, [] as string[]]));
  let level: MerkleNode[] = leaves
    .map(({ id, hash }) => ({ hash, recordIds: [id] }))
    .sort((a, b) => compareText(a.hash, b.hash));

  while (level.length > 1) {
    const next: MerkleNode[] = [];
    for (let index = 0; index < level.length; index += 2) {
      const left = level[index];
      const right = level[index + 1] ?? left;
      for (const id of left.recordIds) proofs.get(id)!.push(right.hash);
      if (right !== left) {
        for (const id of right.recordIds) proofs.get(id)!.push(left.hash);
      }
      next.push({
        hash: nodeHash(left.hash, right.hash),
        recordIds: right === left ? [...left.recordIds] : [...left.recordIds, ...right.recordIds],
      });
    }
    level = next.sort((a, b) => compareText(a.hash, b.hash));
  }
  return { root: level[0].hash, proofs };
}

function merkleRoot(leaves: string[]): string {
  const input = leaves.map((hash, index) => ({ id: String(index), hash }));
  return buildMerkleTree(input).root;
}

function build(value: InputDocument | unknown): SnapshotDocument {
  const input = normalizeInput(value);
  const recordTotals = totals(input.records);
  for (const [assetClass, declared] of Object.entries(input.declaredTotals)) {
    const expected = amount(declared, `declaredTotals.${assetClass}`);
    const actual = BigInt(recordTotals[assetClass]?.eligible ?? "0");
    if (actual !== expected) {
      fail(`eligible total mismatch for ${assetClass}: expected ${expected}, got ${actual}`);
    }
  }

  const hashedLeaves = input.records
    .map((record) => ({ id: record.id, hash: leaf(record, input) }))
    .sort((a, b) => compareText(a.id, b.id));
  const tree = buildMerkleTree(hashedLeaves);
  const leaves = hashedLeaves.map(({ id, hash }) => ({
    id,
    hash,
    proof: tree.proofs.get(id)!,
  }));
  const payload = {
    domain: DOMAIN,
    schemaVersion: SCHEMA_VERSION,
    network: input.network,
    oldMaster: input.oldMaster,
    snapshotBlock: input.snapshotBlock,
    snapshotTimestamp: input.snapshotTimestamp,
    records: input.records,
    declaredTotals: input.declaredTotals,
  };
  return {
    ...input,
    schemaVersion: SCHEMA_VERSION,
    domain: DOMAIN,
    snapshotHash: sha256(canonical(payload)),
    merkleRoot: tree.root,
    totals: recordTotals,
    leaves,
  };
}

function verifyMerkleProof(leafHash: string, proof: string[], root: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(leafHash) || !/^[0-9a-f]{64}$/.test(root)) return false;
  if (!Array.isArray(proof) || proof.some((hash) => !/^[0-9a-f]{64}$/.test(hash))) return false;
  let current = leafHash;
  for (const sibling of proof) current = nodeHash(current, sibling);
  return current === root;
}

function verifySnapshot(value: unknown): SnapshotDocument {
  const snapshot = object(value, "snapshot");
  assertOnlyKeys(snapshot, SNAPSHOT_OUTPUT_KEYS, "snapshot");
  if (snapshot.schemaVersion !== SCHEMA_VERSION) fail("unsupported snapshot schema version");
  if (snapshot.domain !== DOMAIN) fail("unexpected snapshot domain");

  const rebuilt = build({
    network: snapshot.network,
    oldMaster: snapshot.oldMaster,
    snapshotBlock: snapshot.snapshotBlock,
    snapshotTimestamp: snapshot.snapshotTimestamp,
    records: snapshot.records,
    declaredTotals: snapshot.declaredTotals,
  });
  for (const key of SNAPSHOT_OUTPUT_KEYS) {
    if (canonical(snapshot[key]) !== canonical(rebuilt[key])) {
      fail(`${key} does not match recomputed snapshot data`);
    }
  }
  for (const item of rebuilt.leaves) {
    if (!verifyMerkleProof(item.hash, item.proof, rebuilt.merkleRoot)) {
      fail(`invalid Merkle inclusion proof for record ${item.id}`);
    }
  }
  return rebuilt;
}

function main(): void {
  const [, , inputPath, outputPath] = process.argv;
  if (!inputPath || !outputPath) {
    fail("usage: tsx scripts/migration_snapshot.ts <input.json> <output.json>");
  }
  const input = JSON.parse(readFileSync(inputPath, "utf8")) as InputDocument;
  const output = build(input);
  writeFileSync(outputPath, `${JSON.stringify(JSON.parse(canonical(output)), null, 2)}\n`, "utf8");
  console.log(
    JSON.stringify(
      { snapshotHash: output.snapshotHash, merkleRoot: output.merkleRoot, totals: output.totals },
      null,
      2,
    ),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main();

export { build, canonical, merkleRoot, sha256, verifyMerkleProof, verifySnapshot };
export type { AssetTotals, InputDocument, SnapshotDocument, SnapshotRecord };
