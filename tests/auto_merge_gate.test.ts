import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("auto-merge requires explicit opt-in and rejects protected paths", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/auto-merge.yml", import.meta.url),
    "utf8",
  );

  assert.ok(workflow.includes('index("automerge")'));
  assert.ok(workflow.includes('index("do-not-merge")'));
  assert.ok(workflow.includes("protected path changed"));
  assert.ok(workflow.includes("unable to resolve changed files; fail closed"));
  assert.ok(workflow.includes("pulls/${number}/files"));
  assert.ok(workflow.includes("--auto --squash"));

  for (const path of [
    ".github/workflows/",
    ".github/actions/",
    "worker/",
    "tolk/contracts/",
    "docs/abi/",
    "docs/build-hashes.json",
    "website/deployment.json",
    "scripts/deploy",
  ]) {
    assert.ok(workflow.includes(path), `missing protected path rule: ${path}`);
  }
});

test("auto-merge requires the complete CI and security check set", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/auto-merge.yml", import.meta.url),
    "utf8",
  );
  const required = [
    "validate / verify",
    "CodeQL",
    "Tests (contracts)",
    "Tests (dapp)",
    "Tests (python)",
    "review",
    "f61-decision",
    "Lint (typescript)",
    "Lint (python)",
    "verification-image",
    "dApp client-secret scan",
    "Worker Durable Object (local SQLite)",
    "Prepare canonical Tolk artifacts",
    "Tolk reproducible fuzz",
    "Tolk line and branch coverage",
    "Tolk critical mutation testing",
    "Tolk security depth",
    "Analyze (javascript-typescript)",
    "Analyze (python)",
  ];

  for (const check of required) {
    assert.ok(workflow.includes(`"${check}"`), `missing required check: ${check}`);
  }
});
