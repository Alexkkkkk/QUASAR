import assert from "node:assert/strict";
import test from "node:test";
import { parseModuleDeploymentConfig } from "../scripts/deploy_modules_testnet.js";

const owner = "0:1111111111111111111111111111111111111111111111111111111111111111";
const master = "0:2222222222222222222222222222222222222222222222222222222222222222";
const defi = "0:3333333333333333333333333333333333333333333333333333333333333333";

function base(module: string, extra: Record<string, string> = {}) {
  return { MODULE: module, ...extra } as NodeJS.ProcessEnv;
}

test("module deployment defaults to testnet dry-run", () => {
  const config = parseModuleDeploymentConfig(
    base("wallet", { OWNER_ADDRESS: owner, QSR_MASTER_ADDRESS: master }),
  );
  assert.equal(config.network, "testnet");
  assert.equal(config.broadcast, false);
  assert.equal(config.module, "wallet");
});

test("module deploy rejects non-testnet networks and ambiguous broadcast flags", () => {
  assert.throws(
    () =>
      parseModuleDeploymentConfig({
        ...base("wallet", { OWNER_ADDRESS: owner, QSR_MASTER_ADDRESS: master }),
        NETWORK: "mainnet",
      }),
    /NETWORK must be exactly 'testnet'/,
  );
  assert.throws(
    () =>
      parseModuleDeploymentConfig({
        ...base("wallet", { OWNER_ADDRESS: owner, QSR_MASTER_ADDRESS: master }),
        BROADCAST: "1",
      }),
    /Choose exactly one mode/,
  );
});

test("wallet deployment requires a valid owner and Core master address", () => {
  assert.throws(
    () => parseModuleDeploymentConfig(base("wallet", { QSR_MASTER_ADDRESS: master })),
    /OWNER_ADDRESS is required/,
  );
  assert.throws(
    () =>
      parseModuleDeploymentConfig(
        base("wallet", { OWNER_ADDRESS: "seed words", QSR_MASTER_ADDRESS: master }),
      ),
    /valid TON address/,
  );
});

test("DeFi deployment pins a uint32 StateInit time with room for the farm year", () => {
  const config = parseModuleDeploymentConfig(
    base("defi", {
      OWNER_ADDRESS: owner,
      QSR_MASTER_ADDRESS: master,
      STATEINIT_TIME: "1790000000",
    }),
  );
  assert.equal(config.stateInitTime, 1790000000);
  assert.throws(
    () =>
      parseModuleDeploymentConfig(
        base("defi", {
          OWNER_ADDRESS: owner,
          QSR_MASTER_ADDRESS: master,
          STATEINIT_TIME: String(0xffffffff),
        }),
      ),
    /one-year farm window/,
  );
  assert.throws(
    () =>
      parseModuleDeploymentConfig(
        base("defi", { OWNER_ADDRESS: owner, QSR_MASTER_ADDRESS: master }),
      ),
    /STATEINIT_TIME is required/,
  );
});

test("DeFi deployment rejects the zero owner address", () => {
  assert.throws(
    () =>
      parseModuleDeploymentConfig(
        base("defi", {
          OWNER_ADDRESS: `0:${"0".repeat(64)}`,
          QSR_MASTER_ADDRESS: master,
          STATEINIT_TIME: "1790000000",
        }),
      ),
    /OWNER_ADDRESS must not be the zero TON address/,
  );
});

test("timelock bootstrap permits unbound targets and enforces a minimum 72-hour delay", () => {
  const config = parseModuleDeploymentConfig(base("timelock", { ADMIN_ADDRESS: owner }));
  assert.equal(config.adminAddress, owner);
  assert.equal(config.masterAddress, undefined);
  assert.equal(config.defiAddress, undefined);
  assert.equal(config.minDelay, 259200);
  const legacyDryRun = parseModuleDeploymentConfig(
    base("timelock", { ADMIN_ADDRESS: owner, MASTER_ADDRESS: master, DEFI_ADDRESS: defi }),
  );
  assert.equal(legacyDryRun.masterAddress, master);
  assert.equal(config.minDelay, 259200);
  assert.throws(
    () =>
      parseModuleDeploymentConfig(
        base("timelock", {
          ADMIN_ADDRESS: owner,
          MASTER_ADDRESS: master,
          DEFI_ADDRESS: defi,
          MIN_DELAY: "60",
        }),
      ),
    /at least 259200 seconds/,
  );
});

test("broadcast requires a public deployer address and exact mode flags", () => {
  const inputs = {
    ...base("wallet", { OWNER_ADDRESS: owner, QSR_MASTER_ADDRESS: master }),
    BROADCAST: "1",
    DRY_RUN: "0",
  };
  assert.throws(() => parseModuleDeploymentConfig(inputs), /DEPLOYER_ADDRESS is required/);
  const config = parseModuleDeploymentConfig({ ...inputs, DEPLOYER_ADDRESS: owner });
  assert.equal(config.broadcast, true);
  assert.throws(
    () => parseModuleDeploymentConfig({ ...inputs, DEPLOYER_ADDRESS: owner, DRY_RUN: "1" }),
    /Choose exactly one mode/,
  );
});
