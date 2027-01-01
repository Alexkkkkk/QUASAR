import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address } from "@ton/core";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const tolkRoot = join(root, "tolk");
const expectedActonVersion = "1.2.1";

export type ModuleName = "wallet" | "defi" | "timelock";
export type ModuleDeploymentConfig = {
  network: "testnet";
  module: ModuleName;
  broadcast: boolean;
  ownerAddress?: string;
  qsrMasterAddress?: string;
  adminAddress?: string;
  masterAddress?: string;
  defiAddress?: string;
  minDelay?: number;
  stateInitTime?: number;
  deployerAddress?: string;
};

const moduleScripts: Record<ModuleName, string> = {
  wallet: "deploy-wallet-testnet.tolk",
  defi: "deploy-defi-testnet.tolk",
  timelock: "deploy-admin-timelock-testnet.tolk",
};

function parseAddress(
  value: string | undefined,
  name: string,
  required: boolean,
): string | undefined {
  const normalized = value?.trim();
  if (!normalized) {
    if (required) throw new Error(`${name} is required and must be a public TON address.`);
    return undefined;
  }
  let address: Address;
  try {
    address = Address.parse(normalized);
  } catch {
    throw new Error(`${name} must be a valid TON address; never supply a seed phrase here.`);
  }
  if (address.hash.every((byte) => byte === 0)) {
    throw new Error(`${name} must not be the zero TON address.`);
  }
  return `0:${Buffer.from(address.hash).toString("hex")}`;
}

