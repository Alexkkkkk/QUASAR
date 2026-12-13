import { readFile } from "node:fs/promises";
import { Address, Cell, beginCell } from "@ton/core";

type JsonRpcResponse = {
  ok?: boolean;
  result?: {
    stack?: unknown[];
    exit_code?: number;
  };
  error?: { message?: string };
};

type DeploymentMetadata = {
  network?: string;
  contracts?: { master?: { address?: string; name?: string; ownerAddress?: string } };
};

const defaultRpc = "https://testnet.toncenter.com/api/v2/jsonRPC";
const root = new URL("..", import.meta.url);

function stackValue(item: unknown): unknown {
  if (!Array.isArray(item) || item.length < 2) throw new Error("Unexpected getter stack item");
  return item[1];
}

function stackNumber(item: unknown): bigint {
  const value = stackValue(item);
  if (typeof value !== "string" || !/^[-+]?0x[0-9a-f]+$/i.test(value)) {
    throw new Error(`Expected numeric stack value, got ${JSON.stringify(value)}`);
  }
  if (value.startsWith("-0x")) return -BigInt(`0x${value.slice(3)}`);
  if (value.startsWith("+0x")) return BigInt(`0x${value.slice(3)}`);
  return BigInt(value);
}

function stackCell(item: unknown): Cell {
  const value = stackValue(item);
  if (!value || typeof value !== "object" || !("bytes" in value)) {
    throw new Error("Expected cell stack value");
  }
  return Cell.fromBase64(String((value as { bytes: string }).bytes));
}

async function rpc(rpcUrl: string, address: string, method: string, stack: unknown[] = []) {
  let response: Response | undefined;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "runGetMethod",
        params: { address, method, stack },
      }),
    });
    if (response.status !== 429 || attempt === 4) break;
    await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
  }
  if (!response || !response.ok) throw new Error(`TON RPC HTTP ${response?.status ?? "unknown"}`);
  const payload = (await response.json()) as JsonRpcResponse;
  if (!payload.ok || !payload.result || payload.result.exit_code !== 0) {
    throw new Error(`${method} failed: ${payload.error?.message ?? JSON.stringify(payload)}`);
  }
  return payload.result.stack ?? [];
}

async function loadMetadata(): Promise<DeploymentMetadata> {
  const url = new URL("website/deployment.json", root);
  return JSON.parse(await readFile(url, "utf8")) as DeploymentMetadata;
}

async function main() {
  const metadata = await loadMetadata();
  const address = process.env.TESTNET_MASTER_ADDRESS ?? metadata.contracts?.master?.address;
  const owner = process.env.TESTNET_OWNER_ADDRESS ?? metadata.contracts?.master?.ownerAddress;
  const rpcUrl = process.env.TESTNET_RPC_URL ?? defaultRpc;
  if (metadata.network !== "testnet")
    throw new Error("website/deployment.json must target testnet");
  if (!address) throw new Error("No testnet master address configured");
  if (!owner) {
    throw new Error("TESTNET_OWNER_ADDRESS is required to verify get_wallet_address");
  }

  const master = Address.parse(address).toString({ testOnly: true });
  const ownerAddress = Address.parse(owner);
  const jettonData = await rpc(rpcUrl, master, "get_jetton_data");
  const maxSupply = await rpc(rpcUrl, master, "get_max_supply");
  const ownerCell = beginCell().storeAddress(ownerAddress).endCell().toBoc().toString("base64");
  const wallet = await rpc(rpcUrl, master, "get_wallet_address", [["slice", { bytes: ownerCell }]]);

  const totalSupply = stackNumber(jettonData[0]);
  const mintable = stackNumber(jettonData[1]) !== 0n;
  const admin = stackCell(jettonData[2]).beginParse().loadAddress();
  const max = stackNumber(maxSupply[0]);
  const derivedWallet = stackCell(wallet[0]).beginParse().loadAddress();

  if (admin.equals(ownerAddress) === false) {
    throw new Error(
      `get_jetton_data admin mismatch: ${admin.toRawString()} != ${ownerAddress.toRawString()}`,
    );
  }
  if (max <= 0n) throw new Error(`get_max_supply must be positive, got ${max}`);
  if (derivedWallet.workChain !== 0) throw new Error("Derived wallet is not in workchain 0");

  if (totalSupply < 0n || totalSupply > max) {
    throw new Error(`totalSupply must be within [0, ${max}], got ${totalSupply}`);
  }
  const expectedSupply = process.env.EXPECTED_TESTNET_TOTAL_SUPPLY;
  if (expectedSupply !== undefined) {
    if (!/^[0-9]+$/.test(expectedSupply)) {
      throw new Error("EXPECTED_TESTNET_TOTAL_SUPPLY must be a non-negative integer");
    }
    if (totalSupply !== BigInt(expectedSupply)) {
      throw new Error(`totalSupply: expected ${expectedSupply}, got ${totalSupply}`);
    }
  }
  console.log(
    JSON.stringify(
      {
        network: "testnet",
        master: master,
        getters: {
          get_jetton_data: {
            totalSupply: totalSupply.toString(),
            mintable,
            admin: admin.toRawString(),
          },
          get_max_supply: max.toString(),
          get_wallet_address: derivedWallet.toRawString(),
        },
        result: "PASS",
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  console.error(`[testnet-smoke] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
