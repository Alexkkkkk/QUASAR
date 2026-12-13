import assert from "node:assert/strict";
import test from "node:test";
import { REQUIRED_SCENARIOS, validate } from "../scripts/testnet_rehearsal_check.js";

const addr = (digit: string) => `0:${digit.repeat(64)}`;
const hash = (digit: string) => digit.repeat(64);
const scenarioEvidence = () =>
  REQUIRED_SCENARIOS.map(([id, contract, category], index) => ({
    id,
    contract,
    category,
    status: "PASS",
    txHash: hash((index % 10).toString()),
    evidence: `trace-${id}.json`,
    observedAt: "2026-12-06T00:00:00.000Z",
  }));

function valid() {
  return {
    schemaVersion: 1,
    network: "testnet",
    releaseCommit: "a".repeat(40),
    contracts: {
      master: {
        name: "QuasarMasterCore",
        address: addr("1"),
        codeHash: hash("1"),
        stateInitHash: hash("2"),
      },
      wallet: { address: addr("2"), codeHash: hash("3"), stateInitHash: hash("4") },
      defi: { address: addr("3"), codeHash: hash("5"), stateInitHash: hash("6") },
      timelock: { address: addr("4"), codeHash: hash("7"), stateInitHash: hash("8") },
    },
    roles: {
      owner: addr("5"),
      admin: addr("6"),
      guardian: addr("7"),
      treasury: addr("8"),
      oracle: addr("9"),
    },
    scenarios: scenarioEvidence(),
    approvals: { securityReview: true, keysVerified: true, independentRehearsal: true },
  };
}

test("full rehearsal evidence reaches GO only with all scenarios and role checks", () => {
  assert.deepEqual(validate(valid()), { status: "GO", scenarios: 16, roles: 5 });
});

test("legacy QuasarMaster cannot be used for the deployed testnet target", () => {
  const evidence = valid();
  evidence.contracts.master.name = "QuasarMaster";
  assert.throws(
    () => validate(evidence),
    /contracts\.master\.name must be exactly QuasarMasterCore/,
  );
});

test("pending, blocked or missing transaction evidence fails closed", () => {
  const evidence = valid();
  evidence.scenarios[0].status = "PENDING";
  assert.throws(() => validate(evidence), /master-mint is not PASS/);
  const complete = valid();
  delete (complete.scenarios[1] as { txHash?: string }).txHash;
  assert.throws(() => validate(complete), /master-transfer requires a transaction hash/);
});

test("unknown scenario IDs are rejected instead of being ignored", () => {
  const evidence = valid();
  evidence.scenarios.push({
    id: "unexpected-regression",
    status: "FAIL",
  } as unknown as (typeof evidence.scenarios)[number]);
  assert.throws(() => validate(evidence), /unexpected scenario unexpected-regression/);
});

test("observedAt must be a strict ISO-8601 timestamp", () => {
  const evidence = valid();
  evidence.scenarios[0].observedAt = "0";
  assert.throws(() => validate(evidence), /master-mint requires an ISO observedAt timestamp/);

  const invalidCalendarDate = valid();
  invalidCalendarDate.scenarios[0].observedAt = "2026-02-30T00:00:00.000Z";
  assert.throws(
    () => validate(invalidCalendarDate),
    /master-mint requires an ISO observedAt timestamp/,
  );

  const validIso = valid();
  assert.deepEqual(validate(validIso), { status: "GO", scenarios: 16, roles: 5 });
});

test("role addresses must be valid and distinct", () => {
  const evidence = valid();
  evidence.roles.guardian = evidence.roles.admin;
  assert.throws(() => validate(evidence), /role addresses must be distinct/);
});

test("a rehearsal evidence document cannot contain key material", () => {
  const evidence = valid() as Record<string, unknown>;
  evidence.mnemonic = "must never be here";
  assert.throws(() => validate(evidence), /mnemonic is forbidden/);
});

test("all required categories are represented", () => {
  const evidence = valid();
  const categories = new Set(evidence.scenarios.map((scenario) => scenario.category));
  assert.deepEqual(categories, new Set(["happy", "failure", "bounce"]));
});
