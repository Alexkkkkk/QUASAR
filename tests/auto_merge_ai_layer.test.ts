import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WORKFLOW = new URL("../.github/workflows/auto-merge.yml", import.meta.url);
const ADVISOR = new URL("../scripts/ai/merge_advisor.py", import.meta.url);

async function workflow(): Promise<string> {
  return readFile(WORKFLOW, "utf8");
}

function quoted(block: string): string[] {
  return [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
}

function blockAfter(source: string, marker: string, closing: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `missing marker: ${marker}`);
  const rest = source.slice(start + marker.length);
  const end = rest.indexOf(closing);
  assert.ok(end >= 0, `unterminated block after ${marker}`);
  return rest.slice(0, end);
}

function runAdvisor(prJson: string, out: string, env = process.env): void {
  const args = [
    "scripts/ai/merge_advisor.py",
    "--pr-json",
    prJson,
    "--owner",
    "Alexkkkkk",
    "--out",
    out,
  ];
  execFileSync("python3", args, {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    env,
  });
}

test("trusted sweep triggers and Dependabot identities", async () => {
  const body = await workflow();

  assert.ok(!body.includes("workflow_run:"), "no workflow_run trigger");
  assert.ok(!body.includes("pull_request_target:"), "no privileged pull_request_target");
  assert.ok(body.includes("ref: main"), "checkout trusted main");
  assert.ok(/cron:\s*"\*\/15 \* \* \* \*"/.test(body), "recovery sweep remains on schedule");
  assert.ok(
    body.includes("github.event_name != 'workflow_dispatch' || github.ref == 'refs/heads/main'"),
    "manual dispatch is limited to the protected default branch",
  );
  assert.ok(body.includes('"app/dependabot"'), "accept gh login");
  assert.ok(body.includes('"dependabot[bot]"'), "accept REST login");
});

test("only CodeQL may finish NEUTRAL or SKIPPED", async () => {
  const body = await workflow();
  const gate = /as \$rollup \|[\s\S]*?\n\s*'\s*<<<"\$\{pr_json\}"\)/.exec(body)?.[0];

  assert.ok(gate, "required-context gate exists");
  assert.ok(gate.includes('"CodeQL"') && gate.includes("NEUTRAL"), "CodeQL neutral is allowed");
  assert.ok(
    /\.name == "CodeQL" and \(\.conclusion == "NEUTRAL" or \.conclusion == "SKIPPED"\)/.test(gate),
    "only CodeQL relaxes",
  );
});

test("the advisor can only withhold", async () => {
  const body = await workflow();

  assert.ok(body.includes("python3 scripts/ai/merge_advisor.py"), "advisor is invoked");
  assert.ok(body.includes("--human-override"), "owner override is wired");
  assert.ok(body.includes('"ai-merge-ok"'), "override label is wired");

  const withhold = body.indexOf('if [[ "${advisor_decision}" != "SWEEP" ]]');
  const arm = body.indexOf("--auto --squash");
  assert.ok(withhold > 0 && arm > withhold, "HOLD precedes auto-merge");
  assert.ok(body.includes("continue"), "HOLD skips the PR");

  const advisor = await readFile(ADVISOR, "utf8");
  assert.ok(!advisor.includes("gh pr merge"), "advisor never merges");
  assert.ok(!advisor.includes("subprocess"), "advisor never shells out");
});

test("protected paths match in workflow and advisor", async () => {
  const body = await workflow();
  const advisor = await readFile(ADVISOR, "utf8");
  const workflowPrefixes = quoted(blockAfter(body, "protected_prefixes = (", ")"));
  const advisorPrefixes = quoted(blockAfter(advisor, "PROTECTED_PREFIXES = (", ")"));

  assert.ok(workflowPrefixes.includes("scripts/ai/"), "AI advisor path is protected");
  assert.deepEqual(workflowPrefixes, advisorPrefixes);

  const workflowExact = quoted(blockAfter(body, "protected_exact = {", "}"));
  const advisorExact = quoted(blockAfter(advisor, "PROTECTED_EXACT = frozenset(", "\n)"));
  assert.deepEqual(workflowExact, advisorExact);
});

test("protected paths produce a deterministic HOLD without an API key", (t) => {
  try {
    execFileSync("python3", ["--version"], { encoding: "utf8" });
  } catch {
    t.skip("python3 is not available");
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "quasar-ai-merge-"));
  const prJson = join(dir, "pr.json");
  const out = join(dir, "verdict.json");
  writeFileSync(
    prJson,
    JSON.stringify({
      number: 4242,
      title: "chore(deps): bump vite from 8.4.2 to 8.4.5",
      author: { login: "app/dependabot" },
      labels: [{ name: "automerge" }],
      files: [{ path: ".github/workflows/auto-merge.yml" }],
      additions: 1,
      deletions: 1,
    }),
  );

  runAdvisor(prJson, out);

  const verdict = JSON.parse(readFileSync(out, "utf8")) as {
    decision: string;
    engine: string;
    reasons: string[];
  };
  assert.equal(verdict.decision, "HOLD");
  assert.equal(verdict.engine, "deterministic");
  assert.ok(verdict.reasons.some((reason) => reason.includes("protected path changed")));
});

test("provider absence uses the deterministic fallback", (t) => {
  try {
    execFileSync("python3", ["--version"], { encoding: "utf8" });
  } catch {
    t.skip("python3 is not available");
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "quasar-ai-merge-"));
  const prJson = join(dir, "pr.json");
  const out = join(dir, "verdict.json");
  writeFileSync(
    prJson,
    JSON.stringify({
      number: 4243,
      title: "chore(deps-dapp): bump vite from 8.4.2 to 8.4.5",
      author: { login: "app/dependabot" },
      labels: [{ name: "automerge" }],
      files: [
        {
          path: "integrations/minter-tasks/package-lock.json",
          additions: 4,
          deletions: 4,
        },
      ],
    }),
  );

  runAdvisor(prJson, out, { ...process.env, GROQ_API_KEY: "" });

  const verdict = JSON.parse(readFileSync(out, "utf8")) as {
    decision: string;
    engine: string;
  };
  assert.equal(verdict.engine, "deterministic-fallback");
  assert.equal(verdict.decision, "SWEEP");
});
