import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Cell } from "@ton/core";

function usage() {
  console.error(
    "Usage: node scripts/ton_code_hash.mjs <code.boc>\n       node scripts/ton_code_hash.mjs --toncenter-json <address-information.json>",
  );
  process.exitCode = 2;
}

function decodeBase64(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) {
    throw new Error("Toncenter code field is not valid standard base64");
  }
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) {
    throw new Error("Toncenter code field is not canonical base64");
  }
  return bytes;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 && args.length !== 2) return usage();

  const toncenterJson = args[0] === "--toncenter-json";
  if ((toncenterJson && args.length !== 2) || (!toncenterJson && args.length !== 1)) return usage();

  let boc;
  let source;
  if (toncenterJson) {
    source = args[1];
    const document = JSON.parse(await readFile(source, "utf8"));
    const info = document.result ?? document;
    if (typeof info.code !== "string" || info.code.length === 0)
      throw new Error("Toncenter response has no non-empty result.code field");
    boc = decodeBase64(info.code);
  } else {
    source = args[0];
    boc = await readFile(source);
  }

  const roots = Cell.fromBoc(boc);
  if (roots.length !== 1)
    throw new Error(`Expected a BOC with exactly one root cell; received ${roots.length}`);

  console.log(
    JSON.stringify(
      {
        source,
        bocSha256: createHash("sha256").update(boc).digest("hex"),
        cellRepresentationHash: roots[0].hash().toString("hex"),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