function parseUint32(
  value: string | undefined,
  name: string,
  required: boolean,
): number | undefined {
  if (value === undefined || value.trim() === "") {
    if (required) throw new Error(`${name} is required.`);
    return undefined;
  }
  if (!/^\d+$/.test(value.trim())) throw new Error(`${name} must be an unsigned decimal integer.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 0xffffffff) {
    throw new Error(`${name} must be between 0 and 4294967295.`);
  }
  return parsed;
}

export function parseModuleDeploymentConfig(env: NodeJS.ProcessEnv): ModuleDeploymentConfig {
  if ((env.NETWORK ?? "testnet") !== "testnet") {
    throw new Error("Refusing deployment: NETWORK must be exactly 'testnet'.");
  }
  const broadcastValue = env.BROADCAST ?? "0";
  const dryRunValue = env.DRY_RUN ?? "1";
  if (!new Set(["0", "1"]).has(broadcastValue) || !new Set(["0", "1"]).has(dryRunValue)) {
    throw new Error("BROADCAST and DRY_RUN must each be exactly 0 or 1.");
  }
  const broadcast = broadcastValue === "1";
  const dryRun = dryRunValue === "1";
  if (broadcast === dryRun) {
    throw new Error(
      "Choose exactly one mode: dry-run (default) or explicit BROADCAST=1 and DRY_RUN=0.",
    );
  }

  const module = env.MODULE?.trim().toLowerCase();
  if (module !== "wallet" && module !== "defi" && module !== "timelock") {
    throw new Error("MODULE must be exactly wallet, defi, or timelock.");
  }

  const config: ModuleDeploymentConfig = { network: "testnet", module, broadcast };
  if (module === "wallet") {
    config.ownerAddress = parseAddress(env.OWNER_ADDRESS, "OWNER_ADDRESS", true);
    config.qsrMasterAddress = parseAddress(env.QSR_MASTER_ADDRESS, "QSR_MASTER_ADDRESS", true);
  } else if (module === "defi") {
    config.ownerAddress = parseAddress(env.OWNER_ADDRESS, "OWNER_ADDRESS", true);
    config.qsrMasterAddress = parseAddress(env.QSR_MASTER_ADDRESS, "QSR_MASTER_ADDRESS", true);
    config.stateInitTime = parseUint32(env.STATEINIT_TIME, "STATEINIT_TIME", true);
    if (config.stateInitTime! > 0xffffffff - 31536000) {
      throw new Error("STATEINIT_TIME must leave room for the one-year farm window in uint32.");
    }
  } else {
    config.adminAddress = parseAddress(env.ADMIN_ADDRESS, "ADMIN_ADDRESS", true);
    // The official deployment flow bootstraps the timelock with unbound
    // targets. Its deterministic address must not depend on Master/DeFi.
    // These optional values remain accepted for legacy dry-run callers only;
    // the Tolk deploy script never stores them in StateInit.
    config.masterAddress = parseAddress(env.MASTER_ADDRESS, "MASTER_ADDRESS", false);
    config.defiAddress = parseAddress(env.DEFI_ADDRESS, "DEFI_ADDRESS", false);
    config.minDelay = parseUint32(env.MIN_DELAY ?? "259200", "MIN_DELAY", true);
    if (config.minDelay! < 259200) {
      throw new Error("MIN_DELAY must be at least 259200 seconds (72 hours).");
    }
  }

  if (broadcast) {
    config.deployerAddress = parseAddress(env.DEPLOYER_ADDRESS, "DEPLOYER_ADDRESS", true);
  }
  return config;
}

function locateActon(): string {
  const candidates = ["acton", join(homedir(), ".acton", "bin", "acton")];
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ["--version"], { encoding: "utf8" });
    if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") continue;
    if (result.status !== 0) {
      throw new Error(`Acton version check failed: ${result.stderr || result.stdout}`.trim());
    }
    const version = `${result.stdout}${result.stderr}`.trim();
    if (!new RegExp(`^acton ${expectedActonVersion}(?:\\s|$)`).test(version)) {
      throw new Error(`Expected Acton ${expectedActonVersion}; found '${version || "unknown"}'.`);
    }
    return candidate;
  }
  throw new Error(
    `Acton ${expectedActonVersion} is not installed; run scripts/setup-toolchain.sh.`,
  );
}

export function runModuleDeployment(env: NodeJS.ProcessEnv = process.env): number {
  try {
    const config = parseModuleDeploymentConfig(env);
    const script = join(tolkRoot, "scripts", moduleScripts[config.module]);
    if (!existsSync(script)) throw new Error(`Tolk deployment script is missing: ${script}`);
    if (!existsSync(join(tolkRoot, "build", "synchronized", "wrappers", "QuasarDeFi.gen.tolk"))) {
      throw new Error("Generated Tolk artifacts are missing; run `npm run build` first.");
    }

    const acton = locateActon();
    const args = ["script"];
    if (config.broadcast) args.push("--net", "testnet");
    args.push(`scripts/${moduleScripts[config.module]}`);
    console.log(
      config.broadcast
        ? `[deploy] TESTNET BROADCAST explicitly enabled for ${config.module}; the configured Acton deployer profile is required.`
        : `[deploy] safe testnet dry-run for ${config.module}; no wallet keys, signing, RPC submission, or broadcast.`,
    );
    const result = spawnSync(acton, args, {
      cwd: tolkRoot,
      env: {
        ...env,
        NETWORK: config.network,
        MODULE: config.module,
        BROADCAST: config.broadcast ? "1" : "0",
        ...(config.ownerAddress ? { OWNER_ADDRESS: config.ownerAddress } : {}),
        ...(config.qsrMasterAddress ? { QSR_MASTER_ADDRESS: config.qsrMasterAddress } : {}),
        ...(config.adminAddress ? { ADMIN_ADDRESS: config.adminAddress } : {}),
        ...(config.masterAddress ? { MASTER_ADDRESS: config.masterAddress } : {}),
        ...(config.defiAddress ? { DEFI_ADDRESS: config.defiAddress } : {}),
        ...(config.minDelay !== undefined ? { MIN_DELAY: String(config.minDelay) } : {}),
        ...(config.stateInitTime !== undefined
          ? { STATEINIT_TIME: String(config.stateInitTime) }
          : {}),
        ...(config.deployerAddress ? { DEPLOYER_ADDRESS: config.deployerAddress } : {}),
      },
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    return result.status ?? 1;
  } catch (error) {
    console.error(`[deploy] ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runModuleDeployment();
}
