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

test("auto-merge ignores only cancelled self-sweep checks in the PR rollup", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/auto-merge.yml", import.meta.url),
    "utf8",
  );

  assert.ok(
    workflow.includes(
      '[$rollup[] | select(.name != "sweep" or .app.slug != "github-actions")] as $gated_rollup',
    ),
    "the workflow's own sweep check must not block a later sweep when cancelled",
  );
  assert.ok(
    workflow.includes("all($gated_rollup[];"),
    "all non-sweep checks must still pass",
  );
  assert.ok(
    workflow.includes('any($gated_rollup[];'),
    "required contexts must be found in the filtered rollup",
  );
  assert.ok(
    workflow.includes('index("do-not-merge")'),
    "the safety label must remain enforced",
  );
});

test("auto-merge reacts to PR changes and keeps safe fallback triggers", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/auto-merge.yml", import.meta.url),
    "utf8",
  );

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
      new RegExp(`- ${event}\\b`),
      `missing pull_request event: ${event}`,
    );
  }

  assert.ok(
    !/^\s*workflow_run:/m.test(workflow),
    "privileged workflow_run trigger must not be used",
  );
  assert.ok(
    workflow.includes("check_run:\n    types:\n      - completed"),
    "external check providers must trigger a re-evaluation",
  );
  assert.ok(
    workflow.includes("AI merge layer is veto-only"),
    "AI may veto but cannot grant merge authority",
  );
  assert.ok(
    workflow.includes("scripts/ai/merge_advisor.py"),
    "main AI merge layer must be retained",
  );
  assert.ok(workflow.includes("workflow_dispatch:"), "manual dispatch must remain available");
  assert.ok(workflow.includes('cron: "*/15 * * * *"'), "scheduled sweep must remain as fallback");
  assert.ok(
    !/^\s*pull_request_target:/m.test(workflow),
    "privileged pull_request_target must never be configured",
  );
});
