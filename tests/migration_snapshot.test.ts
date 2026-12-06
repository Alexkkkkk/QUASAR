import test from "node:test";
import assert from "node:assert/strict";
import { Address } from "@ton/core";
import {
  build,
  canonical,
  merkleRoot,
  verifyMerkleProof,
  verifySnapshot,
} from "../scripts/migration_snapshot.js";
import type { InputDocument } from "../scripts/migration_snapshot.js";

const addr = (digit: string) => `0:${digit.repeat(64)}`;

const input: InputDocument = {
  network: "testnet",
  oldMaster: addr("0"),
  snapshotBlock: "123456",
  snapshotTimestamp: "2026-10-25T00:00:00.000Z",
  records: [
    {
      id: "holder:alice",
      assetClass: "qsr",
      beneficiary: addr("1"),
      amount: "100",
      status: "eligible",
      source: "tx:1",
      metadata: { wallet: addr("3") },
    },
    {
      id: "holder:bob",
      assetClass: "qsr",
      beneficiary: addr("2"),
      amount: "25",
      status: "excluded",
      source: "tx:2",
      exclusionReason: "disputed record",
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
};

test("migration snapshot V3 is deterministic across object keys and record ordering", () => {
  const first = build(input);
  const reordered = build({
    ...input,
    records: [...input.records]
      .reverse()
      .map((record) =>
        record.metadata
          ? { ...record, metadata: { wallet: record.metadata.wallet! } }
          : { ...record },
      ),
    declaredTotals: { stake: "7", qsr: "100" },
  });
  assert.equal(first.domain, "QUASAR-MIGRATION-V3");
  assert.equal(first.snapshotHash, reordered.snapshotHash);
  assert.equal(first.merkleRoot, reordered.merkleRoot);
  assert.deepEqual(first.leaves, reordered.leaves);
  assert.deepEqual(first.totals, {
    qsr: { eligible: "100", excluded: "25", records: 2 },
    stake: { eligible: "7", excluded: "0", records: 1 },
  });
});

test("master and beneficiary addresses normalize identically from raw and friendly forms", () => {
  const rawMaster = addr("0");
  const rawBeneficiary = addr("1");
  const friendlyMaster = Address.parse(rawMaster).toString({ testOnly: true });
  const friendlyBeneficiary = Address.parse(rawBeneficiary).toString({ testOnly: true });
  const raw = build(input);
  const friendly = build({
    ...input,
    oldMaster: friendlyMaster,
    records: input.records.map((record) =>
      record.beneficiary === rawBeneficiary
        ? { ...record, beneficiary: friendlyBeneficiary }
        : record,
    ),
  });
  assert.equal(friendly.oldMaster, rawMaster);
  assert.equal(
    friendly.records.find((record) => record.beneficiary === rawBeneficiary)?.beneficiary,
    rawBeneficiary,
  );
  assert.equal(friendly.snapshotHash, raw.snapshotHash);
});

test("Merkle proofs are bound to the network, master, block, and timestamp", () => {
  const snapshot = build(input);
  const changes: Array<Partial<InputDocument>> = [
    { network: "mainnet" },
    { oldMaster: addr("9") },
    { snapshotBlock: "123457" },
    { snapshotTimestamp: "2026-10-25T00:00:01.000Z" },
  ];

  for (const change of changes) {
    const otherSnapshot = build({ ...input, ...change });
    assert.notEqual(otherSnapshot.merkleRoot, snapshot.merkleRoot);
    assert.equal(
      verifyMerkleProof(
        snapshot.leaves[0].hash,
        snapshot.leaves[0].proof,
        otherSnapshot.merkleRoot,
      ),
      false,
    );
  }
});

test("canonical form uses locale-independent key ordering and rejects unsafe numbers", () => {
  assert.equal(canonical({ a: 2, Z: 1, ä: 3 }), '{"Z":1,"a":2,"ä":3}');
  assert.throws(() => canonical({ amount: 1.5 }), /floating point or unsafe numbers/);
});

test("declared totals must cover each asset class and match eligible source records", () => {
  assert.throws(
    () => build({ ...input, declaredTotals: { qsr: "101", stake: "7" } }),
    /eligible total mismatch for qsr/,
  );
  assert.throws(
    () => build({ ...input, declaredTotals: { qsr: "100" } }),
    /missing an independent total for stake/,
  );
});

test("invalid addresses, timestamps, unknown fields, duplicate IDs, and invalid exclusions fail closed", () => {
  assert.throws(() => build({ ...input, oldMaster: "0:not-a-ton-address" }), /valid TON address/);
  assert.throws(
    () => build({ ...input, snapshotTimestamp: "2026-10-25" }),
    /canonical ISO UTC timestamp/,
  );
  assert.throws(() => build({ ...input, extra: "unexpected" }), /unsupported field extra/);
  assert.throws(
    () =>
      build({ ...input, records: [{ ...input.records[0], id: "holder:bob" }, ...input.records] }),
    /duplicate record id/,
  );
  assert.throws(
    () =>
      build({
        ...input,
        records: [{ ...input.records[0], status: "excluded", exclusionReason: undefined }],
        declaredTotals: { qsr: "0" },
      }),
    /exclusionReason/,
  );
});

test("Merkle inclusion proofs verify every record and fail after proof mutation", () => {
  const snapshot = build(input);
  for (const item of snapshot.leaves) {
    assert.equal(verifyMerkleProof(item.hash, item.proof, snapshot.merkleRoot), true);
  }
  const changedProof = [...snapshot.leaves[0].proof];
  changedProof[0] = "f".repeat(64);
  assert.equal(
    verifyMerkleProof(snapshot.leaves[0].hash, changedProof, snapshot.merkleRoot),
    false,
  );
  assert.equal(
    verifyMerkleProof(snapshot.leaves[0].hash, ["not-a-hash"], snapshot.merkleRoot),
    false,
  );
});

test("snapshot verifier recomputes roots, hash, leaves, and record totals", () => {
  const snapshot = build(input);
  assert.deepEqual(verifySnapshot(snapshot), snapshot);
  assert.throws(
    () =>
      verifySnapshot({
        ...snapshot,
        records: snapshot.records.map((record, index) =>
          index ? record : { ...record, amount: "101" },
        ),
      }),
    /eligible total mismatch/,
  );
  assert.throws(
    () => verifySnapshot({ ...snapshot, snapshotHash: "f".repeat(64) }),
    /snapshotHash does not match recomputed snapshot data/,
  );
  assert.throws(
    () => verifySnapshot({ ...snapshot, merkleRoot: "f".repeat(64) }),
    /merkleRoot does not match recomputed snapshot data/,
  );
  assert.throws(
    () =>
      verifySnapshot({
        ...snapshot,
        totals: { qsr: { eligible: "100", excluded: "25", records: 999 } },
      }),
    /totals does not match recomputed snapshot data/,
  );
  assert.throws(
    () => verifySnapshot({ ...snapshot, leaves: snapshot.leaves.slice(1) }),
    /leaves does not match recomputed snapshot data/,
  );
});

test("Merkle root duplicates an odd leaf deterministically", () => {
  const two = merkleRoot(["a", "b"]);
  const three = merkleRoot(["a", "b", "c"]);
  assert.notEqual(two, three);
  assert.equal(merkleRoot(["c", "a", "b"]), three);
});
