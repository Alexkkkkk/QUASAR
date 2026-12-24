import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerDir = path.join(repo, "worker");

function makeCommandStubs() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "quasar-telegram-script-"));
  const bin = path.join(directory, "bin");
  mkdirSync(bin, { recursive: true });
  return {
    directory,
    bin,
    callsFile: path.join(directory, "calls.log"),
    npxCallsFile: path.join(directory, "npx-calls.log"),
  };
}

function installStubs(fixture) {
  const { bin, callsFile, npxCallsFile } = fixture;
  const curl = `#!/usr/bin/env bash
set -eu
url=""
for arg in "$@"; do
  case "$arg" in https://*) url="$arg" ;; esac
done
printf '%s\\n' "$url" >> "$MOCK_CALL_LOG"
case "$url" in
  */user/tokens/verify) printf '%s' '{"success":true}' ;;
  */workers/subdomain)
    case " $* " in *" -X POST "*) printf '%s' '{"success":true}' ;;
      *) printf '%s' '{"success":true,"result":{"subdomain":"fixture"}}' ;;
    esac ;;
  https://quasar-bot.fixture.workers.dev) printf '%s' 'ok' ;;
  https://api.telegram.org/*/getWebhookInfo)
    if [ "\${MOCK_WEBHOOK_MISMATCH:-0}" = "1" ]; then
      printf '%s' '{"ok":true,"result":{"url":"https://wrong.example/"}}'
    else
      printf '%s' "{\"ok\":true,\"result\":{\"url\":\"\${WEBHOOK_URL:-https://quasar-bot.fixture.workers.dev}\"}}"
    fi ;;
  https://api.telegram.org/*)
    method="\${url##*/}"
    if [ "\${MOCK_TG_FAIL_METHOD:-}" = "$method" ]; then
      printf '%s' '{"ok":false,"description":"simulated failure"}'
    else
      printf '%s' '{"ok":true,"result":true}'
    fi ;;
  *) printf '%s' '{"success":true}' ;;
esac
`;
  const npx = `#!/usr/bin/env bash
set -eu
printf '%s\\n' "$*" >> "$MOCK_NPX_CALL_LOG"
case " $* " in
  *" wrangler@3 deploy "*) echo 'Uploaded quasar-bot (https://quasar-bot.fixture.workers.dev)' ;;
  *" secret put "*)
    secret="$5"
    cat >/dev/null
    if [ "\${MOCK_FAIL_SECRET:-}" = "$secret" ]; then exit 1; fi ;;
  *) exit 0 ;;
esac
`;
  writeFileSync(path.join(bin, "curl"), curl);
  writeFileSync(path.join(bin, "npx"), npx);
  chmodSync(path.join(bin, "curl"), 0o755);
  chmodSync(path.join(bin, "npx"), 0o755);
  return {
    ...fixture,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      MOCK_CALL_LOG: callsFile,
      MOCK_NPX_CALL_LOG: npxCallsFile,
      BOT_TOKEN: "FAKE_BOT_TOKEN",
      WEBHOOK_SECRET: "FAKE_WEBHOOK_SECRET",
      WEBHOOK_URL: "https://quasar-bot.fixture.workers.dev",
      CLOUDFLARE_API_TOKEN: "FAKE_CF_TOKEN",
      CLOUDFLARE_ACCOUNT_ID: "fixture-account-id",
    },
  };
}

function runScript(script, fixture, env = {}) {
  return spawnSync("bash", [script], {
    cwd: repo,
    env: { ...fixture.env, ...env },
    encoding: "utf8",
    timeout: 30_000,
  });
}

function isTelegramApiUrl(url) {
  try {
    return new URL(url).hostname === "api.telegram.org";
  } catch {
    return false;
  }
}

