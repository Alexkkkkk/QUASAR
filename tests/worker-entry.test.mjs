import test from "node:test";
import assert from "node:assert/strict";
import { TelegramUpdateCoordinator } from "../worker/entry.js";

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
  async delete(key) {
    this.values.delete(key);
  }
  async list({ prefix = "" } = {}) {
    return {
      keys: [...this.values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    };
  }
}

class DurableStorage {
  values = new Map();
  alarm = null;
  queue = Promise.resolve();

  async transaction(callback) {
    const operation = this.queue.then(() => callback(this));
    this.queue = operation.catch(() => {});
    return operation;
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
  async list({ prefix = "" } = {}) {
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix)));
  }
  async getAlarm() {
    return this.alarm;
  }
  async setAlarm(timestamp) {
    this.alarm = timestamp;
  }
}

function makeRequest(update) {
  return new Request("https://worker.test/", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": "secret",
    },
    body: JSON.stringify(update),
  });
}

test("Durable Object serializes concurrent Telegram updates for the same group member", async (t) => {
  const storage = new DurableStorage();
  const state = { storage };
  const env = {
    BOT_TOKEN: "test-token",
    WEBHOOK_SECRET: "secret",
    CACHE: new MemoryKV(),
  };
  const coordinator = new TelegramUpdateCoordinator(state, env);
  const originalFetch = globalThis.fetch;
  let sendMessageCalls = 0;
  let releaseSend;
  const sendGate = new Promise((resolve) => {
    releaseSend = resolve;
  });
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/sendMessage")) {
      sendMessageCalls++;
      await sendGate;
    }
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const serviceMessage = {
    update_id: 9001,
    message: {
      chat: { id: -100541, type: "supergroup" },
      new_chat_members: [{ id: 54101, first_name: "New member", is_bot: false }],
    },
  };
  const membershipUpdate = {
    update_id: 9002,
    chat_member: {
      chat: { id: -100541, type: "supergroup" },
      old_chat_member: {
        status: "left",
        user: { id: 54101, first_name: "New member", is_bot: false },
      },
      new_chat_member: {
        status: "member",
        user: { id: 54101, first_name: "New member", is_bot: false },
      },
      invite_link: { name: "launch-post" },
    },
  };

  const firstPromise = coordinator.fetch(makeRequest(serviceMessage));
  // Wait until the first request has entered the Telegram send path and still
  // owns its join claim. The second update is then guaranteed to contend.
  for (let attempt = 0; attempt < 50 && sendMessageCalls === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(sendMessageCalls, 1);

  const concurrent = await coordinator.fetch(makeRequest(membershipUpdate));
  assert.equal(concurrent.status, 503);
  releaseSend();
  const first = await firstPromise;
  assert.equal(first.status, 200);

  const retry = await coordinator.fetch(makeRequest(membershipUpdate));
  assert.equal(retry.status, 200);
  assert.equal(sendMessageCalls, 1);

  const record = await env.CACHE.get("gmember:-100541:54101", "json");
  assert.equal(record.active, true);
  assert.equal(record.joins, 1);
  assert.equal(record.source, "launch-post");
  assert.ok(record.welcomeSentAt);
  const day = new Date().toISOString().slice(0, 10);
  assert.equal(await env.CACHE.get(`group:-100541:joins:${day}`), "1");
  assert.equal(await env.CACHE.get("group:-100541:source:direct"), "1");
});
