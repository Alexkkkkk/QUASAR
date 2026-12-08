// Regression guard for rehearsal row B10 (reconciliation) and for the
// TIMELOCK-BELOW-72H-RECOMMENDATION finding.
//
// The contract, the deployment script and the operator documentation must all
// agree on one floor. A documentation value below the enforced floor is what
// made B10 unverifiable: an operator following the release note could deploy a
// 24 h timelock and the rehearsal would look green while the policy was not met.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const POLICY_FLOOR = 259200;

test("timelock contract enforces the 72-hour floor", () => {
  const source = read("tolk/contracts/QuasarAdminTimelock.tolk");
  assert.match(source, /storage\.minDelay >= 259200/);
  assert.match(source, /throw 45353/);
});

test("timelock deployment path rejects a sub-policy delay", () => {
  const script = read("scripts/deploy_modules_testnet.ts");
  assert.match(script, /if \(config\.minDelay! < 259200\)/);
  const tolkScript = read("tolk/scripts/deploy-admin-timelock-testnet.tolk");
  assert.match(tolkScript, /const MINIMUM_ADMIN_DELAY: uint32 = 259200/);
  assert.match(tolkScript, /delay >= \(MINIMUM_ADMIN_DELAY as int\)/);
});

test("no operator-facing document advertises a delay below the floor", () => {
  const documents = [
    "docs/RELEASE_NOTE_TEMPLATE.md",
    "docs/SIGNER_MULTISIG_POLICY.md",
    "docs/MULTISIG_HANDOFF_RUNBOOK.md",
    "docs/MAINNET_READINESS_CHECKLIST.md",
    "docs/TESTNET_REHEARSAL_PLAN.md",
    "docs/testnet-deployment.md",
  ];
  for (const document of documents) {
    const text = read(document);
    // `>= N` / `тик >= N` / `MIN_DELAY=N` style statements carrying a floor.
    for (const match of text.matchAll(/(?:>=|at least|не менее)\s*(\d{4,9})/gi)) {
      const value = Number(match[1]);
      if (value >= 86400 && value <= 604800) {
        assert.ok(
          value >= POLICY_FLOOR,
          `${document} states ${value} s, below the enforced floor ${POLICY_FLOOR} s`,
        );
      }
    }
  }
});