function readCalls(file) {
  try {
    return readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

test("telegram API URL matcher accepts only the real host", () => {
  assert.equal(isTelegramApiUrl("https://api.telegram.org/bot123/setMyCommands"), true);
  assert.equal(
    isTelegramApiUrl("https://api.telegram.org.evil.example/bot123/setMyCommands"),
    false,
  );
  assert.equal(isTelegramApiUrl("https://evil.example/api.telegram.org"), false);
  assert.equal(isTelegramApiUrl("https://api.telegram.org@evil.example/bot123/getMe"), false);
  assert.equal(isTelegramApiUrl("not a url"), false);
});

test("AI bot setup stores ADMIN_ID in the Worker secret as well as the Pages admin list", () => {
  const setup = readFileSync(path.join(workerDir, "setup-ai-bot.sh"), "utf8");
  assert.match(setup, /wrangler secret put ADMIN_ID --name "\$WORKER_NAME"/);
  assert.match(
    setup,
    /wrangler pages secret put BOT_STATUS_ADMIN_IDS --project-name "\$PAGES_PROJECT"/,
  );
});

test("configure-telegram rejects Telegram ok:false responses without printing API bodies", (t) => {
  const fixture = installStubs(makeCommandStubs());
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const result = runScript(path.join(workerDir, "configure-telegram.sh"), fixture, {
    MOCK_TG_FAIL_METHOD: "setMyCommands",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Telegram API setMyCommands/);
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /simulated failure|FAKE_BOT_TOKEN|FAKE_WEBHOOK_SECRET/,
  );
  assert.equal(
    readCalls(fixture.callsFile).filter((url) => url.endsWith("getWebhookInfo")).length,
    0,
  );
});

test("configure-telegram rejects a webhook URL mismatch", (t) => {
  const fixture = installStubs(makeCommandStubs());
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const result = runScript(path.join(workerDir, "configure-telegram.sh"), fixture, {
    MOCK_WEBHOOK_MISMATCH: "1",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /different webhook URL/);
});

test("CI deploy stops when a required Worker secret cannot be written", (t) => {
  const fixture = installStubs(makeCommandStubs());
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const result = runScript(path.join(workerDir, "ci-deploy.sh"), fixture, {
    MOCK_FAIL_SECRET: "BOT_TOKEN",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Worker secret BOT_TOKEN/);
  assert.equal(readCalls(fixture.callsFile).some(isTelegramApiUrl), false);
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /FAKE_BOT_TOKEN|FAKE_WEBHOOK_SECRET|FAKE_CF_TOKEN/,
  );
});

test("CI deploy fails when Telegram rejects command registration", (t) => {
  const fixture = installStubs(makeCommandStubs());
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const result = runScript(path.join(workerDir, "ci-deploy.sh"), fixture, {
    MOCK_TG_FAIL_METHOD: "setMyCommands",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Telegram API setMyCommands/);
  assert.equal(
    readCalls(fixture.callsFile).filter((url) => url.endsWith("getWebhookInfo")).length,
    0,
  );
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /FAKE_BOT_TOKEN|FAKE_WEBHOOK_SECRET|FAKE_CF_TOKEN/,
  );
});


test("webhook setup preserves pending Telegram updates and publishes implemented AI commands", () => {
  const ci = readFileSync(path.join(workerDir, "ci-deploy.sh"), "utf8");
  const manual = readFileSync(path.join(workerDir, "configure-telegram.sh"), "utf8");
  for (const [name, script] of [["CI", ci], ["manual", manual]]) {
    assert.doesNotMatch(script, /drop_pending_updates\\s*=\\s*true/);
    for (const command of ["ai", "image", "tts"]) {
      assert.match(script, new RegExp('"command"\\s*:\\s*"' + command + '"'), `${name} command menu is missing /${command}`);
    }
  }
});

test("CI deploy fails closed when any required Telegram/Cloudflare secret is absent", (t) => {
  for (const [secret, message] of [
    ["CLOUDFLARE_API_TOKEN", /CLOUDFLARE_API_TOKEN/],
    ["BOT_TOKEN", /BOT_TOKEN/],
    ["WEBHOOK_SECRET", /WEBHOOK_SECRET/],
  ]) {
    const fixture = installStubs(makeCommandStubs());
    t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
    const result = runScript(path.join(workerDir, "ci-deploy.sh"), fixture, { [secret]: "" });
    assert.notEqual(result.status, 0, `missing ${secret} must fail`);
    assert.match(result.stderr, message);
    assert.deepEqual(readCalls(fixture.callsFile), [], `missing ${secret} must fail before network calls`);
    assert.doesNotMatch(result.stdout + result.stderr, /FAKE_BOT_TOKEN|FAKE_WEBHOOK_SECRET|FAKE_CF_TOKEN/);
  }
});
