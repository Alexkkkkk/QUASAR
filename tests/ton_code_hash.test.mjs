import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beginCell } from "@ton/core";

const script = new URL("../scripts/ton_code_hash.mjs", import.meta.url);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function inTempDir(run) {
  const directory = await mkdtemp(join(tmpdir(), "quasar-code-hash-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function runUtility(...args) {
  return execFileSync(process.execPath, [script.pathname, ...args], { encoding: "utf8" });
}

test("local BOC mode prints serialized-byte SHA-256 and root cell representation hash", async () => {
  await inTempDir(async (directory) => {
    const boc = beginCell().storeUint(0x51, 8).storeStringTail("quasar").endCell().toBoc();
    const path = join(directory, "code.boc");
    await writeFile(path, boc);

    const output = JSON.parse(runUtility(path));
    assert.equal(output.bocSha256, sha256(boc));
    assert.equal(
      output.cellRepresentationHash,
      beginCell().storeUint(0x51, 8).storeStringTail("quasar").endCell().hash().toString("hex"),
    );
    assert.equal(output.source, path);
  });
});

test("Toncenter JSON mode decodes result.code and computes the same root cell hash", async () => {
  await inTempDir(async (directory) => {
    const boc = beginCell().storeUint(0x2a, 8).endCell().toBoc();
    const responsePath = join(directory, "address-information.json");
    await writeFile(responsePath, JSON.stringify({ result: { code: boc.toString("base64") } }));

    const output = JSON.parse(runUtility("--toncenter-json", responsePath));
    assert.equal(output.bocSha256, sha256(boc));
    assert.equal(
      output.cellRepresentationHash,
      beginCell().storeUint(0x2a, 8).endCell().hash().toString("hex"),
    );
  });
});

test("Toncenter JSON mode rejects a missing code field", async () => {
  await inTempDir(async (directory) => {
    const responsePath = join(directory, "empty.json");
    await writeFile(responsePath, JSON.stringify({ result: { state: "active" } }));

    const result = spawnSync(
      process.execPath,
      [script.pathname, "--toncenter-json", responsePath],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no non-empty result\.code field/);
  });
});
