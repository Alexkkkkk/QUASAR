import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../telegram-mini-app/functions/api/bot-status.js";

const TOKEN = "123456:unit-test-token";
const encoder = new TextEncoder();

function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(message));
}

async function makeInitData(token, userId, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify({ id: userId, first_name: "Operator" }),
  });
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = await hmac(encoder.encode("WebAppData"), token);
  params.set("hash", bytesToHex(await hmac(secret, dataCheckString)));
  return params.toString();
}

function makeRequest(initData, method = "GET", clientIp = "") {
  return new Request("https://app.example/api/bot-status", {
    method,
    headers: {
      ...(initData ? { "X-Telegram-Init-Data": initData } : {}),
      ...(clientIp ? { "CF-Connecting-IP": clientIp } : {}),
    },
  });
}

function installFetch(t) {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.hostname === "api.telegram.org" && url.pathname.endsWith("/getMe")) {
      return Response.json({ ok: true, result: { id: 998877, username: "QuasarBot" } });
    }
    if (url.hostname === "api.telegram.org" && url.pathname.endsWith("/getWebhookInfo")) {
      return Response.json({
        ok: true,
        result: {
          url: "https://webhook.example/private/secret-path?token=hidden",
          pending_update_count: 0,
          last_error_message: "Failed at https://webhook.example/private/secret-path?token=hidden",
          last_error_date: 1_765_000_000,
          max_connections: 40,
          allowed_updates: ["message"],
        },
      });
    }
    if (url.hostname === "worker.example") return new Response("ok", { status: 200 });
    throw new Error(`Unexpected request to ${url.hostname}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  return requests;
}

const env = (extra = {}) => ({
  BOT_TOKEN: TOKEN,
  BOT_STATUS_ADMIN_IDS: "61002,61004",
  WORKER_HEALTH_URL: "https://worker.example/",
  ...extra,
});

test("bot-status rejects invalid Telegram initData without contacting upstreams", async (t) => {
  const requests = installFetch(t);
  const initData = await makeInitData(TOKEN, 61001);
  const params = new URLSearchParams(initData);
  params.set("hash", "0".repeat(64));
  const response = await onRequest({ request: makeRequest(params.toString()), env: env() });
  assert.equal(response.status, 401);
  assert.equal(requests.length, 0);
});

test("bot-status rate-limits invalid signatures by Cloudflare client IP", async (t) => {
  const requests = installFetch(t);
  for (let index = 0; index < 30; index += 1) {
    const response = await onRequest({
      request: makeRequest("invalid", "GET", "203.0.113.44"),
      env: env(),
    });
    assert.equal(response.status, 401);
  }
  const limited = await onRequest({
    request: makeRequest("invalid", "GET", "203.0.113.44"),
    env: env(),
  });
  assert.equal(limited.status, 429);
  assert.equal(requests.length, 0);
});

test("bot-status rejects a correctly signed non-operator before upstream calls", async (t) => {
  const requests = installFetch(t);
  const initData = await makeInitData(TOKEN, 61003);
  const response = await onRequest({ request: makeRequest(initData), env: env() });
  assert.equal(response.status, 403);
  assert.equal(requests.length, 0);
});

test("bot-status serves operators only and never returns the webhook secret path", async (t) => {
  installFetch(t);
  const initData = await makeInitData(TOKEN, 61002);
  const response = await onRequest({ request: makeRequest(initData), env: env() });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.bot.username, "QuasarBot");
  assert.equal(body.webhook.urlHost, "webhook.example");
  assert.equal("url" in body.webhook, false);
  assert.doesNotMatch(JSON.stringify(body), /secret-path|token=hidden/);
  assert.match(body.webhook.lastErrorMessage, /\[URL hidden\]/);
  assert.equal(body.worker.response, "ok");
  assert.equal("auth" in body, false);
});

test("bot-status fails closed when the operator allowlist is not configured", async (t) => {
  const requests = installFetch(t);
  const initData = await makeInitData(TOKEN, 61002);
  const response = await onRequest({
    request: makeRequest(initData),
    env: env({ BOT_STATUS_ADMIN_IDS: "" }),
  });
  assert.equal(response.status, 503);
  assert.equal(requests.length, 0);
});

test("bot-status limits an operator to six requests per minute per isolate", async (t) => {
  installFetch(t);
  const initData = await makeInitData(TOKEN, 61004);
  for (let index = 0; index < 6; index += 1) {
    const response = await onRequest({ request: makeRequest(initData), env: env() });
    assert.equal(response.status, 200);
  }
  const limited = await onRequest({ request: makeRequest(initData), env: env() });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after") !== null, true);
});

test("bot-status rejects non-GET methods", async () => {
  const response = await onRequest({ request: makeRequest("", "POST"), env: env() });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});
