import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/bot-worker.js";

class MemoryKV {
  values = new Map();
  options = new Map();
  async get(key, type) {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) : value;
  }
  async put(key, value, options = {}) {
    this.values.set(key, String(value));
    this.options.set(key, options);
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

const AI_API_ORIGIN = "https://quasar-mini-app.pages.dev";
const AI_API_ENCODER = new TextEncoder();

async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", key, AI_API_ENCODER.encode(message));
}

async function makeAiInitData(userId, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify({ id: userId, first_name: "AI test" }),
  });
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = await hmac(AI_API_ENCODER.encode("WebAppData"), "test-token");
  const hash = await hmac(secret, dataCheckString);
  params.set(
    "hash",
    [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
  );
  return params.toString();
}

async function aiPost(path, userId, payload, options = {}) {
  const initData = options.initData ?? (await makeAiInitData(userId));
  return worker.fetch(
    new Request(`https://worker.test${path}`, {
      method: options.method || "POST",
      headers: {
        origin: options.origin || AI_API_ORIGIN,
        "content-type": "application/json",
        "x-telegram-init-data": initData,
        ...(options.headers || {}),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    }),
    options.environment || env(),
  );
}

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

test('Ask AI button sends a separate prompt instead of only editing the menu', async (t) => {
  const calls = telegramStub(t);
  const response = await post(
    {
      callback_query: {
        id: "ai-button-1",
        data: "ai-hint",
        message: { message_id: 77, chat: { id: 44 } },
      },
    },
    env(),
  );

  assert.equal(response.status, 200);
  assert.equal(calls[0].method, "answerCallbackQuery");
  assert.equal(calls[1].method, "sendMessage");
  assert.match(calls[1].body.text, /Напишите свой вопрос следующим сообщением/);
  assert.equal(calls.some((call) => call.method === "editMessageText"), false);
});

test("plain text sent after Ask AI button is forwarded to Workers AI", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  let receivedMessages;
  environment.AI = {
    run: async (_model, request) => {
      receivedMessages = request.messages;
      return { response: "AI ответил." };
    },
  };

  await post(
    {
      callback_query: {
        id: "ai-button-followup",
        data: "ai-hint",
        message: { message_id: 78, chat: { id: 45 } },
      },
    },
    environment,
  );
  const response = await post(
    { message: { chat: { id: 45 }, text: "Что умеет QUASAR?" } },
    environment,
  );

  assert.equal(response.status, 200);
  assert.equal(receivedMessages.at(-1).role, "user");
  assert.equal(receivedMessages.at(-1).content, "Что умеет QUASAR?");
  assert.equal(calls.filter((call) => call.method === "sendMessage").length, 2);
  assert.match(calls.at(-1).body.text, /AI ответил/);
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

test("/pool preserves legitimate zero balances and reports getter fetch provenance", async (t) => {
  const environment = env();
  const originalFetch = globalThis.fetch;
  const replies = [];
  let getterCalls = 0;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("runGetMethod")) {
      getterCalls++;
      return new Response(JSON.stringify({
        ok: true,
        result: {
          exit_code: 0,
          stack: [["num", "0x0"], ["num", "0x0"], ["num", "0x0"]],
        },
      }), { status: 200 });
    }
    replies.push(JSON.parse(options.body).text);
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  await post({ message: { chat: { id: 190 }, text: "/pool" } }, environment);
  await post({ message: { chat: { id: 190 }, text: "/pool" } }, environment);

  assert.equal(getterCalls, 1);
  assert.match(replies[0], /Getter: OK/);
  assert.match(replies[0], /Выпуск LP: <code>0<\/code>/);
  assert.match(replies[0], /Резерв TON: <code>0<\/code>/);
  assert.match(replies[0], /Резерв QSR: <code>0<\/code>/);
  assert.match(replies[0], /получено .* возраст \\d+ с/);
  assert.match(replies[1], /Getter: OK/);
  assert.match(replies[1], /из кэша/);
  assert.match(replies[1], /возраст \\d+ с/);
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
  const ledger = [...environment.CACHE.values.keys()].filter((key) => key.startsWith("payment:"));
  assert.deepEqual(ledger, ["payment:charge-1"]);
  assert.equal(await environment.CACHE.get("donations:count"), null);
  assert.equal(await environment.CACHE.get("donations:stars"), null);
  assert.equal(calls.filter((call) => call.method === "sendMessage").length, 2);
  await post({ message: { chat: { id: 21 }, text: "/stats" } }, environment);
  assert.match(calls.at(-1).body.text, /Донатов Stars: <b>1<\/b> \(50 Stars\)/);
});

test("duplicate Stars deliveries stay exact even when the receipt read is stale", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  const kv = environment.CACHE;
  const realGet = kv.get.bind(kv);
  // Эмуляция eventual consistency: чтение квитанции всегда пустое, как на реплике,
  // ещё не увидевшей запись. Дедупликация не должна от этого зависеть.
  kv.get = async (key, type) => (String(key).startsWith("payment:") ? null : realGet(key, type));
  const payment = {
    invoice_payload: "quasar-support-v1",
    currency: "XTR",
    total_amount: 50,
    telegram_payment_charge_id: "charge-stale",
  };
  const update = () => ({ message: { chat: { id: 22 }, successful_payment: payment } });
  await Promise.all([
    post(update(), environment),
    post(update(), environment),
    post(update(), environment),
  ]);
  kv.get = realGet;
  const ledger = [...kv.values.keys()].filter((key) => key.startsWith("payment:"));
  assert.deepEqual(ledger, ["payment:charge-stale"]);
  await post({ message: { chat: { id: 22 }, text: "/stats" } }, environment);
  assert.match(calls.at(-1).body.text, /Донатов Stars: <b>1<\/b> \(50 Stars\)/);
});

