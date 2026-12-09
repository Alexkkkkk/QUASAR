// Regression tests for the pinned wrapper generator shim (generator 0.5.0).
//
// The Acton ABI is published in two layouts: an older one with a top-level
// `declarations` array and the v4 snapshot with a `types` map. Custom
// pack/unpack types must be detected in both, and a wrapper that needs the
// compatibility runtime must never be published without it.
import assert from "node:assert/strict";
import test from "node:test";

import {
  customSerializedTypeNames,
  patchCustomSerializers,
} from "../scripts/acton_custom_packunpack.mjs";

const generatorOutput = (contract) => `// AUTO-GENERATED, do not edit
import * as c from '@ton/core';

export const SweepTon = {
    PREFIX: 0x871208ba,
    pack(src) {
        return c.beginCell().storeUint(SweepTon.PREFIX, 32).storeCoins(src.amount).endCell();
    }
}

function storeStorage(self, b) {
    b.storeUint(1, 1);
    invokeCustomPackToBuilder<StakeInfo>('StakeInfo', self.stake, b);
}

function loadStorage(s) {
    return invokeCustomUnpackFromSlice<StakeInfo>('StakeInfo', s);
}

export class ${contract} implements c.Contract {
    static CodeCell = c.Cell.fromBase64('te6ccgEBAQEAAgAAAA==');
    readonly address: c.Address
    readonly init: { code: c.Cell, data: c.Cell } | undefined
}
`;

test("custom types are detected in the legacy declarations layout", () => {
  const abi = {
    declarations: [
      { kind: "struct", name: "StakeInfo", custom_pack_unpack: { pack_to_builder: true } },
      { kind: "struct", name: "PlainInfo" },
    ],
  };
  assert.deepEqual(customSerializedTypeNames(abi), ["StakeInfo"]);
});

test("custom types are detected in the v4 types map layout", () => {
  const abi = {
    schemaVersion: 4,
    types: {
      StakeInfo: { custom_pack_unpack: { pack_to_builder: true, unpack_from_slice: true } },
      PlainInfo: { fields: [] },
    },
  };
  assert.deepEqual(customSerializedTypeNames(abi), ["StakeInfo"]);
});

test("an ABI without custom types yields no names and never throws", () => {
  assert.deepEqual(customSerializedTypeNames({ messages: [] }), []);
  assert.deepEqual(customSerializedTypeNames({}), []);
  assert.deepEqual(customSerializedTypeNames(null), []);
});

test("a declaration with custom_pack_unpack but no name fails closed", () => {
  assert.throws(
    () => customSerializedTypeNames({ declarations: [{ custom_pack_unpack: {} }] }),
    /custom_pack_unpack has no name/,
  );
});

test("the shim injects the runtime and registration API once", () => {
  const patched = patchCustomSerializers(generatorOutput("QuasarMaster"), ["StakeInfo"]);
  assert.match(patched, /function invokeCustomPackToBuilder/);
  assert.match(patched, /function invokeCustomUnpackFromSlice/);
  assert.match(patched, /static registerCustomPackUnpack/);
  assert.equal(
    patched.indexOf("function invokeCustomPackToBuilder"),
    patched.lastIndexOf("function invokeCustomPackToBuilder"),
  );
  assert.equal(
    patched.indexOf("static registerCustomPackUnpack"),
    patched.lastIndexOf("static registerCustomPackUnpack"),
  );
  assert.ok(patched.includes("export const SweepTon = {"), "message serializers must be preserved");
});

test("patching is idempotent", () => {
  const once = patchCustomSerializers(generatorOutput("QuasarMaster"), ["StakeInfo"]);
  const twice = patchCustomSerializers(once, ["StakeInfo"]);
  assert.equal(twice, once);
});

test("wrappers without custom calls are returned untouched", () => {
  const source = "export class QuasarDeFi implements c.Contract {\n}\n";
  assert.equal(patchCustomSerializers(source, []), source);
  assert.equal(patchCustomSerializers(source, ["StakeInfo"]), source);
});

test("a wrapper needing the runtime without a declared custom type fails closed", () => {
  assert.throws(
    () => patchCustomSerializers(generatorOutput("QuasarMaster"), []),
    /declares no custom_pack_unpack type/,
  );
});

test("a wrapper without the class anchor fails closed", () => {
  const source = "function x() { invokeCustomPackToBuilder<A>('A', 1, 2); }\n";
  assert.throws(() => patchCustomSerializers(source, ["A"]), /wrapper class could not be located/);
});
