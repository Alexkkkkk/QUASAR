import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { dirname, resolve } from "node:path";

type Manifest = {
  schemaVersion: number;
  kind: string;
  commit: string | null;
  dirty: boolean;
  note: string;
  entries: Array<{ file: string; sha256: string; bytes: number }>;
  manifestSha256: string;
};

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = resolve(repoRoot, "docs/release-manifest.json");

function generateManifest(): Manifest {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/build_manifest.ts"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || "manifest generator failed");
  return JSON.parse(result.stdout) as Manifest;
}

test("release manifest excludes itself and is reproducible without writing", () => {
  const committedManifestBefore = readFileSync(outputPath);
  const first = generateManifest();
  const second = generateManifest();
  const committedManifestAfter = readFileSync(outputPath);

  assert.deepEqual(first, second, "two clean read-only runs must produce identical output");
  assert.equal(
    first.entries.some((entry) => entry.file === "docs/release-manifest.json"),
    false,
    "the output manifest must not hash itself",
  );
  assert.deepEqual(
    committedManifestAfter,
    committedManifestBefore,
    "read-only mode must not write output",
  );

  const { manifestSha256, ...canonicalManifest } = first;
  const expectedHash = createHash("sha256")
    .update(`${JSON.stringify(canonicalManifest, null, 2)}\n`)
    .digest("hex");
  assert.equal(
    manifestSha256,
    expectedHash,
    "manifestSha256 must hash the canonical manifest body",
  );
});