test("/stats falls back to legacy counters while the payment ledger is empty", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  await environment.CACHE.put("donations:count", "3");
  await environment.CACHE.put("donations:stars", "150");
  await post({ message: { chat: { id: 23 }, text: "/stats" } }, environment);
  assert.match(calls.at(-1).body.text, /Донатов Stars: <b>3<\/b> \(150 Stars\)/);
});

test("KV listing helpers follow all pages", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  for (const id of [31, 32, 33, 34, 35])
    await environment.CACHE.put(`user:${id}`, JSON.stringify({ lastSeen: Date.now() }));
  await post({ message: { chat: { id: 30 }, text: "/stats" } }, environment);
  assert.match(calls[0].body.text, /Активны за 24 ч: <b>6<\/b>/);
});

test("/tts uses current Aura-2 model and uploads its audio stream to Telegram", async (t) => {
  const environment = env();
  await environment.CACHE.put("lang:991008", "en");
  let model, input, uploadedAudio;
  environment.AI = {
    run: async (modelId, request) => {
      model = modelId;
      input = request;
      return new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          controller.close();
        },
      });
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/sendAudio")) {
      uploadedAudio = options.body.get("audio");
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await post({ message: { chat: { id: 991008 }, text: "/tts hello from quasar" } }, environment);
  assert.equal(model, "@cf/deepgram/aura-2-en");
  assert.deepEqual(input, { text: "hello from quasar", speaker: "luna", encoding: "mp3" });
  assert.equal(uploadedAudio.type, "audio/mpeg");
  assert.deepEqual([...new Uint8Array(await uploadedAudio.arrayBuffer())], [1, 2, 3]);
});

test("voice messages use Whisper binary input and return the transcript", async (t) => {
  const environment = env();
  let model, input, sentText;
  environment.AI = {
    run: async (modelId, request) => {
      model = modelId;
      input = request;
      return { text: "hello" };
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/getFile")) {
      return new Response(JSON.stringify({ ok: true, result: { file_path: "voice/file.ogg" } }), {
        status: 200,
      });
    }
    if (String(url).includes("/file/bot"))
      return new Response(new Uint8Array([7, 8, 9]), { status: 200 });
    if (String(url).endsWith("/sendMessage")) sentText = JSON.parse(options.body).text;
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await post({ message: { chat: { id: 991009 }, voice: { file_id: "voice-id" } } }, environment);
  assert.equal(model, "@cf/openai/whisper");
  assert.deepEqual([...input.audio], [7, 8, 9]);
  assert.equal(sentText, "🎙 hello");
});

test("Mini App AI API requires valid Telegram initData and returns CORS only for its production origin", async () => {
  const environment = env();
  let calls = 0;
  environment.AI = {
    run: async () => {
      calls++;
      return { response: "hello" };
    },
  };
  const invalid = await aiPost(
    "/api/ai/chat",
    992001,
    { prompt: "hello" },
    {
      environment,
      initData: "auth_date=1&user=%7B%22id%22%3A992001%7D&hash=00",
    },
  );
  assert.equal(invalid.status, 401);
  assert.equal(calls, 0);

  const valid = await aiPost("/api/ai/chat", 992002, { prompt: "hello" }, { environment });
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get("access-control-allow-origin"), AI_API_ORIGIN);
  assert.deepEqual(await valid.json(), { reply: "hello" });
  assert.equal(calls, 1);

  const foreignOrigin = await aiPost(
    "/api/ai/chat",
    992003,
    { prompt: "hello" },
    {
      environment,
      origin: "https://attacker.example",
    },
  );
  assert.equal(foreignOrigin.status, 403);
  assert.equal(calls, 1);
});

