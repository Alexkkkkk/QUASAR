// Guards the verification-image contract (issue #387): the Docker build
// context must keep the deployment-preflight inputs (website/,
// docs/build-hashes.json, docs/abi/) while machine-local Acton/build state
// stays out, the image must run the FULL deployment preflight at build time
// (not only as its CMD), and CI must explicitly run the built image.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function dockerignorePatterns(): string[] {
  return readFileSync(join(root, ".dockerignore"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

test("docker build context keeps the deployment preflight inputs", () => {
  const patterns = dockerignorePatterns();
  const excluded = patterns.filter((pattern) => !pattern.startsWith("!"));

  for (const required of ["!docs/abi/", "!docs/build-hashes.json"]) {
    // Docker honors the LAST matching pattern, so the negated exceptions
    // must also appear after the docs/* exclusion to take effect.
    assert.ok(
      patterns.includes(required),
      `.dockerignore must keep ${required} in the build context`,
    );
    assert.ok(
      patterns.indexOf(required) > patterns.indexOf("docs/*"),
      `${required} must be negated after docs/* or it stays excluded`,
    );
  }

  assert.ok(
    !excluded.some(
      (pattern) =>
        pattern === "website" ||
        pattern === "website/" ||
        pattern.startsWith("website/"),
    ),
    ".dockerignore must not exclude website/ — security:check, abi:dapp and " +
      "deployment:check read it",
  );

  for (const machineLocal of ["tolk/build", ".acton", "node_modules", ".git"]) {
    assert.ok(
      excluded.includes(machineLocal),
      `.dockerignore must exclude machine-local state: ${machineLocal}`,
    );
  }
});

test(
  "verification image runs the full preflight at build time, not only as CMD",
  () => {
    const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");

    assert.match(
      dockerfile,
      /RUN [^#]*?npm run deployment:preflight/,
      "Dockerfile must execute the full deployment preflight during image build",
    );
    assert.match(
      dockerfile,
      /CMD \["npm", "run", "deployment:preflight"\]/,
      "image CMD must stay on the deployment preflight",
    );
  },
);

test("CI builds and explicitly runs the verification image", () => {
  const ci = readFileSync(
    join(root, ".github", "workflows", "ci.yml"),
    "utf8",
  );
  assert.match(
    ci,
    /docker build(?:x build)?[\s\S]{0,300}?quasar-verification/,
    "CI must build the verification image with Docker or Buildx",
  );
  assert.match(
    ci,
    /docker run --rm quasar-verification/,
    "CI must explicitly run the verification image, not only build it",
  );
});

test(
  "release verifies reviewed hash/preflight parity before republishing hashes",
  () => {
    const release = readFileSync(
      join(root, ".github", "workflows", "release.yml"),
      "utf8",
    );
    assert.match(
      release,
      /npx tsx scripts\/deployment_preflight\.ts/,
      "release must run the full preflight against the reviewed manifest " +
        "before overwriting it",
    );
    assert.match(
      release,
      /reviewed-build-hashes/,
      "release must compare regenerated hashes with the reviewed manifest",
    );
  },
);

test(
  "Pages deploy verifies the tracked self-hosted asset graph before upload",
  () => {
    const pages = readFileSync(
      join(root, ".github", "workflows", "pages-deploy.yml"),
      "utf8",
    );
    const uploadIndex = pages.indexOf("actions/upload-pages-artifact");
    assert.ok(uploadIndex > 0, "pages workflow must upload a Pages artifact");
    const beforeUpload = pages.slice(0, uploadIndex);
    assert.match(
      beforeUpload,
      /website_release_asset\.test\.ts/,
      "pages workflow must verify the tracked self-hosted asset graph before " +
        "upload",
    );
    assert.match(
      beforeUpload,
      /build-tonconnect-bundle\.sh --check/,
      "pages workflow must verify self-hosted bundle provenance before upload",
    );
  },
);

test(
  "deployment preflight derives the reviewed Acton version from the project pin",
  () => {
    const preflight = readFileSync(
      join(root, "scripts", "deployment_preflight.ts"),
      "utf8",
    );
    assert.ok(
      preflight.includes("toolchainToml.split(/^\\[toolchain\\]\\s*$/m)"),
      "preflight must read the [toolchain] section instead of hard-coding an " +
        "old Acton release",
    );
    assert.match(
      preflight,
      /manifest\.toolchain\.acton !== pinnedActon/,
      "preflight must fail closed when reviewed build hashes disagree with the " +
        "active Acton pin",
    );
    assert.match(
      preflight,
      /Tolk\/Acton \$\{pinnedActon\} artifacts/,
      "preflight success output must report the resolved Acton version",
    );
    assert.doesNotMatch(
      preflight,
      /1\.2\.1/,
      "preflight must not retain the obsolete 1.2.1 pin",
    );
  },
);
