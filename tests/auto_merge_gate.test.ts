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

test("auto-merge requires exactly the contexts the main ruleset mandates", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/auto-merge.yml", import.meta.url),
    "utf8",
  );
  const ruleset = JSON.parse(
    await readFile(new URL("../docs/ai/ruleset-l3.json", import.meta.url), "utf8"),
  ) as {
    rules?: Array<{
      type: string;
      parameters?: { required_status_checks?: Array<{ context: string }> };
    }>;
  };
  const rulesetContexts = (
    ruleset.rules?.find((rule) => rule.type === "required_status_checks")?.parameters
      ?.required_status_checks ?? []
  ).map((entry) => entry.context);
  assert.ok(rulesetContexts.length > 0, "ruleset-l3.json must declare required checks");

  // The jq gate is the single place the required list lives; anything else in
  // the workflow (protected paths, labels, author rules) belongs to other tests.
  const jqBlock = /as \$rollup \|\s*\[([\s\S]*?)\]\s*as \$required \|/.exec(workflow)?.[1];
  assert.ok(jqBlock, "auto-merge.yml must declare the $required status list");
  const workflowContexts = [...jqBlock.matchAll(/"([^"]+)"/g)].map((match) => match[1]);

  assert.deepEqual(
    [...workflowContexts].sort(),
    [...rulesetContexts].sort(),
    "auto-merge.yml required contexts must match the active main ruleset exactly",
  );
});


test("auto-merge reacts to PR changes and keeps safe fallback triggers", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/auto-merge.yml", import.meta.url),
    "utf8",
  );

  const pullRequestEvents = /pull_request:\s+types:\s+([\s\S]*?)\n\s+workflow_dispatch:/.exec(workflow)?.[1];
  assert.ok(pullRequestEvents, "auto-merge must declare pull_request event types");

  for (const event of [
    "opened",
    "synchronize",
    "reopened",
    "ready_for_review",
    "labeled",
    "unlabeled",
  ]) {
    assert.match(pullRequestEvents, new RegExp(`- ${event}\\b`), `missing pull_request event: ${event}`);
  }

  const workflowRun = /workflow_run:\\s+workflows:\\s+([\\s\\S]*?)\\n\\s+types:/.exec(workflow)?.[1];
  assert.ok(workflowRun, "auto-merge must re-evaluate after CI workflows complete");
  assert.match(workflowRun, /"QUASAR CI"/, "missing QUASAR CI completion trigger");
  assert.match(workflowRun, /"QUASAR Tests"/, "missing QUASAR Tests completion trigger");
  assert.match(workflowRun, /"QUASAR AI review"/, "missing AI review completion trigger");
  assert.match(workflow, /AI review is an advisory signal/, "AI must remain advisory, not a merge authority");
  assert.match(workflow, /check_run:\\s+types:\\s+- completed/, "external check providers must trigger a re-evaluation");
  assert.ok(workflow.includes("workflow_dispatch:"), "manual dispatch must remain available");
  assert.ok(workflow.includes('cron: "*/15 * * * *"'), "scheduled sweep must remain as fallback");
  assert.doesNotMatch(workflow, /^\\s*pull_request_target:/m, "privileged pull_request_target must never be configured");
});
