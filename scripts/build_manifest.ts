// Reproducible release manifest: SHA-256 over tracked sources + generated artifacts.
// The output manifest is excluded from entries to prevent a self-referential hash.
// Deterministic: sorted entries, no wall-clock timestamps, commit recorded from git.
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname0(), "..");
const outArg = process.argv.includes("--write");
const outputPath = join(root, "docs", "release-manifest.json");

function dirname0(): string {
  return fileURLToPath(new URL(".", import.meta.url));
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".turbo",
  "coverage",
  "website/vendor", // third-party minified bundles, not release artifacts
]);
const INCLUDE_EXT = new Set([
  ".ts",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".tolk",
  ".fc",
  ".py",
  ".json",
  ".yml",
  ".yaml",
  ".toml",
  ".md",
  ".sh",
  ".boc",
]);
const EXTRA_DIRS = ["tolk/build/synchronized"]; // generated ABI/BOC/wrappers
const SELF_MANIFEST = "docs/release-manifest.json";

type Entry = { file: string; sha256: string; bytes: number };
type Manifest = {
  schemaVersion: number;
  kind: "quasar-release-manifest";
  commit: string | null;
  dirty: boolean;
  note: string;
  entries: Entry[];
  manifestSha256: string;
};

async function collect(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    const rel = relative(base, p);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(rel) || SKIP_DIRS.has(relative(root, p))) continue;
      out.push(...(await collect(p, base)));
    } else if (e.isFile()) {
      if (relative(root, p).replaceAll("\\", "/") === SELF_MANIFEST) continue;
      if (!INCLUDE_EXT.has(e.name.slice(e.name.lastIndexOf(".")))) continue;
      out.push(p);
    }
  }
  return out;
}

async function sha256File(p: string): Promise<{ hash: string; bytes: number }> {
  const buf = await readFile(p);
  return { hash: createHash("sha256").update(buf).digest("hex"), bytes: buf.length };
}

function gitCommit(): string | null {
  try {
    return execSync("git rev-parse HEAD", { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}
function gitDirty(): boolean {
  try {
    // the manifest file itself is the output of this run and is excluded, so a
    // manifest committed right after generation is not flagged as dirty
    const s = execSync('git status --porcelain -- . ":(exclude)docs/release-manifest.json"', {
      cwd: root,
      encoding: "utf8",
    });
    return s.trim().length > 0;
  } catch {
    return true;
  }
}

async function main() {
  const dirs = [
    join(root, "scripts"),
    join(root, "tolk", "scripts"),
    join(root, "tolk", "contracts"),
    join(root, "tests"),
    join(root, "docs"),
    join(root, "website"),
    join(root, ".github"),
    root,
  ];
  const seen = new Set<string>();
  const files: string[] = [];
  for (const d of dirs) {
    for (const f of await collect(d)) {
      const rel = relative(root, f);
      if (seen.has(rel)) continue;
      // top-level clutter guard
      if (
        d === root &&
        ![
          "package.json",
          "package-lock.json",
          "tsconfig.json",
          "pyproject.toml",
          "requirements.txt",
        ].includes(rel)
      )
        continue;
      seen.add(rel);
      files.push(f);
    }
  }
  for (const d of EXTRA_DIRS) {
    const p = join(root, d);
    try {
      if ((await stat(p)).isDirectory()) files.push(...(await collect(p)));
    } catch {
      /* absent build */
    }
  }
  const entries: Entry[] = [];
  for (const f of [...new Set(files)].sort()) {
    const { hash, bytes } = await sha256File(f);
    entries.push({ file: relative(root, f).replaceAll("\\", "/"), sha256: hash, bytes });
  }
  const manifest: Omit<Manifest, "manifestSha256"> & { manifestSha256?: string } = {
    schemaVersion: 1,
    kind: "quasar-release-manifest",
    commit: gitCommit(),
    dirty: gitDirty(),
    note: "Reproducible SHA-256 manifest over tracked sources and generated Tolk artifacts. The commit field pins the source commit this manifest describes; the commit adding this file may be exactly one documentation commit ahead. Identifies exact review inputs; it is not a security audit and not a deployment authorization.",
    entries,
  };
  const canonical = JSON.stringify(manifest, null, 2) + "\n";
  const manifestSha256 = createHash("sha256").update(canonical).digest("hex");
  const final = { ...manifest, manifestSha256 };
  const text = JSON.stringify(final, null, 2) + "\n";
  if (outArg) {
    await writeFile(outputPath, text);
    console.log(
      `[manifest] wrote ${relative(root, outputPath)} entries=${entries.length} sha256=${manifestSha256}`,
    );
  } else {
    process.stdout.write(text);
    console.error(`[manifest] entries=${entries.length} sha256=${manifestSha256}`);
  }
  if (final.dirty)
    console.error(
      "[manifest] WARNING: working tree is dirty; manifest is not pinned to a clean commit",
    );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
