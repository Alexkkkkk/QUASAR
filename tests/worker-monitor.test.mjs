import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/bot-worker.js";

class MemoryKV {
  values = new Map();
  async get(key, type) {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) : value;
  }
  async put(key, value) {
    this.values.set(key, String(value));
  }
}

async function runMonitor(environment) {
  let pending;
  await worker.scheduled(
    { cron: "*/5 * * * *" },
    environment,
    { waitUntil(promise) { pending = promise; } },
  );
  await pending;
}

test("monitor reports malformed getter data as failure and then reports recovery", async (t) => {
  const environment = {
    ADMIN_ID: "7001",
    TONCENTER_API_KEY: "test-key",
    BOT_TOKEN: "test-token",
    CACHE: new MemoryKV(),
  };
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  const sent = [];
  let malformed = true;

  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("runGetMethod")) {
      const { method } = JSON.parse(options.body);
      const stack = method === "poolInfo"
        ? (malformed
            ? [["num", "0x0"], ["cell", "invalid"], ["num", "0x0"]]
            : [["num", "0x0"], ["num", "0x0"], ["num", "0x0"]])
        : [["num", "0x0"], ["num", "0x0"], ["num", "0x0"], ["num", "0x0"], ["num", "0x0"], ["num", "0x0"]];
      return new Response(JSON.stringify({
        ok: true,
        result: { exit_code: 0, stack },
      }), { status: 200 });
    }
    const body = JSON.parse(options.body || "{}");
    if (String(url).endsWith("/sendMessage")) sent.push(body.text);
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  console.error = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.error = originalError;
  });

  await runMonitor(environment);
  assert.equal(await environment.CACHE.get("monitor:last"), "error");
  assert.equal(await environment.CACHE.get("getter:poolInfo", "json"), null, "malformed getter data must not enter the cache");
  assert.equal(sent.length, 1);
  assert.match(sent[0], /getter failure/i);

  malformed = false;
  await runMonitor(environment);
  assert.notEqual(await environment.CACHE.get("monitor:last"), "error");
  const recoveredPool = await environment.CACHE.get("getter:poolInfo", "json");
  assert.ok(recoveredPool);
  assert.deepEqual(recoveredPool.stack, [["num", "0x0"], ["num", "0x0"], ["num", "0x0"]]);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /recovered/i);
  assert.match(sent[1], /Getter: OK/);
  assert.match(sent[1], /LP supply: <code>0<\/code>/);
});