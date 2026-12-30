import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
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

test(
  "the sweep uses trusted scheduled/manual triggers and accepts both Dependabot login spellings",
  async () => {
    const body = await workflow();

    // workflow_run can expose a privileged workflow to untrusted workflow
    // completion events. Keep only the trusted schedule and manual trigger.
    assert.ok(
      !body.includes("workflow_run:"),
      "privileged workflow_run trigger must stay disabled",
    );
    assert.ok(
      !body.includes("workflow_dispatch:"),
      "manual dispatch must not select an untrusted ref",
    );
    assert.ok(
      body.includes("ref: main"),
      "the scheduled job must check out trusted main scripts",
    );
    assert.ok(/cron:\s*"7 \\* \\* \\* \\*"/.test(body), "an hourly sweep must remain");
    assert.ok(
      !body.includes("*/15 * * * *"),
      "the throttled 15-minute cron must be gone",
    );

    // `gh` reports `app/dependabot`; the REST payload says `dependabot[bot]`.
    assert.ok(body.includes('"app/dependabot"'), "the gh spelling must be accepted");
    assert.ok(body.includes('"dependabot[bot]"'), "the REST spelling must stay accepted");
  },
);
test("a NEUTRAL CodeQL run may not block the sweep forever", async () => {
  const body = await workflow();
  const gate = /as \$rollup \|[\s\S]*?\n\s*'\s*<<<"\$\{pr_json\}"\)/.exec(body)?.[0];
  assert.ok(gate, "the required-context jq gate must exist");
  assert.ok(
    gate.includes('"CodeQL"') && gate.includes("NEUTRAL"),
    "CodeQL must be allowed to finish NEUTRAL",
  );
  assert.ok(
    /\.name == "CodeQL" and \(\.conclusion == "NEUTRAL" or \.conclusion == "SKIPPED"\)/.test(
      gate,
    ),
    "only CodeQL may relax to NEUTRAL/SKIPPED",
  );
});

test("the AI layer runs on every swept PR and can only withhold", async () => {
  const body = await workflow();

  assert.ok(body.includes("python3 scripts/ai/merge_advisor.py"), "the advisor must be invoked");
  assert.ok(body.includes("--human-override"), "the owner override must be wired");
  assert.ok(body.includes('"ai-merge-ok"'), "the override label must be `ai-merge-ok`");

  const withhold = body.indexOf('if [[ "${advisor_decision}" != "SWEEP" ]]');
  const arm = body.indexOf("--auto --squash");
  assert.ok(withhold > 0, "the HOLD branch must exist");
  assert.ok(arm > withhold, "the HOLD branch must be evaluated before arming auto-merge");
  assert.ok(
    body.includes("continue"),
    "a HOLD must skip the pull request rather than arm the queue",
  );

  // The advisor is a veto only: it never touches git or the merge API.
  const advisor = await readFile(ADVISOR, "utf8");
  assert.ok(!advisor.includes("gh pr merge"), "the advisor must never merge anything");
  assert.ok(!advisor.includes("subprocess"), "the advisor must not shell out");
});

test("protected paths are identical in the sweep and in the advisor", async () => {
  const body = await workflow();
  const advisor = await readFile(ADVISOR, "utf8");

  const workflowPrefixes = quoted(blockAfter(body, "protected_prefixes = (", ")"));
  const advisorPrefixes = quoted(blockAfter(advisor, "PROTECTED_PREFIXES = (", ")"));

  assert.ok(workflowPrefixes.includes("scripts/ai/"), "AI merge advisor code must be protected");
  assert.deepEqual(
    workflowPrefixes,
    advisorPrefixes,
    "the advisor's protected prefixes must mirror the workflow exactly",
  );

  const workflowExact = quoted(blockAfter(body, "protected_exact = {", "}"));
  const advisorExact = quoted(blockAfter(advisor, "PROTECTED_EXACT = frozenset(", "\n)"));
  assert.deepEqual(
    workflowExact,
    advisorExact,
    "the advisor's protected file list must mirror the workflow exactly",
  );
});

test("the advisor CLI withholds a protected path without an API key", (t) => {
  try {
    execFileSync("python3", ["--version"], { encoding: "utf8" });
  } catch {
    t.skip("python3 is not available in this environment");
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

  execFileSync(
    "python3",
    ["scripts/ai/merge_advisor.py", "--pr-json", prJson, "--owner", "Alexkkkkk", "--out", out],
    { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8" },
  );

  const verdict = JSON.parse(readFileSync(out, "utf8")) as {
    decision: string;
    engine: string;
    reasons: string[];
  };
  assert.equal(verdict.decision, "HOLD");
  assert.equal(verdict.engine, "deterministic");
  assert.ok(
    verdict.reasons.some((reason) => reason.includes("protected path changed")),
    "the veto must name the offending path",
  );
});

test("the advisor CLI degrades to the deterministic verdict when the provider is absent", (t) => {
  try {
    execFileSync("python3", ["--version"], { encoding: "utf8" });
  } catch {
    t.skip("python3 is not available in this environment");
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "quasar-ai-merge-"));
  const prJson = join(dir, "pr.json");
  const out = join(dir, "verdict.json");
  writeFileSync(
    prJson,
    JSON.stringify({
      number: 4243,
      title: "chore(deps-dapp): bump vite from 8.4.2 to 8.4.5 in /integrations/minter-tasks",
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

  execFileSync(
    "python3",
    ["scripts/ai/merge_advisor.py", "--pr-json", prJson, "--owner", "Alexkkkkk", "--out", out],
    {
      cwd: new URL("..", import.meta.url).pathname,
      encoding: "utf8",
      env: { ...process.env, GROQ_API_KEY: "" },
    },
  );

  const verdict = JSON.parse(readFileSync(out, "utf8")) as { decision: string; engine: string };
  assert.equal(verdict.engine, "deterministic-fallback");
  assert.equal(
    verdict.decision,
    "SWEEP",
    "an unavailable provider must not deadlock the queue",
  );
});
