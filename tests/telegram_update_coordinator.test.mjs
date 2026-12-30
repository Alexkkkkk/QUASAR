import assert from "node:assert/strict";
import test from "node:test";
import { TelegramUpdateCoordinator } from "../worker/entry.js";

class MemoryStorage {
  values = new Map();
  tail = Promise.resolve();
  alarmAt = null;

  async transaction(callback) {
    const previous = this.tail;
    let release;
    this.tail = new Promise((resolve) => (release = resolve));
    await previous;
    try {
      return await callback(this);
    } finally {
      release();
    }
  }

  async get(key) {
    return this.values.get(key);
  }

  async put(key, value) {
    this.values.set(key, value);
  }

  async delete(key) {
    this.values.delete(key);
  }

  async list({ prefix }) {
    return new Map([...this.values].filter(([key]) => key.startsWith(prefix)));
  }

  async getAlarm() {
    return this.alarmAt;
  }

  async setAlarm(timestamp) {
    this.alarmAt = timestamp;
  }
}

function makeCoordinator() {
  const storage = new MemoryStorage();
  const state = { storage };
  const env = { WEBHOOK_SECRET: "test-secret" };
  return { coordinator: new TelegramUpdateCoordinator(state, env), storage };
}

function makeRequest(updateId = 123) {
  return new Request("https://worker.test/", {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "test-secret" },
    body: JSON.stringify({
      update_id: updateId,
      message: { chat: { id: 42 }, text: "/start" },
    }),
  });
}

test("Durable Object atomically rejects a concurrent duplicate and acknowledges a completed duplicate", async () => {
  const { coordinator, storage } = makeCoordinator();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let releaseTelegram;
  const telegramGate = new Promise((resolve) => (releaseTelegram = resolve));
  globalThis.fetch = async () => {
    calls++;
    await telegramGate;
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const first = coordinator.fetch(makeRequest());
    await new Promise((resolve) => setImmediate(resolve));
    const duplicateWhileRunning = await coordinator.fetch(makeRequest());
    assert.equal(duplicateWhileRunning.status, 503);
    releaseTelegram();
    assert.equal((await first).status, 200);

    const duplicateAfterCompletion = await coordinator.fetch(makeRequest());
    assert.equal(duplicateAfterCompletion.status, 200);
    assert.equal(calls, 1);
    assert.equal((await storage.get("update:123")).status, "completed");
    assert.ok(storage.alarmAt > Date.now());
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("completing one update does not postpone another active update's recovery alarm", async () => {
  const { coordinator, storage } = makeCoordinator();
  const originalFetch = globalThis.fetch;
  const activeStartedAt = Date.now();
  await storage.put("update:active", {
    status: "processing",
    startedAt: activeStartedAt,
    claimId: "still-running",
  });
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  try {
    assert.equal((await coordinator.fetch(makeRequest(126))).status, 200);
    assert.ok(storage.alarmAt <= activeStartedAt + 10 * 60 * 1000);
    assert.ok(storage.alarmAt < Date.now() + 24 * 60 * 60 * 1000);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a duplicate delivery preserves the original active claim expiry", async () => {
  const { coordinator, storage } = makeCoordinator();
  const originalStartedAt = Date.now() - 9 * 60 * 1000;
  await storage.put("update:127", {
    status: "processing",
    startedAt: originalStartedAt,
    claimId: "original-claim",
  });
  const response = await coordinator.fetch(makeRequest(127));
  assert.equal(response.status, 503);
  assert.ok(storage.alarmAt <= originalStartedAt + 10 * 60 * 1000);
});

test("webhook retries never postpone an already earlier recovery alarm", async () => {
  const { coordinator, storage } = makeCoordinator();
  const originalStartedAt = Date.now() - 9 * 60 * 1000;
  const earlierAlarm = Date.now() + 5 * 1000;
  storage.alarmAt = earlierAlarm;
  await storage.put("update:128", {
    status: "processing",
    startedAt: originalStartedAt,
    claimId: "original-claim",
  });

  const response = await coordinator.fetch(makeRequest(128));
  assert.equal(response.status, 503);
  assert.equal(storage.alarmAt, earlierAlarm);
});

test("recovery alarm is armed before handler execution so an abandoned claim can be reclaimed", async () => {
  const { coordinator, storage } = makeCoordinator();
  const originalFetch = globalThis.fetch;
  let alarmWasArmedBeforeHandler = false;
  globalThis.fetch = async () => {
    alarmWasArmedBeforeHandler = Number.isFinite(storage.alarmAt);
    return new Response("temporary failure", { status: 502 });
  };

  try {
    assert.equal((await coordinator.fetch(makeRequest(125))).status, 500);
    assert.equal(alarmWasArmedBeforeHandler, true);
    assert.equal(await storage.get("update:125"), undefined);

    // Model a process termination after claim persistence: the alarm remains
    // armed and its handler removes the stale processing receipt.
    await storage.put("update:orphan", {
      status: "processing",
      startedAt: Date.now() - 11 * 60 * 1000,
      claimId: "terminated-isolate",
    });
    await coordinator.alarm();
    assert.equal(await storage.get("update:orphan"), undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("failed processing releases its claim so Telegram retry can run", async () => {
  const { coordinator, storage } = makeCoordinator();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return new Response("temporary failure", { status: 502 });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 8 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    assert.equal((await coordinator.fetch(makeRequest(124))).status, 500);
    assert.equal(await storage.get("update:124"), undefined);
    assert.equal((await coordinator.fetch(makeRequest(124))).status, 200);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("completed update receipts are pruned after the retention window", async () => {
  const { coordinator, storage } = makeCoordinator();
  await storage.put("update:old", {
    status: "completed",
    completedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
  });
  await storage.put("update:stale", {
    status: "processing",
    startedAt: Date.now() - 11 * 60 * 1000,
  });
  await storage.put("update:active", { status: "processing", startedAt: Date.now() });
  await coordinator.alarm();
  assert.equal(await storage.get("update:old"), undefined);
  assert.equal(await storage.get("update:stale"), undefined);
  assert.equal((await storage.get("update:active")).status, "processing");
});

test("alarm cleanup rechecks an expired snapshot before deleting a concurrently renewed claim", async () => {
  const { coordinator, storage } = makeCoordinator();
  const key = "update:renewed";
  await storage.put(key, {
    status: "processing",
    startedAt: Date.now() - 11 * 60 * 1000,
    claimId: "expired-claim",
  });
  const originalList = storage.list.bind(storage);
  let raced = false;
  storage.list = async (options) => {
    const snapshot = await originalList(options);
    if (!raced) {
      raced = true;
      await storage.transaction(async (tx) => {
        await tx.put(key, {
          status: "processing",
          startedAt: Date.now(),
          claimId: "new-claim",
        });
      });
    }
    return snapshot;
  };

  await coordinator.alarm();
  const current = await storage.get(key);
  assert.equal(current?.status, "processing");
  assert.equal(current?.claimId, "new-claim");
});

test("alarm scheduling does not resurrect an already-fired alarm when no receipts remain", async () => {
  const { coordinator, storage } = makeCoordinator();
  const firedAlarm = Date.now() - 1000;
  storage.alarmAt = firedAlarm;

  await coordinator.scheduleNextAlarm();

  assert.equal(storage.alarmAt, firedAlarm);
});
