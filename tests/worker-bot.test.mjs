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
  async delete(key) {
    this.values.delete(key);
  }
  async list({ prefix = "", cursor } = {}) {
    const names = [...this.values.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = Number(cursor || 0);
    const page = names.slice(start, start + 2);
    const next = start + page.length;
    return {
      keys: page.map((name) => ({ name })),
      list_complete: next >= names.length,
      ...(next < names.length ? { cursor: String(next) } : {}),
    };
  }
}

const env = () => ({ BOT_TOKEN: "test-token", WEBHOOK_SECRET: "secret", CACHE: new MemoryKV() });
const telegramStub = (t) => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ method: String(url).split("/").at(-1), body: JSON.parse(options.body || "{}") });
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  return calls;
};
const post = (body, environment) =>
  worker.fetch(
    new Request("https://worker.test/", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "secret", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    environment,
  );

test("health endpoint responds without a Telegram update", async () => {
  const response = await worker.fetch(new Request("https://worker.test/"), {});
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
});

test("webhook rejects missing or invalid secret", async () => {
  const response = await worker.fetch(
    new Request("https://worker.test/", { method: "POST", body: "{}" }),
    env(),
  );
  assert.equal(response.status, 403);
});

test("webhook returns a retryable error when update processing fails", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("Telegram unavailable", { status: 503 });
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });
  const response = await post({ message: { chat: { id: 41 }, text: "/start" } }, env());
  assert.equal(response.status, 500);
  assert.equal(await response.text(), "processing failed");
});

test("/start sends HTML menu with inline keyboard and tracks user", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  const response = await post({ message: { chat: { id: 42 }, text: "/start" } }, environment);
  assert.equal(response.status, 200);
  assert.equal(calls[0].method, "sendMessage");
  assert.equal(calls[0].body.parse_mode, "HTML");
  assert.ok(calls[0].body.reply_markup.inline_keyboard.length >= 5);
  assert.equal(await environment.CACHE.get("users:total"), "1");
  assert.equal(await environment.CACHE.get("messages:total"), "1");
});

test("/contracts lists the four recorded active testnet contract addresses", async (t) => {
  const calls = telegramStub(t);
  await post({ message: { chat: { id: 43 }, text: "/contracts" } }, env());

  const text = calls[0].body.text;
  for (const [name, address] of [
    ["QuasarMasterCore", "kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei"],
    ["QuasarWallet", "kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe"],
    ["QuasarDeFi", "kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY"],
    ["QuasarAdminTimelock", "kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae"],
  ]) {
    assert.match(text, new RegExp(name));
    assert.match(text, new RegExp(address));
  }
});

test("/lang persists selection and localizes subsequent replies", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  await post({ message: { chat: { id: 7 }, text: "/lang en" } }, environment);
  await post({ message: { chat: { id: 7 }, text: "/about" } }, environment);
  assert.equal(await environment.CACHE.get("lang:7"), "en");
  assert.equal(calls[0].body.reply_markup.inline_keyboard[0][0].text, "ℹ️ About");
  assert.match(calls[1].body.text, /pre-launch TON Jetton/);
});

test("inline query returns matching testnet contract result", async (t) => {
  const calls = telegramStub(t);
  await post({ inline_query: { id: "inline-1", from: { id: 51 }, query: "QuasarDeFi" } }, env());
  assert.equal(calls[0].method, "answerInlineQuery");
  assert.equal(calls[0].body.results.length, 1);
  assert.match(calls[0].body.results[0].input_message_content.message_text, /QuasarDeFi/);
  assert.match(calls[0].body.results[0].description, /CPMM \/ фарминг/);
});

test("inline query follows the user's saved English language", async (t) => {
  const environment = env();
  await environment.CACHE.put("lang:52", "en");
  const calls = telegramStub(t);
  await post({ inline_query: { id: "inline-2", from: { id: 52 }, query: "farming" } }, environment);
  assert.equal(calls[0].body.results.length, 1);
  assert.match(calls[0].body.results[0].description, /CPMM \/ farming/);
});

