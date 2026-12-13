import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Address } from "@ton/core";

const ZERO = /^0:0{64}$/;
export const DEFAULT_STATE_INIT_TIME = "1796515200";
const ROOT = resolve(import.meta.dirname, "..");

type DryRunConfig = {
  owner: string;
  stateInitTime: string;
  master?: string;
  minDelay: string;
};

function fail(message: string): never {
  throw new Error(`[testnet:dry-run-all] ${message}`);
}

function parseAddress(value: string | undefined, label: string): string {
  if (!value?.trim()) fail(`${label} is required`);
  let parsed: Address;
  try {
    parsed = Address.parse(value);
  } catch {
    fail(`${label} must be a valid TON address`);
  }
  const raw = parsed.toRawString();
  if (ZERO.test(raw)) fail(`${label} must not be the zero address`);
  return parsed.toString({ testOnly: true });
}

function parseUint(value: string | undefined, label: string): string {
  if (!value || !/^\d+$/.test(value)) fail(`${label} must be an unsigned decimal integer`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 0xffffffff) {
    fail(`${label} must fit uint32`);
  }
  return String(number);
}

function defaultOwner(): string | undefined {
  try {
    const metadata = JSON.parse(readFileSync(resolve(ROOT, "website/deployment.json"), "utf8")) as {
      contracts?: { master?: { ownerAddress?: string } };
    };
    return metadata.contracts?.master?.ownerAddress;
  } catch {
    return undefined;
  }
}

export function parseConfig(env: NodeJS.ProcessEnv): DryRunConfig {
  if ((env.NETWORK ?? "testnet") !== "testnet") fail("NETWORK must be exactly testnet");
  if (env.BROADCAST === "1" || env.DRY_RUN === "0") fail("offline dry-run refuses broadcast flags");
  if (env.WALLET_MNEMONIC || env.ORACLE_SIGNING_KEY || env.TONCENTER_API_KEY) {
    fail("secret-bearing environment variables are not accepted");
  }
  const stateInitTime = parseUint(env.STATEINIT_TIME ?? DEFAULT_STATE_INIT_TIME, "STATEINIT_TIME");
  if (Number(stateInitTime) > 0xffffffff - 31536000) {
    fail("STATEINIT_TIME must leave room for the one-year farm window");
  }
  const minDelay = parseUint(env.MIN_DELAY ?? "259200", "MIN_DELAY");
  if (Number(minDelay) < 259200) fail("MIN_DELAY must be at least 259200 seconds (72 hours)");
  return {
    owner: parseAddress(env.OWNER_ADDRESS ?? defaultOwner(), "OWNER_ADDRESS"),
    stateInitTime,
    ...(env.QSR_MASTER_ADDRESS
      ? { master: parseAddress(env.QSR_MASTER_ADDRESS, "QSR_MASTER_ADDRESS") }
      : {}),
    minDelay,
  };
}

function run(command: string, env: NodeJS.ProcessEnv): string {
  const result = spawnSync("npm", ["run", command], {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) fail(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function extract(output: string, label: string): string {
  const match = output.match(new RegExp(`${label}=([^\\s]+)`));
  if (!match) fail(`could not extract ${label} from dry-run output`);
  return match[1];
}

export function runAll(env: NodeJS.ProcessEnv = process.env) {
  const config = parseConfig(env);
  const base = {
    ...env,
    NETWORK: "testnet",
    BROADCAST: "0",
    DRY_RUN: "1",
    OWNER_ADDRESS: config.owner,
    STATEINIT_TIME: config.stateInitTime,
    MIN_DELAY: config.minDelay,
  };
  const masterOutput = run("deployment:dry-run", base);
  const master = config.master ?? extract(masterOutput, "master");
  const walletOutput = run("deployment:modules:dry-run", {
    ...base,
    MODULE: "wallet",
    QSR_MASTER_ADDRESS: master,
  });
  const defiOutput = run("deployment:modules:dry-run", {
    ...base,
    MODULE: "defi",
    QSR_MASTER_ADDRESS: master,
  });
  const defi = extract(defiOutput, "address");
  const timelockOutput = run("deployment:modules:dry-run", {
    ...base,
    MODULE: "timelock",
    ADMIN_ADDRESS: config.owner,
    MASTER_ADDRESS: master,
    DEFI_ADDRESS: defi,
  });
  const result = {
    network: "testnet",
    broadcast: false,
    owner: config.owner,
    stateInitTime: Number(config.stateInitTime),
    minDelay: Number(config.minDelay),
    contracts: {
      master,
      wallet: extract(walletOutput, "wallet"),
      defi,
      timelock: extract(timelockOutput, "address"),
    },
  };
  console.log(JSON.stringify(result, null, 2));
  return result;
}

if (process.argv[1]?.endsWith("testnet_dry_run_all.ts")) {
  try {
    runAll();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
