#!/usr/bin/env node
// QUASAR Autopilot — tracks security findings and queues eligible changes.
// Fully autonomous: the required status checks are the only merge gate;
// protections and hard limits stay enabled.
//
//   node scripts/ai/autopilot/cli.mjs all
//   node scripts/ai/autopilot/cli.mjs scan-dependabot
//   node scripts/ai/autopilot/cli.mjs scan-codescan
//   node scripts/ai/autopilot/cli.mjs scan-reverts
//   node scripts/ai/autopilot/cli.mjs knowledge-merge
//   node scripts/ai/autopilot/cli.mjs merge-queue
//   node scripts/ai/autopilot/cli.mjs status
//
// Modes (repo variable AUTOPILOT):
//   off    — do nothing (jobs exit immediately)
//   guard  — scan + label + open tracking issues, NEVER merge (default)
//   full   — scans plus a guarded, rate-limited merge queue
//
// Brakes (hard-coded, cannot be disabled below minimums):
//   - stops entirely while an issue labeled `autopilot-stopped` is open
//   - max 5 merges/day and max 3 new tracking issues per scan

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendLesson, readState, writeState } from "../swarm/knowledge.mjs";

const VALID_MODES = new Set(["off", "guard", "full"]);

export function resolveMode(value) {
  if (value == null || value === "") return "guard";
  return VALID_MODES.has(value) ? value : "off";
}

export function boundedLimit(value, fallback, max) {
  const raw = value == null || String(value).trim() === "" ? fallback : Number(value);
  if (!Number.isSafeInteger(raw)) return fallback;
  return Math.min(max, Math.max(1, raw));
}

export function remainingMergeBudget(max, merged, queued) {
  return Math.max(0, max - merged - queued);
}

const MODE = resolveMode(process.env.AUTOPILOT);
const REPO = process.env.GITHUB_REPOSITORY || "";
const MAX_MERGES = boundedLimit(process.env.AUTOPILOT_MAX_MERGES, 5, 5);
const MAX_ISSUES = boundedLimit(process.env.AUTOPILOT_MAX_ISSUES, 3, 3);
const STOP_LABEL = "autopilot-stopped";
const DEP_LABEL = "autopilot-dep";
const SCAN_LABEL = "autopilot-scan";

// Autonomous knowledge ingestion: a PR may self-merge only when EVERY file
// lives under the knowledge base. One foreign file -> human required.
const KNOWLEDGE_PREFIX = "docs/ai/knowledge/";

// ---------- pure helpers (unit-tested) ----------

const SEVERITY_ORDER = { critical: 4, high: 3, moderate: 2, medium: 2, low: 1 };

export function groupDependabotAlerts(alerts) {
  const groups = new Map();
  for (const a of alerts || []) {
    const dep = a.dependency?.package?.name || "unknown";
    const manifest = a.dependency?.manifest_path || "?";
    const key = manifest + " :: " + dep;
    if (!groups.has(key)) {
      groups.set(key, {
        dep,
        manifest,
        severity: "low",
        ghsa: [],
        fixed: [],
        count: 0,
        advisories: new Set(),
      });
    }
    const g = groups.get(key);
    g.count++;
    const severity = a.security_advisory?.severity || "low";
    if ((SEVERITY_ORDER[severity] || 0) > (SEVERITY_ORDER[g.severity] || 0)) g.severity = severity;
    const ghsa = a.security_advisory?.ghsa_id;
    if (ghsa && !g.ghsa.includes(ghsa)) g.ghsa.push(ghsa);
    const fixed = a.security_vulnerability?.first_patched_version?.identifier;
    if (fixed && !g.fixed.includes(fixed)) g.fixed.push(fixed);
    if (a.security_advisory?.summary) g.advisories.add(a.security_advisory.summary);
  }
  return [...groups.values()].sort(
    (a, b) => (SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0),
  );
}
export function groupCodeScanAlerts(alerts) {
  const groups = new Map();
  for (const a of alerts) {
    const rule = a.rule?.id || "unknown-rule";
    if (!groups.has(rule)) {
      groups.set(rule, {
        rule,
        severity: a.rule?.security_severity_level || "unknown",
        description: a.rule?.description || a.rule?.id || "",
        locations: [],
      });
    }
    const g = groups.get(rule);
    g.locations.push(
      `${a.most_recent_instance?.ref?.split("/").pop() || "?"}:${a.most_recent_instance?.location?.start_line || "?"} ${a.most_recent_instance?.location?.path || ""}`,
    );
  }
  return [...groups.values()].sort((a, b) => b.locations.length - a.locations.length);
}

