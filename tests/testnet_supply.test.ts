import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { format, resolveConfig } from "prettier";
import {
  assertTestnetSupplyMatchesDeployment,
  expectedTestnetSupply,
} from "../scripts/lib/testnet_supply.js";

test("deployment supply parsing is exact", () => {
  const whole = expectedTestnetSupply({ totalSupply: 2, decimals: 9 });
  const fractional = expectedTestnetSupply({
    totalSupply: "2.125",
    decimals: 9,
  });
  const sixDecimals = expectedTestnetSupply({
    totalSupply: "12.000001",
    decimals: 6,
  });

  assert.equal(whole, 2_000_000_000n);
  assert.equal(fractional, 2_125_000_000n);
  assert.equal(sixDecimals, 12_000_001n);
});

test("smoke rejects supply that differs from deployment metadata", () => {
  const metadata = { totalSupply: 2, decimals: 9 };
  const expected = assertTestnetSupplyMatchesDeployment(
    2_000_000_000n,
    metadata,
  );
  const mismatch = () =>
    assertTestnetSupplyMatchesDeployment(1_999_999_999n, metadata);

  assert.equal(expected, 2_000_000_000n);
  assert.throws(mismatch, /deployment metadata expects 2000000000 raw units/);
});

test("explicit expected supply cannot override deployment metadata", () => {
  const metadata = { totalSupply: "2", decimals: 9 };
  const expected = assertTestnetSupplyMatchesDeployment(
    2_000_000_000n,
    metadata,
    "2000000000",
  );
  const mismatch = () =>
    assertTestnetSupplyMatchesDeployment(
      2_000_000_000n,
      metadata,
      "1999999999",
    );

  assert.equal(expected, 2_000_000_000n);
  assert.throws(mismatch, /disagrees with deployment metadata/);
});

test("invalid deployment supply metadata fails closed", () => {
  const tooPrecise = () =>
    expectedTestnetSupply({ totalSupply: "2.0000000001", decimals: 9 });
  const negative = () =>
    expectedTestnetSupply({ totalSupply: "-2", decimals: 9 });
  const exponent = () =>
    expectedTestnetSupply({ totalSupply: "2e0", decimals: 9 });
  const missingDecimals = () => expectedTestnetSupply({ totalSupply: 2 });
  const missingSupply = () => expectedTestnetSupply({ decimals: 9 });
  const unsafeNumber = () =>
    expectedTestnetSupply({ totalSupply: 2.5, decimals: 9 });

  assert.throws(tooPrecise, /more than 9 decimal places/);
  assert.throws(negative, /non-negative decimal amount/);
  assert.throws(exponent, /non-negative decimal amount/);
  assert.throws(missingDecimals, /decimals must be an integer/);
  assert.throws(missingSupply, /totalSupply is required/);
  assert.throws(unsafeNumber, /safe integer/);
});

test("temporary Prettier diagnostic", async () => {
  const path = "tests/testnet_supply.test.ts";
  const source = await readFile(new URL("./testnet_supply.test.ts", import.meta.url), "utf8");
  const options = await resolveConfig(path);
  const formatted = await format(source, { ...options, filepath: path });
  assert.fail(formatted);
});
