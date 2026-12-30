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
const verifyIdx = process.argv.indexOf("--verify");
const verifyTarget =
  verifyIdx === -1 ? null : (process.argv[verifyIdx + 1] ?? "docs/release-manifest.json");
// Entries that must never be published: dotfiles with secrets and obvious key material.
const FORBIDDEN_ENTRY =
  /(^|\/)\.env(?!\.example)|mnemonic|privkey|private[-_]?key|seed[-_]?phrase/i;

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

async function verifyManifest(target: string): Promise<{ ok: boolean; problems: string[] }> {
  const problems: string[] = [];
  const rel = relative(root, resolve(root, target)).replaceAll("\\", "/");
  let raw: string;
  try {
    raw = await readFile(resolve(root, target), "utf8");
  } catch {
    return { ok: false, problems: [`manifest not found: ${rel}`] };
  }
  let parsed: Manifest;
  try {
    parsed = JSON.parse(raw) as Manifest;
  } catch {
    return { ok: false, problems: [`manifest is not valid JSON: ${rel}`] };
  }
  if (parsed.kind !== "quasar-release-manifest" || parsed.schemaVersion !== 1)
    problems.push("unexpected manifest kind or schemaVersion");
  const { manifestSha256, ...body } = parsed;
  const expected = createHash("sha256")
    .update(`${JSON.stringify(body, null, 2)}\n`)
    .digest("hex");
  if (manifestSha256 !== expected)
    problems.push("manifestSha256 does not match the canonical manifest body");
  const pin = process.env.GITHUB_SHA ?? "";
  if (pin && parsed.commit && parsed.commit !== pin)
    problems.push(`commit pin ${parsed.commit} does not match GITHUB_SHA ${pin}`);
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
  if (entries.length === 0) problems.push("manifest records no entries");
  for (const entry of entries) {
    if (FORBIDDEN_ENTRY.test(entry.file))
      problems.push(`forbidden entry in manifest: ${entry.file}`);
    try {
      const { hash, bytes } = await sha256File(join(root, entry.file));
      if (hash !== entry.sha256) problems.push(`sha256 mismatch: ${entry.file}`);
      if (bytes !== entry.bytes) problems.push(`size mismatch: ${entry.file}`);
    } catch {
      problems.push(`missing artifact: ${entry.file}`);
    }
  }
  // Only enforced where a canonical Tolk build exists (CI after the artifact
  // download step). A bare checkout has nothing to record and must not be
  // reported as an integrity failure.
  if (
    process.env.MANIFEST_REQUIRE_BUILD === "1" &&
    !entries.some((entry) => entry.file.startsWith("tolk/build/synchronized/"))
  )
    problems.push("no canonical Tolk build artifacts recorded in the manifest");
  return { ok: problems.length === 0, problems };
}

async function main() {
  if (verifyTarget) {
    const result = await verifyManifest(verifyTarget);
    if (!result.ok) {
      for (const problem of result.problems) console.error(`[manifest] FAIL: ${problem}`);
      process.exit(1);
    }
    console.log(`[manifest] verified ${verifyTarget}`);
    return;
  }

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
