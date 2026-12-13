// Regression gate for the shared control-message opcodes.
//
// SweepTon/BuybackTon are accepted by both QuasarDeFi and QuasarMaster, so they
// must be declared exactly once (in QuasarCommon.tolk) and must carry the same
// reviewed opcode in every published ABI snapshot. A local re-declaration in one
// contract would silently give the same message name two different prefixes and
// break cross-contract sweep/buyback dispatch.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contracts = join(root, "tolk", "contracts");
const abiDir = join(root, "docs", "abi");

const SHARED = [
  ["SweepTon", "0x871208ba"],
  ["BuybackTon", "0x2c7e91a4"],
];

const read = (name) => readFileSync(join(contracts, name), "utf8");
const declarationCount = (source, name) =>
  [...source.matchAll(new RegExp(`^struct \\(0x[0-9a-f]{8}\\) ${name} \\{`, "gm"))].length;

test("shared control messages are declared once, in QuasarCommon", () => {
  const common = read("QuasarCommon.tolk");
  for (const [name, opcode] of SHARED) {
    assert.equal(
      declarationCount(common, name),
      1,
      `${name} must be declared exactly once in QuasarCommon.tolk`,
    );
    assert.match(
      common,
      new RegExp(`^struct \\(${opcode}\\) ${name} \\{`, "m"),
      `${name} must keep the reviewed opcode ${opcode}`,
    );
    for (const contract of ["QuasarDeFi.tolk", "QuasarMaster.tolk"]) {
      assert.equal(
        declarationCount(read(contract), name),
        0,
        `${contract} must import ${name} from QuasarCommon instead of redeclaring it`,
      );
      assert.match(
        read(contract),
        /^import "QuasarCommon"$/m,
        `${contract} must import QuasarCommon`,
      );
    }
  }
});

test("every ABI snapshot agrees on the shared opcodes", () => {
  for (const file of ["quasar-defi.json", "quasar-master.json"]) {
    const abi = JSON.parse(readFileSync(join(abiDir, file), "utf8"));
    for (const [name, opcode] of SHARED) {
      const matches = (abi.messages ?? []).filter((message) => message.name === name);
      if (file === "quasar-defi.json" && name === "BuybackTon") {
        // BuybackTon is emitted by Master and consumed by DeFi via QuasarCommon;
        // DeFi's reviewed ABI lists only the messages it accepts.
        continue;
      }
      assert.equal(matches.length, 1, `${file}: expected exactly one ${name}`);
      assert.equal(matches[0].opcode, opcode, `${file}: ${name} opcode drifted`);
    }
  }
});

test("no ABI snapshot contains a duplicate opcode", () => {
  for (const file of readdirSync(abiDir).filter((name) => name.endsWith(".json"))) {
    const abi = JSON.parse(readFileSync(join(abiDir, file), "utf8"));
    const seen = new Map();
    for (const message of abi.messages ?? []) {
      const previous = seen.get(message.opcode);
      assert.equal(
        previous,
        undefined,
        `${file}: opcode ${message.opcode} is used by both ${previous} and ${message.name}`,
      );
      seen.set(message.opcode, message.name);
    }
  }
});
