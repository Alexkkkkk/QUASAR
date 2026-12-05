import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address } from "@ton/core";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const tolkRoot = join(root, "tolk");
const deploymentScript = join(tolkRoot, "scripts", "deploy-testnet.tolk");
const expectedActonVersion = "1.2.1";

export type DeploymentConfig = {
  network: "testnet";
  broadcast: boolean;
  metadataUrl: string;
  ownerAddress?: string;
  stateInitTime?: number;
};

export function parseDeploymentConfig(env: NodeJS.ProcessEnv): DeploymentConfig {
  const network = env.NETWORK ?? "testnet";
  if (network !== "testnet") {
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

  const metadataUrl = env.METADATA_URL ?? "https://alexkkkkk.github.io/QUASAR/metadata.json";
  let parsedMetadata: URL;
  try {
    parsedMetadata = new URL(metadataUrl);
  } catch {
    throw new Error("METADATA_URL must be an absolute HTTPS URL.");
  }
  if (
    parsedMetadata.protocol !== "https:" ||
    parsedMetadata.username ||
    parsedMetadata.password ||
    parsedMetadata.hostname === "example.invalid" ||
    parsedMetadata.hostname === "localhost"
  ) {
    throw new Error(
      "METADATA_URL must be a public HTTPS URL without credentials or placeholder hosts.",
    );
  }

  const ownerAddress = env.OWNER_ADDRESS?.trim() || undefined;
  if (ownerAddress) {
    try {
      Address.parse(ownerAddress);
    } catch {
      throw new Error(
        "OWNER_ADDRESS must be a valid TON address; never supply a seed phrase here.",
      );
    }
  }

  const stateInitTimeValue = env.STATEINIT_TIME?.trim();
  let stateInitTime: number | undefined;
  if (stateInitTimeValue) {
    stateInitTime = Number(stateInitTimeValue);
    if (
      !/^\d+$/.test(stateInitTimeValue) ||
      !Number.isSafeInteger(stateInitTime) ||
      stateInitTime < 0 ||
      stateInitTime > 0xffffffff
    ) {
      throw new Error("STATEINIT_TIME must be a Unix timestamp from 0 through 4294967295.");
    }
  }

  return {
    network,
    broadcast,
    metadataUrl,
    ...(ownerAddress ? { ownerAddress } : {}),
    ...(stateInitTime !== undefined ? { stateInitTime } : {}),
  };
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

export function runDeployment(env: NodeJS.ProcessEnv = process.env): number {
  let config: DeploymentConfig;
  try {
    config = parseDeploymentConfig(env);
    if (!existsSync(deploymentScript)) {
      throw new Error("Tolk deploy script is missing from the repository.");
    }
    if (
      !existsSync(join(tolkRoot, "build", "synchronized", "wrappers", "QuasarMasterCore.gen.tolk"))
    ) {
      throw new Error("Generated Tolk artifacts are missing; run `npm run build` first.");
    }
    const acton = locateActon();
    const args = ["script"];
    if (config.broadcast) args.push("--net", "testnet");
    args.push("scripts/deploy-testnet.tolk");

    console.log(
      config.broadcast
        ? "[deploy] TESTNET BROADCAST explicitly enabled; Acton wallet profile must be configured."
        : "[deploy] safe testnet dry-run; no wallet keys, signing, RPC submission, or broadcast.",
    );
    const result = spawnSync(acton, args, {
      cwd: tolkRoot,
      env: {
        ...env,
        NETWORK: config.network,
        BROADCAST: config.broadcast ? "1" : "0",
        METADATA_URL: config.metadataUrl,
        ...(config.ownerAddress ? { OWNER_ADDRESS: config.ownerAddress } : {}),
        ...(config.stateInitTime !== undefined
          ? { STATEINIT_TIME: String(config.stateInitTime) }
          : {}),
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
  process.exitCode = runDeployment();
}
