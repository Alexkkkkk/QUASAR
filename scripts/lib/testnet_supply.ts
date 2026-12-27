export type DeploymentSupplyMetadata = {
  totalSupply?: string | number;
  decimals?: number;
};

function parseDecimalSupply(value: string | number, decimals: number): bigint {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error(
      "numeric deployment totalSupply must be a safe integer; use a decimal string otherwise",
    );
  }
  const text = String(value);
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(text)) {
    throw new Error("deployment totalSupply must be a non-negative decimal amount");
  }
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) {
    throw new Error(`deployment totalSupply has more than ${decimals} decimal places`);
  }
  const scale = 10n ** BigInt(decimals);
  const fractional = fraction.length === 0 ? 0n : BigInt(fraction.padEnd(decimals, "0"));
  return BigInt(whole) * scale + fractional;
}

export function expectedTestnetSupply(metadata: DeploymentSupplyMetadata): bigint {
  const decimals = metadata.decimals;
  if (
    typeof decimals !== "number" ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 18
  ) {
    throw new Error("deployment decimals must be an integer between 0 and 18");
  }
  if (metadata.totalSupply === undefined) {
    throw new Error("deployment totalSupply is required for testnet reconciliation");
  }
  return parseDecimalSupply(metadata.totalSupply, decimals);
}

export function assertTestnetSupplyMatchesDeployment(
  actualSupply: bigint,
  metadata: DeploymentSupplyMetadata,
  explicitExpected?: string,
): bigint {
  const expected = expectedTestnetSupply(metadata);
  if (explicitExpected !== undefined) {
    if (!/^[0-9]+$/.test(explicitExpected)) {
      throw new Error("EXPECTED_TESTNET_TOTAL_SUPPLY must be a non-negative integer");
    }
    if (BigInt(explicitExpected) !== expected) {
      throw new Error(
        `EXPECTED_TESTNET_TOTAL_SUPPLY (${explicitExpected}) disagrees with deployment metadata (${expected})`,
      );
    }
  }
  if (actualSupply !== expected) {
    throw new Error(
      `totalSupply mismatch: deployment metadata expects ${expected} raw units, got ${actualSupply}`,
    );
  }
  return expected;
}
