import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const workflowPath = new URL(
  "../.github/workflows/auto-merge.yml",
  import.meta.url,
);

async function readWorkflow() {
  return readFile(workflowPath, "utf8");
}

test("auto-merge requires explicit opt-in and rejects protected paths", async () => {
  const workflow = await readWorkflow();

  for (const required of [
    'index("automerge")',
    'index("do-not-merge")',
    "protected path changed",
    "unable to resolve changed files; fail closed",
    "pulls/${number}/files",
    "--auto --squash",
  ]) {
    assert.ok(workflow.includes(required), `missing workflow guard: ${required}`);
  }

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
  const workflow = await readWorkflow();
  const rulesetText = await readFile(
    new URL("../docs/ai/ruleset-l3.json", import.meta.url),
    "utf8",
  );
  const ruleset = JSON.parse(rulesetText) as {
    rules?: Array<{
      type: string;
      parameters?: {
        required_status_checks?: Array<{ context: string }>;
      };
    }>;
  };
  const requiredChecks = ruleset.rules?.find(
    (rule) => rule.type === "required_status_checks",
  )?.parameters?.required_status_checks ?? [];
  const rulesetContexts = requiredChecks.map((entry) => entry.context);

  assert.ok(rulesetContexts.length > 0, "ruleset-l3.json must declare required checks");

  const jqBlock = /as \$rollup \|\s*\[([\s\S]*?)\]\s*as \$required \|/.exec(
    workflow,
  )?.[1];
  assert.ok(jqBlock, "auto-merge.yml must declare the $required status list");

  const workflowContexts = [...jqBlock.matchAll(/"([^"]+)"/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    workflowContexts.sort(),
    rulesetContexts.sort(),
    "auto-merge required contexts must match the active ruleset",
  );
});

test("auto-merge ignores only cancelled self-sweep checks in the PR rollup", async () => {
  const workflow = await readWorkflow();

  assert.ok(
    workflow.includes(
      '[$rollup[] | select(.name != "sweep" or .app.slug != "github-actions")] as $gated_rollup',
    ),
    "the workflow's own sweep check must not block a later sweep",
  );
  assert.ok(workflow.includes("all($gated_rollup[];"));
  assert.ok(workflow.includes("any($gated_rollup[];"));
  assert.ok(workflow.includes('index("do-not-merge")'));
});

test("auto-merge reacts to PR changes and keeps safe fallback triggers", async () => {
  const workflow = await readWorkflow();
  const pullRequestEvents = /pull_request:\s+types:\s+([\s\S]*?)\n\s+workflow_dispatch:/.exec(
    workflow,
  )?.[1];
  assert.ok(pullRequestEvents, "auto-merge must declare pull_request event types");

  for (const event of [
    "opened",
    "synchronize",
    "reopened",
    "ready_for_review",
    "labeled",
    "unlabeled",
  ]) {
    assert.match(
      pullRequestEvents,
      new RegExp(`- ${event}\\\\b`),
      `missing pull_request event: ${event}`,
    );
  }

  for (const [needle, message] of [
    ["check_run:\\n    types:\\n      - completed", "check_run fallback"],
    ["AI merge layer is veto-only", "AI veto-only policy"],
    ["scripts/ai/merge_advisor.py", "AI merge advisor"],
    ["workflow_dispatch:", "manual dispatch"],
    ['cron: "*/15 * * * *"', "scheduled fallback"],
  ]) {
    assert.ok(workflow.includes(needle), `missing ${message}`);
  }

  assert.ok(!/^\\s*workflow_run:/m.test(workflow));
  assert.ok(!/^\\s*pull_request_target:/m.test(workflow));
});
