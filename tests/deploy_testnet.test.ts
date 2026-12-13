import assert from "node:assert/strict";
import test from "node:test";
import { parseDeploymentConfig } from "../scripts/deploy_testnet.js";

const defaultMetadata = "https://alexkkkkk.github.io/QUASAR/metadata.json";

test("deployment defaults to a no-broadcast testnet dry-run", () => {
  assert.deepEqual(parseDeploymentConfig({}), {
    network: "testnet",
    broadcast: false,
    metadataUrl: defaultMetadata,
  });
});

test("deployment rejects any network other than testnet", () => {
  assert.throws(() => parseDeploymentConfig({ NETWORK: "mainnet" }), /exactly 'testnet'/);
});

test("broadcast requires two explicit, non-conflicting opt-ins", () => {
  assert.throws(
    () => parseDeploymentConfig({ NETWORK: "testnet", BROADCAST: "1" }),
    /Choose exactly one mode/,
  );
  assert.deepEqual(parseDeploymentConfig({ NETWORK: "testnet", BROADCAST: "1", DRY_RUN: "0" }), {
    network: "testnet",
    broadcast: true,
    metadataUrl: defaultMetadata,
  });
});

test("deployment mode flags reject ambiguous values", () => {
  assert.throws(() => parseDeploymentConfig({ BROADCAST: "yes" }), /exactly 0 or 1/);
  assert.throws(() => parseDeploymentConfig({ DRY_RUN: "false" }), /exactly 0 or 1/);
  assert.throws(() => parseDeploymentConfig({ DRY_RUN: "0" }), /Choose exactly one mode/);
});

test("metadata URL must be public HTTPS without embedded credentials or placeholders", () => {
  for (const metadataUrl of [
    "http://example.com/metadata.json",
    "https://user:password@example.com/metadata.json",
    "https://example.invalid/metadata.json",
    "https://localhost/metadata.json",
    "not a url",
  ]) {
    assert.throws(
      () => parseDeploymentConfig({ METADATA_URL: metadataUrl }),
      /METADATA_URL/,
      metadataUrl,
    );
  }
});

test("dry-run accepts a public owner address but not a seed or arbitrary secret", () => {
  const ownerAddress = `0:${"1".repeat(64)}`;
  assert.deepEqual(parseDeploymentConfig({ OWNER_ADDRESS: ownerAddress }), {
    network: "testnet",
    broadcast: false,
    metadataUrl: defaultMetadata,
    ownerAddress,
  });
  assert.throws(
    () => parseDeploymentConfig({ OWNER_ADDRESS: "not-a-ton-address" }),
    /valid TON address/,
  );
});

test("StateInit time can be pinned for repeatable address calculation", () => {
  assert.equal(parseDeploymentConfig({ STATEINIT_TIME: "1790000000" }).stateInitTime, 1790000000);
  for (const stateInitTime of ["-1", "1.5", "4294967296", "now"]) {
    assert.throws(
      () => parseDeploymentConfig({ STATEINIT_TIME: stateInitTime }),
      /Unix timestamp/,
      stateInitTime,
    );
  }
});
