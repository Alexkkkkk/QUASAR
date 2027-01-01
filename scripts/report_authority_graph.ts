import { Address, Cell } from "@ton/core";

type RpcResponse = {
  ok?: boolean;
  result?: { stack?: unknown[]; exit_code?: number };
  error?: { message?: string };
};

const rpcUrl = process.env.TESTNET_RPC_URL ?? "https://testnet.toncenter.com/api/v2/jsonRPC";
const zero = Address.parse(`0:${"0".repeat(64)}`);

function stackValue(item: unknown): unknown {
  if (!Array.isArray(item) || item.length < 2) throw new Error("Unexpected TON getter stack item");
  return item[1];
}

function stackCell(item: unknown): Cell {
  const value = stackValue(item);
  if (!value || typeof value !== "object" || !("bytes" in value)) {
    throw new Error("Expected TON cell/slice stack item");
  }
  return Cell.fromBase64(String((value as { bytes: string }).bytes));
}

function stackAddress(item: unknown): Address {
  const slice = stackCell(item).beginParse();
  return slice.loadAddress();
}

function stackNumber(item: unknown): bigint {
  const value = stackValue(item);
  if (typeof value !== "string" || !/^[-+]?0x[0-9a-f]+$/i.test(value)) {
    throw new Error(`Expected numeric TON stack value, got ${JSON.stringify(value)}`);
  }
  if (value.startsWith("-0x")) return -BigInt(`0x${value.slice(3)}`);
  if (value.startsWith("+0x")) return BigInt(`0x${value.slice(3)}`);
  return BigInt(value);
}

async function getMethod(address: Address, method: string): Promise<unknown[]> {
  let response: Response | undefined;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    response = await fetch(rpcUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.TONCENTER_API_KEY
          ? { "X-API-Key": process.env.TONCENTER_API_KEY }
          : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "runGetMethod",
        params: { address: address.toString({ testOnly: true }), method, stack: [] },
      }),
    });
    if (response.status !== 429 || attempt === 5) break;
    await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
  }
  if (!response?.ok) {
    throw new Error(`TON RPC HTTP ${response?.status ?? "unknown"} for ${method}`);
  }
  const payload = (await response.json()) as RpcResponse;
  if (!payload.ok || !payload.result || payload.result.exit_code !== 0) {
    throw new Error(`${method} failed: ${payload.error?.message ?? JSON.stringify(payload)}`);
  }
  return payload.result.stack ?? [];
}

function requireAddress(label: string, actual: Address, expected: Address): void {
  if (!actual.equals(expected)) {
    throw new Error(`${label} mismatch: ${actual.toRawString()} != ${expected.toRawString()}`);
  }
}

async function main(): Promise<void> {
  const phase = process.env.AUTHORITY_PHASE;
  if (phase !== "prebind" && phase !== "postbind") {
    throw new Error("AUTHORITY_PHASE must be prebind or postbind");
  }
  const master = Address.parse(process.env.MASTER_ADDRESS ?? "");
  const defi = Address.parse(process.env.DEFI_ADDRESS ?? "");
  const timelock = Address.parse(process.env.TIMELOCK_ADDRESS ?? "");
  const admin = Address.parse(process.env.ADMIN_ADDRESS ?? "");

  // Keep requests sequential to avoid bursting the public testnet RPC.
  const masterData = await getMethod(master, "get_jetton_data");
  const defiOwnerStack = await getMethod(defi, "owner");
  const timelockAdminStack = await getMethod(timelock, "get_admin");
  const timelockMasterStack = await getMethod(timelock, "get_master");
  const timelockDefiStack = await getMethod(timelock, "get_defi");
  const delayStack = await getMethod(timelock, "get_min_delay");
  if (masterData.length < 3) throw new Error("get_jetton_data returned an incomplete stack");
  const masterOwner = stackAddress(masterData[2]);
  const defiOwner = stackAddress(defiOwnerStack[0]);
  const timelockAdmin = stackAddress(timelockAdminStack[0]);
  const boundMaster = stackAddress(timelockMasterStack[0]);
  const boundDefi = stackAddress(timelockDefiStack[0]);
  const minDelay = stackNumber(delayStack[0]);

  requireAddress("MasterCore owner/admin", masterOwner, timelock);
  requireAddress("DeFi owner", defiOwner, timelock);
  requireAddress("Timelock admin", timelockAdmin, admin);
  if (minDelay < 259200n) {
    throw new Error(`Timelock delay ${minDelay}s is below the 72-hour policy floor`);
  }

  if (phase === "prebind") {
    requireAddress("Timelock master slot before binding", boundMaster, zero);
    requireAddress("Timelock DeFi slot before binding", boundDefi, zero);
  } else {
    requireAddress("Timelock bound MasterCore", boundMaster, master);
    requireAddress("Timelock bound DeFi", boundDefi, defi);
  }

  const evidence = {
    phase,
    network: "testnet",
    authority: {
      timelockAdmin: timelockAdmin.toRawString(),
      masterCoreOwner: masterOwner.toRawString(),
      defiOwner: defiOwner.toRawString(),
      timelockMaster: boundMaster.toRawString(),
      timelockDefi: boundDefi.toRawString(),
      minDelaySeconds: minDelay.toString(),
    },
    result: "PASS",
  };
  console.log(JSON.stringify(evidence, null, 2));
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(
      summary,
      `## Timelock authority graph (${phase})\n\n` +
        `- Timelock admin: \`${timelockAdmin.toRawString()}\`\n` +
        `- MasterCore owner: \`${masterOwner.toRawString()}\`\n` +
        `- DeFi owner: \`${defiOwner.toRawString()}\`\n` +
        `- Timelock targets: Master \`${boundMaster.toRawString()}\`, ` +
        `DeFi \`${boundDefi.toRawString()}\`\n` +
        `- Minimum delay: ${minDelay}s\n\n**Result: PASS**\n`,
    );
  }
}

main().catch((error: unknown) => {
  console.error(`[authority-graph] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
