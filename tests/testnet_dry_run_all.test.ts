import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig } from "../scripts/testnet_dry_run_all.js";

const owner = "0:1111111111111111111111111111111111111111111111111111111111111111";

function base(extra: Record<string, string> = {}) {
  return { OWNER_ADDRESS: owner, STATEINIT_TIME: "1790000000", ...extra };
}

test("offline dry-run accepts a pinned testnet configuration", () => {
  const config = parseConfig(base());
  assert.equal(config.stateInitTime, "1790000000");
  assert.equal(config.minDelay, "259200");
});

test("offline dry-run refuses broadcast flags, non-testnet and secrets", () => {
  assert.throws(() => parseConfig(base({ NETWORK: "mainnet" })), /exactly testnet/);
  assert.throws(() => parseConfig(base({ BROADCAST: "1" })), /refuses broadcast/);
  assert.throws(() => parseConfig(base({ WALLET_MNEMONIC: "redacted" })), /secret-bearing/);
});

test("offline dry-run bounds StateInit time and validates addresses", () => {
  assert.throws(() => parseConfig(base({ STATEINIT_TIME: String(0xffffffff) })), /farm window/);
  assert.throws(() => parseConfig(base({ OWNER_ADDRESS: "seed words" })), /valid TON address/);
  assert.throws(() => parseConfig(base({ STATEINIT_TIME: "not-a-number" })), /unsigned decimal/);
});
