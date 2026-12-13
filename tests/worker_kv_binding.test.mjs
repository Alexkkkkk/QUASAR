import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wranglerPath = path.join(repo, "worker", "wrangler.toml");
const readmePath = path.join(repo, "worker", "README.md");
const workerPath = path.join(repo, "worker", "bot-worker.js");

function parseWrangler(text) {
  const config = { kv: [], crons: [], main: null };
  for (const block of text.split(/^\[\[?/m)) {
    const name = block.slice(0, block.indexOf("]")).trim().replace(/^\[/, "");
    if (name === "kv_namespaces") {
      const binding = /binding\s*=\s*"([^"]+)"/.exec(block)?.[1];
      const id = /\bid\s*=\s*"([^"]+)"/.exec(block)?.[1];
      assert.ok(binding, "kv_namespaces block without a binding");
      assert.ok(id, `kv_namespaces ${binding} block without an id`);
      config.kv.push({ binding, id });
    }
    if (name === "triggers") {
      const crons = /crons\s*=\s*\[([^\]]*)\]/.exec(block)?.[1] ?? "";
      config.crons.push(...[...crons.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
    }
    if (name === "vars" || name === "") continue;
  }
  config.main = /^\s*main\s*=\s*"([^"]+)"/m.exec(text)?.[1] ?? null;
  return config;
}

const wranglerText = readFileSync(wranglerPath, "utf8");
const readmeText = readFileSync(readmePath, "utf8");
const workerText = readFileSync(workerPath, "utf8");
const config = parseWrangler(wranglerText);

test("wrangler.toml declares the CACHE binding with a valid Cloudflare namespace id", () => {
  const cache = config.kv.find((entry) => entry.binding === "CACHE");
  assert.ok(cache, "wrangler.toml must declare a CACHE kv_namespaces binding");
  assert.match(cache.id, /^[0-9a-f]{32}$/, "KV namespace id must be 32 lowercase hex characters");
});

test("wrangler.toml entry point exists and is the file under test", () => {
  assert.equal(config.main, "bot-worker.js");
  assert.doesNotThrow(() => readFileSync(path.join(repo, "worker", config.main), "utf8"));
});

test("worker/README.md never duplicates a KV namespace id that could drift from wrangler.toml", () => {
  const ids = [...readmeText.matchAll(/\b[0-9a-f]{32}\b/g)].map((match) => match[0]);
  const declared = new Set(config.kv.map((entry) => entry.id));
  for (const id of ids) {
    assert.ok(
      declared.has(id),
      `worker/README.md documents KV namespace ${id}, which is absent from worker/wrangler.toml; ` +
        "keep wrangler.toml as the single source of truth instead of copying the id into docs",
    );
  }
  assert.ok(
    /wrangler\.toml/.test(readmeText),
    "worker/README.md must point readers at wrangler.toml for the KV namespace id",
  );
});

test("worker routes every declared cron trigger to a handler", () => {
  assert.equal(config.crons.length, 2, "wrangler.toml must declare the digest and monitor crons");
  const [digestCron] = config.crons;
  assert.ok(
    workerText.includes(`"${digestCron}"`),
    `scheduled handler must branch explicitly on the digest cron ${digestCron}`,
  );
  const scheduled = /async scheduled\([^)]*\)\s*{([\s\S]*?)\n  },/.exec(workerText)?.[1] ?? "";
  assert.ok(
    scheduled.includes("sendDigest"),
    "scheduled handler must run the digest for the digest cron",
  );
  assert.ok(
    /:\s*monitor\(env\)/.test(scheduled),
    "every remaining declared cron must fall back to monitor(env) instead of being ignored",
  );
});

test("worker code reads the CACHE binding that wrangler.toml declares", () => {
  assert.match(workerText, /env\.CACHE/);
  assert.ok(
    config.kv.some((entry) => entry.binding === "CACHE"),
    "bot-worker.js uses env.CACHE but wrangler.toml has no CACHE binding",
  );
});