const OK_CONCLUSIONS = new Set(["SUCCESS", "SKIPPED", "NEUTRAL"]);

export function isMergeableCandidate(pr) {
  if (pr.isDraft) return { ok: false, why: "draft" };
  if (pr.mergeable !== "MERGEABLE") return { ok: false, why: "mergeable=" + pr.mergeable };
  const labels = pr.labels || [];
  if (labels.some((label) => label.name === "do-not-merge"))
    return { ok: false, why: "do-not-merge" };
  if (!Array.isArray(pr.files)) return { ok: false, why: "missing-files" };
  if (touchesProtectedPaths(pr.files)) return { ok: false, why: "protected-paths" };
  // Fully autonomous mode: no human approving review and no automerge-label
  // requirement — the green required status checks are the only gate.
  const rollup = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : [];
  if (rollup.length === 0) return { ok: false, why: "no-status-checks" };
  const result = (check) => check?.conclusion ?? check?.state ?? null;
  const pending = rollup.filter(
    (check) =>
      !result(check) ||
      ["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "REQUESTED"].includes(result(check)),
  );
  if (pending.length > 0) return { ok: false, why: "checks-pending:" + pending.length };
  const failed = rollup.filter((check) => !OK_CONCLUSIONS.has(result(check)));
  if (failed.length > 0) return { ok: false, why: "checks-failed:" + failed.length };
  if (!rollup.some((check) => result(check) === "SUCCESS"))
    return { ok: false, why: "no-successful-checks" };
  return { ok: true, why: "green" };
}
const PROTECTED_PREFIXES = [
  ".github/workflows/",
  "tolk/contracts/",
  "tolk/Acton.toml",
  "scripts/",
  "docs/ai/",
  ".github/dependabot.yml",
];
const PROTECTED_FILES = new Set([
  "AGENTS.md",
  "GEMINI.md",
  ".github/copilot-instructions.md",
  "package.json",
  "package-lock.json",
]);

export function touchesProtectedPaths(files) {
  return (files || []).some((f) => {
    const path = typeof f === "string" ? f : f?.path;
    if (typeof path !== "string") return false;
    return (
      PROTECTED_FILES.has(path) ||
      PROTECTED_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
      /(^|\/)\.env[^/]*$/.test(path) ||
      /(^|\/)(deployment|build-hashes)\.json$/.test(path) ||
      /(^|\/)action_pins\.lock\.json$/.test(path)
    );
  });
}

// Parse `git log --grep=^Revert --format=%h %s` output.
export function parseRevertLog(log) {
  return String(log || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^([0-9a-f]{7,40})\s+Revert\s+["\u201c](.+?)["\u201d](\s+\(#(\d+)\))?/i);
      if (!m) return null;
      return { sha: m[1], subject: m[2], pr: m[4] || null };
    })
    .filter(Boolean);
}

export function filesWithinKnowledge(files) {
  const list = files || [];
  return list.length > 0 && list.every((f) => f.path.startsWith(KNOWLEDGE_PREFIX));
}

// ---------- gh wrapper ----------

function gh(args, { json = true } = {}) {
  const r = spawnSync("gh", args, {
    encoding: "utf8",
    env: { ...process.env, GH_PROMPT: "disabled" },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error(`gh ${args.join(" ")} → ${(r.stderr || r.stdout || "").slice(0, 400)}`);
  }
  return json ? JSON.parse(r.stdout) : r.stdout;
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// ---------- brakes ----------

function stoppedByHuman() {
  const q = encodeURIComponent(`repo:${REPO} label:${STOP_LABEL} state:open`);
  const found = gh(["api", `search/issues?q=${q}&per_page=1`]);
  return found.total_count > 0;
}

function mergesToday() {
  const q = encodeURIComponent(`repo:${REPO} is:pr is:merged merged:>=${todayISO()}`);
  return gh(["api", `search/issues?q=${q}&per_page=100`]).items?.length ?? 0;
}

function queuedMerges() {
  return gh(["pr", "list", "--limit", "100", "--json", "autoMergeRequest"]).filter((pr) =>
    Boolean(pr.autoMergeRequest),
  ).length;
}

function guard(action) {
  if (MODE === "off") {
    console.log(`autopilot: mode=off, skipping ${action}`);
    return false;
  }
  if (!REPO) {
    console.log("autopilot: GITHUB_REPOSITORY is required; failing closed");
    return false;
  }
  if (stoppedByHuman()) {
    console.log(`autopilot: BRAKE — open issue with label '${STOP_LABEL}'. Human stop.`);
    return false;
  }
  return true;
}

function safe(fn) {
  try {
    return fn();
  } catch (e) {
    return `err: ${e.message.slice(0, 80)}`;
  }
}

function cmdStatus() {
  console.log(
    JSON.stringify(
      {
        repo: REPO,
        mode: MODE,
        mergeEnabled: MODE === "full",
        maxMergesPerDay: MAX_MERGES,
        maxIssuesPerScan: MAX_ISSUES,
        mergesToday: safe(() => mergesToday()),
        queuedAutoMerges: safe(() => queuedMerges()),
        stopped: safe(() => stoppedByHuman()),
      },
      null,
      2,
    ),
  );
}

function issueMarker(issue, kind) {
  const text = String(issue.body || "");
  const prefix = kind === "dependabot" ? "GHSA marker: " : "**Rule:** `";
  const index = text.indexOf(prefix);
  if (index < 0) return null;
  const rest = text.slice(index + prefix.length);
  const marker = rest.split(kind === "dependabot" ? "\n" : "`")[0].trim();
  return marker || null;
}

function closeResolvedIssues(items, currentMarkers, kind) {
  let closed = 0;
  for (const issue of items || []) {
    const marker = issueMarker(issue, kind);
    if (!marker || currentMarkers.has(marker)) continue;
    gh(
      [
        "issue",
        "close",
        String(issue.number),
        "--comment",
        "Autopilot closed this tracking issue because the finding was absent from the latest successful scan.",
      ],
      { json: false },
    );
    closed++;
  }
  return closed;
}
// ---------- commands ----------

function cmdScanDependabot() {
  if (!guard("scan-dependabot")) return;
  let alerts;
  try {
    alerts = gh(["api", "repos/" + REPO + "/dependabot/alerts?state=open&per_page=100"]);
  } catch (e) {
    console.log("autopilot: dependabot API unavailable (" + e.message.slice(0, 120) + ").");
    return;
  }
  const groups = groupDependabotAlerts(alerts);
  const currentMarkers = new Set(groups.map((g) => g.ghsa[0] || g.dep));
  const existing = gh([
    "api",
    "search/issues?q=" +
      encodeURIComponent("repo:" + REPO + " label:" + DEP_LABEL + " state:open") +
      "&per_page=100",
  ]);
  const existingItems = existing.items || [];
  closeResolvedIssues(existingItems, currentMarkers, "dependabot");
  const existingMarkers = new Set(
    existingItems.map((issue) => issueMarker(issue, "dependabot")).filter(Boolean),
  );
  let created = 0;
  for (const g of groups) {
    const marker = g.ghsa[0] || g.dep;
    if (existingMarkers.has(marker)) continue;
    if (created >= MAX_ISSUES) {
      console.log("autopilot: per-scan issue cap (" + MAX_ISSUES + ") reached");
      break;
    }
    const body = [
      "**Dependency:** `" + g.dep + "` (" + g.manifest + ")",
      "**Severity:** " + g.severity + " · " + g.count + " alert(s)",
      "**Fixed in:** " + (g.fixed.length ? g.fixed.join(", ") : "unknown — manual research needed"),
      "**Advisories:** " + (g.ghsa.join(", ") || "n/a"),
      ...[...g.advisories].slice(0, 3).map((summary) => "- " + summary),
      "",
      "GHSA marker: " + marker,
      "_Opened by autopilot. Closes when alerts for this dependency disappear._",
    ].join("\n");
    gh(
      [
        "issue",
        "create",
        "--title",
        "[autopilot] " + g.severity + ": " + g.dep + " — " + g.count + " alert(s)",
        "--body",
        body,
        "--label",
        "bug," + DEP_LABEL,
      ],
      { json: false },
    );
    created++;
    console.log("autopilot: opened issue for " + g.dep + " (" + g.severity + ")");
  }
  console.log(
    "autopilot: dependabot scan done — groups=" + groups.length + " newIssues=" + created,
  );
}
function cmdScanCodescan() {
  if (!guard("scan-codescan")) return;
  let alerts;
  try {
    alerts = gh(["api", "repos/" + REPO + "/code-scanning/alerts?state=open&per_page=100"]);
  } catch (e) {
    console.log("autopilot: code-scanning API unavailable (" + e.message.slice(0, 120) + ").");
    return;
  }
  const groups = groupCodeScanAlerts(alerts);
  const currentMarkers = new Set(groups.map((g) => g.rule));
  const existing = gh([
    "api",
    "search/issues?q=" +
      encodeURIComponent("repo:" + REPO + " label:" + SCAN_LABEL + " state:open") +
      "&per_page=100",
  ]);
  const existingItems = existing.items || [];
  closeResolvedIssues(existingItems, currentMarkers, "codescan");
  const existingMarkers = new Set(
    existingItems.map((issue) => issueMarker(issue, "codescan")).filter(Boolean),
  );
  let created = 0;
  for (const g of groups) {
    if (existingMarkers.has(g.rule)) continue;
    if (created >= MAX_ISSUES) {
      console.log("autopilot: per-scan issue cap (" + MAX_ISSUES + ") reached");
      break;
    }
    const body = [
      "**Rule:** `" + g.rule + "`",
      "**Severity:** " + g.severity,
      "**Description:** " + g.description,
      "**Occurrences:** " + g.locations.length,
      "",
      "Most recent locations:",
      ...g.locations.slice(0, 10).map((location) => "- " + location),
      "",
      "_Opened by autopilot. Fix or dismiss the alert to close._",
    ].join("\n");
    gh(
      [
        "issue",
        "create",
        "--title",
        "[autopilot] code-scanning " +
          g.severity +
          ": " +
          g.rule +
          " (" +
          g.locations.length +
          "x)",
        "--body",
        body,
        "--label",
        "bug," + SCAN_LABEL,
      ],
      { json: false },
    );
    created++;
    console.log("autopilot: opened issue for rule " + g.rule + " (" + g.locations.length + "x)");
  }
  console.log(
    "autopilot: code-scanning scan done — rules=" + groups.length + " newIssues=" + created,
  );
}
function cmdMergeQueue() {
  if (MODE !== "full") {
    console.log("autopilot: merge-queue needs mode=full (now " + MODE + ")");
    return;
  }
  if (!guard("merge-queue")) return;
  const merged = mergesToday();
  if (merged >= MAX_MERGES) {
    console.log("autopilot: daily merge cap (" + MAX_MERGES + ") reached");
    return;
  }
  const prs = gh([
    "pr",
    "list",
    "--limit",
    "100",
    "--json",
    "number,title,labels,isDraft,mergeable,reviewDecision,statusCheckRollup,author,autoMergeRequest,files",
  ]);
  const queuedAlready = prs.filter((pr) => Boolean(pr.autoMergeRequest)).length;
  let budget = remainingMergeBudget(MAX_MERGES, merged, queuedAlready);
  if (budget <= 0) {
    console.log(
      "autopilot: daily merge cap includes " +
        merged +
        " completed and " +
        queuedAlready +
        " already queued",
    );
    return;
  }
  let mergedNow = 0,
    skipped = 0;
  for (const pr of prs) {
    if (budget <= 0) break;
    if (pr.autoMergeRequest) {
      skipped++;
      continue;
    }
    const verdict = isMergeableCandidate(pr);
    if (!verdict.ok) {
      skipped++;
      console.log("autopilot: #" + pr.number + " skipped — " + verdict.why);
      continue;
    }
    gh(["pr", "merge", String(pr.number), "--squash", "--auto", "--delete-branch"], {
      json: false,
    });
    console.log("autopilot: enabled auto-merge for #" + pr.number + " (" + pr.title + ")");
    budget--;
    mergedNow++;
  }
  console.log(
    "autopilot: merge-queue done — newlyQueued=" +
      mergedNow +
      " completedToday=" +
      merged +
      " alreadyQueued=" +
      queuedAlready +
      " skipped=" +
      skipped,
  );
}

// Reverts are the strongest human signal: record them as pitfall lessons so
// the swarm never re-introduces a change a human had to roll back.
function cmdScanReverts() {
  if (!guard("scan-reverts")) return;
  const prev = readState("revert-scan.json", { since: null, seen: [] });
  const since = prev.since || new Date(Date.now() - 30 * 86400_000).toISOString();
  const r = spawnSync("git", ["log", "--since=" + since, "--grep=^Revert", "--format=%h %s"], {
    encoding: "utf8",
  });
  if (r.status !== 0) {
    console.log("autopilot: git log unavailable — skipping");
    return;
  }
  const entries = parseRevertLog(r.stdout).filter((e) => !prev.seen.includes(e.sha));
  if (!entries.length) {
    console.log("autopilot: no new reverts");
    writeState("revert-scan.json", { since: new Date().toISOString(), seen: prev.seen });
    return;
  }
  let recorded = 0;
  for (const e of entries) {
    try {
      appendLesson({
        agent: "human",
        kind: "pitfall",
        task: "reverted: " + e.subject,
        error: {
          type: "RevertedChange",
          message: "commit " + e.sha + ' reverted "' + e.subject + '"',
        },
        solution:
          'Never reintroduce "' +
          e.subject +
          '" without understanding why it was reverted (PR ' +
          (e.pr || "n/a") +
          ").",
        evidence: { tests: true, ...(e.pr ? { pr: "#" + e.pr } : {}) },
      });
      recorded++;
      console.log("autopilot: revert lesson recorded (" + e.sha + ")");
    } catch (err) {
      console.log("autopilot: revert " + e.sha + " rejected: " + err.message);
    }
  }
  writeState("revert-scan.json", {
    since: new Date().toISOString(),
    seen: [...prev.seen, ...entries.map((e) => e.sha)].slice(-500),
  });
  console.log("autopilot: scan-reverts done — new=" + entries.length + " recorded=" + recorded);
}

// Knowledge PRs (label ai-sync) land autonomously once their checks are
// green — but only while every touched file stays inside the knowledge base.
function cmdKnowledgeMerge() {
  if (MODE !== "full") {
    console.log("autopilot: knowledge-merge needs mode=full (now " + MODE + ")");
    return;
  }
  if (!guard("knowledge-merge")) return;
  const merged = mergesToday();
  if (merged >= MAX_MERGES) {
    console.log("autopilot: daily merge cap (" + MAX_MERGES + ") reached");
    return;
  }
  const prs = gh([
    "pr",
    "list",
    "--limit",
    "100",
    "--json",
    "number,title,labels,isDraft,mergeable,reviewDecision,statusCheckRollup,author,autoMergeRequest",
  ]);
  const queuedAlready = prs.filter((pr) => Boolean(pr.autoMergeRequest)).length;
  let budget = remainingMergeBudget(MAX_MERGES, merged, queuedAlready);
  if (budget <= 0) {
    console.log(
      "autopilot: daily merge cap includes " +
        merged +
        " completed and " +
        queuedAlready +
        " already queued",
    );
    return;
  }
  let queuedNow = 0,
    skipped = 0;
  for (const pr of prs) {
    if (budget <= 0) break;
    if (pr.autoMergeRequest) {
      skipped++;
      continue;
    }
    const isKnowledge = (pr.labels || []).some((l) => l.name === "ai-sync");
    if (!isKnowledge) {
      skipped++;
      continue;
    }
    if (pr.reviewDecision === "CHANGES_REQUESTED") {
      skipped++;
      continue;
    }
    if (pr.mergeable !== "MERGEABLE") {
      skipped++;
      console.log("autopilot: #" + pr.number + " skipped — mergeable=" + pr.mergeable);
      continue;
    }
    const files = gh(["pr", "view", String(pr.number), "--json", "files"]);
    if (!filesWithinKnowledge(files.files)) {
      console.log(
        "autopilot: #" +
          pr.number +
          " skipped — touches files outside " +
          KNOWLEDGE_PREFIX +
          " (needs human)",
      );
      skipped++;
      continue;
    }
    const rollup = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : [];
    const failed = rollup.filter(
      (check) => check && check.conclusion != null && !OK_CONCLUSIONS.has(check.conclusion),
    );
    if (failed.length > 0) {
      skipped++;
      continue;
    }
    // draft knowledge PRs become ready once their checks are green —
    // autonomy means no human clicks "Ready for review" either.
    if (pr.isDraft) gh(["pr", "ready", String(pr.number)], { json: false });
    gh(["pr", "merge", String(pr.number), "--squash", "--auto", "--delete-branch"], {
      json: false,
    });
    console.log(
      "autopilot: enabled auto-merge for knowledge PR #" + pr.number + " (" + pr.title + ")",
    );
    budget--;
    queuedNow++;
  }
  console.log(
    "autopilot: knowledge-merge done — newlyQueued=" +
      queuedNow +
      " completedToday=" +
      merged +
      " alreadyQueued=" +
      queuedAlready +
      " skipped=" +
      skipped,
  );
}

export function main(command = process.argv[2]) {
  try {
    switch (command) {
      case "all":
        cmdScanDependabot();
        cmdScanCodescan();
        cmdMergeQueue();
        break;
      case "scan-dependabot":
        cmdScanDependabot();
        break;
      case "scan-codescan":
        cmdScanCodescan();
        break;
      case "scan-reverts":
        cmdScanReverts();
        break;
      case "knowledge-merge":
        cmdKnowledgeMerge();
        break;
      case "merge-queue":
        cmdMergeQueue();
        break;
      case "status":
        cmdStatus();
        break;
      default:
        console.log(
          "usage: cli.mjs [all|scan-dependabot|scan-codescan|scan-reverts|merge-queue|knowledge-merge|status]",
        );
        if (command) process.exitCode = 1;
    }
  } catch (e) {
    console.error("autopilot: FATAL " + e.message);
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) main();
