import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

const validator = read("scripts/testnet_rehearsal_check.ts");
const template = read("docs/RELEASE_EVIDENCE_TEMPLATE.md");
const matrix = read("docs/REHEARSAL_SCENARIO_MATRIX.md");
const runbook = read("docs/TESTNET_REHEARSAL_RUNBOOK.md");

test("release evidence docs list every validator scenario with the required contract and category", () => {
  const declaration = validator.match(
    /export const REQUIRED_SCENARIOS = \[([\s\S]*?)\n\] as const;/,
  );
  assert.ok(declaration, "validator must export REQUIRED_SCENARIOS");

  const scenarios = [...declaration[1].matchAll(/\["([^"]+)", "([^"]+)", "([^"]+)"\]/g)];
  assert.equal(scenarios.length, 16, "validator scenario count changed; update the canonical docs");

  for (const [, id, contract, category] of scenarios) {
    assert.ok(
      template.includes(`| \`${id}\` | \`${contract}\` | \`${category}\` |`),
      `evidence template is missing or mislabels ${id}`,
    );
    assert.ok(matrix.includes(`\`${id}\``), `scenario matrix is missing ${id}`);
    assert.ok(runbook.includes(`\`${id}\``), `runbook is missing ${id}`);
  }
});

test("B10 reconciliation is documented separately from the validator scenario IDs", () => {
  assert.match(template, /### Reconciliation \(B10\)/);
  assert.match(matrix, /B10 — separate reconciliation|B10 — отдельный reconciliation/i);
  assert.match(runbook, /B10 is not a validator scenario ID/);
});