test("pre-checkout accepts only the expected Stars invoice", async (t) => {
  const calls = telegramStub(t);
  await post(
    {
      pre_checkout_query: {
        id: "checkout-1",
        invoice_payload: "quasar-support-v1",
        currency: "XTR",
        total_amount: 50,
      },
    },
    env(),
  );
  assert.equal(calls[0].method, "answerPreCheckoutQuery");
  assert.equal(calls[0].body.ok, true);
  await post(
    {
      pre_checkout_query: {
        id: "checkout-2",
        invoice_payload: "other",
        currency: "XTR",
        total_amount: 50,
      },
    },
    env(),
  );
  assert.equal(calls[1].body.ok, false);
  assert.match(calls[1].body.error_message, /invalid/);
});

test("/pool calls TON testnet getter and caches the result", async (t) => {
  const environment = env();
  const originalFetch = globalThis.fetch;
  let getterCalls = 0;
  const telegramCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("runGetMethod")) {
      getterCalls++;
      assert.equal(options.method, "POST");
      const request = JSON.parse(options.body);
      assert.equal(request.method, "poolInfo");
      assert.deepEqual(request.stack, []);
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            exit_code: 0,
            stack: [
              ["num", "0x3b9aca00"],
              ["num", "0x77359400"],
              ["num", "0x5f5e100"],
            ],
          },
        }),
        { status: 200 },
      );
    }
    telegramCalls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  await post({ message: { chat: { id: 19 }, text: "/pool" } }, environment);
  await post({ message: { chat: { id: 19 }, text: "/pool" } }, environment);
  assert.equal(getterCalls, 1);
  assert.equal(telegramCalls.length, 2);
  assert.match(telegramCalls[0].text, /Выпуск LP: <code>1<\/code>/);
  assert.match(telegramCalls[0].text, /Резерв TON: <code>2<\/code>/);
  assert.match(telegramCalls[0].text, /Резерв QSR: <code>0\.1<\/code>/);
  assert.match(telegramCalls[1].text, /cached|кэша/);
});

test("/farm renders coin amounts separately from Unix timestamps", async (t) => {
  const environment = env();
  const originalFetch = globalThis.fetch;
  let reply;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("runGetMethod")) {
      assert.equal(JSON.parse(options.body).method, "farmInfo");
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            exit_code: 0,
            stack: [
              ["num", "0x77359400"],
              ["num", "0x17d7840"],
              ["num", "0x6553f100"],
              ["num", "0xee6b2800"],
              ["num", "0x6553f100"],
              ["num", "0x6b49d200"],
            ],
          },
        }),
        { status: 200 },
      );
    }
    reply = JSON.parse(options.body).text;
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  await post({ message: { chat: { id: 20 }, text: "/farm" } }, environment);
  assert.match(reply, /В стейке LP: <code>2<\/code>/);
  assert.match(reply, /Скорость наград: <code>0\.025<\/code> QSR\/s/);
  assert.match(reply, /2023-11-14T22:13:20\.000Z/);
  assert.match(reply, /scale 1e9/);
});

test("successful Stars payment is validated and counted once per Telegram charge", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });
  const validPayment = {
    invoice_payload: "quasar-support-v1",
    currency: "XTR",
    total_amount: 50,
    telegram_payment_charge_id: "charge-1",
  };
  await post({ message: { chat: { id: 21 }, successful_payment: validPayment } }, environment);
  await post({ message: { chat: { id: 21 }, successful_payment: validPayment } }, environment);
  await post(
    {
      message: {
        chat: { id: 21 },
        successful_payment: {
          ...validPayment,
          telegram_payment_charge_id: "charge-2",
          total_amount: 500,
        },
      },
    },
    environment,
  );
  assert.equal(await environment.CACHE.get("donations:count"), "1");
  assert.equal(await environment.CACHE.get("donations:stars"), "50");
  assert.equal(calls.filter((call) => call.method === "sendMessage").length, 2);
});

test("KV listing helpers follow all pages", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  for (const id of [31, 32, 33, 34, 35])
    await environment.CACHE.put(`user:${id}`, JSON.stringify({ lastSeen: Date.now() }));
  await post({ message: { chat: { id: 30 }, text: "/stats" } }, environment);
  assert.match(calls[0].body.text, /Активны за 24 ч: <b>6<\/b>/);
});