test("AI vision route is not publicly exposed", async () => {
  const environment = env();
  let calls = 0;
  environment.AI = {
    run: async () => {
      calls++;
      return {};
    },
  };
  const response = await aiPost(
    "/api/ai/vision",
    992004,
    { image_url: "http://127.0.0.1/" },
    { environment },
  );
  assert.equal(response.status, 404);
  assert.equal(calls, 0);
});

test("Mini App AI API limits requests per Telegram user and rejects oversized bodies", async () => {
  const environment = env();
  environment.AI = { run: async () => ({ response: "hello" }) };
  const userId = 992005;
  for (let index = 0; index < 10; index++) {
    const response = await aiPost("/api/ai/chat", userId, { prompt: "hello" }, { environment });
    assert.equal(response.status, 200);
  }
  const limited = await aiPost("/api/ai/chat", userId, { prompt: "hello" }, { environment });
  assert.equal(limited.status, 429);

  const oversized = await aiPost(
    "/api/ai/chat",
    992006,
    { prompt: "x".repeat(17_000) },
    { environment },
  );
  assert.equal(oversized.status, 413);
});

test("photo messages use Qwen multimodal image_url input without fetching caller URLs", async (t) => {
  const environment = env();
  let model, input, sentText;
  environment.AI = {
    run: async (modelId, request) => {
      model = modelId;
      input = request;
      return { response: "A test photo." };
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/getFile")) {
      return new Response(JSON.stringify({ ok: true, result: { file_path: "photos/test.jpg" } }), {
        status: 200,
      });
    }
    if (String(url).includes("/file/bot"))
      return new Response(new Uint8Array([255, 216, 255]), { status: 200 });
    if (String(url).endsWith("/sendMessage")) sentText = JSON.parse(options.body).text;
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await post(
    { message: { chat: { id: 991010 }, photo: [{ file_id: "small" }, { file_id: "largest" }] } },
    environment,
  );
  assert.equal(model, "@cf/qwen/qwen3.8-27b");
  assert.equal(input.messages[0].content[0].type, "text");
  assert.equal(input.messages[0].content[1].type, "image_url");
  assert.match(input.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.equal(sentText, "👁 A test photo.");
});


test("group join updates deduplicate welcome and reconcile campaign attribution", async (t) => {
  const environment = env();
  const calls = telegramStub(t);
  const serviceMessage = {
    message: {
      chat: { id: -100541, type: "supergroup" },
      new_chat_members: [{ id: 54101, first_name: "New member", is_bot: false }],
    },
  };
  const membershipUpdate = {
    chat_member: {
      chat: { id: -100541, type: "supergroup" },
      new_chat_member: {
        status: "member",
        user: { id: 54101, first_name: "New member", is_bot: false },
      },
      invite_link: { name: "launch-post" },
    },
  };

  const first = await post(serviceMessage, environment);
  const second = await post(membershipUpdate, environment);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);

  const record = await environment.CACHE.get("gmember:-100541:54101", "json");
  assert.equal(record.active, true);
  assert.equal(record.source, "launch-post");
  assert.ok(record.welcomeSentAt);
  assert.equal(environment.CACHE.options.get("gmember:-100541:54101").expirationTtl, 90 * 24 * 60 * 60);
  assert.equal(calls.filter((call) => call.method === "sendMessage").length, 1);
});
