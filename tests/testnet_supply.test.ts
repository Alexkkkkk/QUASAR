import assert from "node:assert/strict";
import test from "node:test";
import {
  assertTestnetSupplyMatchesDeployment,
  expectedTestnetSupply,
} from "../scripts/lib/testnet_supply.js";

test(
  "deployment supply is converted to raw units without floating-point arithmetic",
  () => {
    assert.equal(
      expectedTestnetSupply({ totalSupply: 2, decimals: 9 }),
      2_000_000_000n,
    );
    assert.equal(
      expectedTestnetSupply({ totalSupply: "2.125", decimals: 9 }),
      2_125_000_000n,
    );
    assert.equal(
      expectedTestnetSupply({ totalSupply: "12.000001", decimals: 6 }),
      12_000_001n,
    );
  },
);

test(
  "testnet smoke requires live supply to match the published deployment amount",
  () => {
    assert.equal(
      assertTestnetSupplyMatchesDeployment(2_000_000_000n, {
        totalSupply: 2,
        decimals: 9,
      }),
      2_000_000_000n,
    );
    assert.throws(
      () =>
        assertTestnetSupplyMatchesDeployment(1_999_999_999n, {
          totalSupply: 2,
          decimals: 9,
        }),
      /deployment metadata expects 2000000000 raw units/,
    );
  },
);

test(
  "explicit expected supply is an additional assertion, not an override",
  () => {
    assert.equal(
      assertTestnetSupplyMatchesDeployment(
        2_000_000_000n,
        { totalSupply: "2", decimals: 9 },
        "2000000000",
      ),
      2_000_000_000n,
    );
    assert.throws(
      () =>
        assertTestnetSupplyMatchesDeployment(
          2_000_000_000n,
          { totalSupply: "2", decimals: 9 },
          "1999999999",
        ),
      /disagrees with deployment metadata/,
    );
  },
);

test("invalid or imprecise published supply metadata fails closed", () => {
  assert.throws(
    () => expectedTestnetSupply({ totalSupply: "2.0000000001", decimals: 9 }),
    /more than 9 decimal places/,
  );
  assert.throws(
    () => expectedTestnetSupply({ totalSupply: "-2", decimals: 9 }),
    /non-negative decimal amount/,
  );
  assert.throws(
    () => expectedTestnetSupply({ totalSupply: "2e0", decimals: 9 }),
    /non-negative decimal amount/,
  );
  assert.throws(
    () => expectedTestnetSupply({ totalSupply: 2 }),
    /decimals must be an integer/,
  );
  assert.throws(
    () => expectedTestnetSupply({ decimals: 9 }),
    /totalSupply is required/,
  );
  assert.throws(
    () => expectedTestnetSupply({ totalSupply: 2.5, decimals: 9 }),
    /safe integer/,
  );
});
