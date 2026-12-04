// Use the official pinned generator API, passing large ABIs through files,
// not through execve argv (Linux limits an individual argument to ~128 KiB).
import { readFileSync, writeFileSync, realpathSync, existsSync } from "node:fs";
import { dirname, join, delimiter } from "node:path";
import { createRequire } from "node:module";

const [abiPath, bocPath, outputPath] = process.argv.slice(2);
if (!abiPath || !bocPath || !outputPath || process.argv.length !== 5) {
  throw new Error("Usage: acton_typescript.mjs ABI.json CODE.boc OUTPUT.gen.ts");
}
const executable = (process.env.PATH ?? "")
  .split(delimiter)
  .map((path) => join(path, "tolk-abi-to-typescript"))
  .find(existsSync);
if (!executable)
  throw new Error("Run with npm exec --package=@ton/tolk-abi-to-typescript@0.5.0 -- node ...");
const require = createRequire(realpathSync(executable));
const packageRoot = dirname(dirname(realpathSync(executable)));
const pkg = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
if (pkg.name !== "@ton/tolk-abi-to-typescript" || pkg.version !== "0.5.0") {
  throw new Error("Expected @ton/tolk-abi-to-typescript@0.5.0");
}
const { runCli } = require(realpathSync(executable));
const abi = JSON.parse(readFileSync(abiPath, "utf8"));
abi.code_boc64 = readFileSync(bocPath).toString("base64");
runCli([JSON.stringify(abi), "--out", outputPath]);

// @ton/tolk-abi-to-typescript@0.5.0 emits calls to invokeCustom* for structs
// carrying custom_pack_unpack, but its struct generator does not set the
// has_customPackUnpack template flag. The result is an uncompilable wrapper
// with missing helper functions and no registration API. Keep this narrowly
// scoped compatibility patch here until the upstream package publishes a fix.
const customDeclarations = (abi.declarations ?? []).filter(
  (declaration) => declaration?.custom_pack_unpack,
);
let output = readFileSync(outputPath, "utf8");
const hasCustomCalls =
  output.includes("invokeCustomPackToBuilder<") || output.includes("invokeCustomUnpackFromSlice<");
if (customDeclarations.length > 0 && hasCustomCalls) {
  const helperRuntime = `
// Compatibility runtime for custom Tolk serializers (generator 0.5.0).
type CustomPackToBuilderFn<T> = (self: T, b: c.Builder) => void;
type CustomUnpackFromSliceFn<T> = (s: c.Slice) => T;
const customSerializersRegistry: Map<
  string,
  [CustomPackToBuilderFn<any> | null, CustomUnpackFromSliceFn<any> | null]
> = new Map();

function ensureCustomSerializerRegistered(typeName: string): void {
  if (!customSerializersRegistry.has(typeName)) {
    throw new Error(
      "Custom serializer for '" + typeName + "' was not registered. Register callbacks with Contract.registerCustomPackUnpack(), or use the canonical Tolk/Acton storage serializer.",
    );
  }
}

function invokeCustomPackToBuilder<T>(typeName: string, self: T, b: c.Builder): void {
  ensureCustomSerializerRegistered(typeName);
  const pack = customSerializersRegistry.get(typeName)?.[0];
  if (!pack) throw new Error("Custom pack serializer for '" + typeName + "' is missing");
  pack(self, b);
}

function invokeCustomUnpackFromSlice<T>(typeName: string, s: c.Slice): T {
  ensureCustomSerializerRegistered(typeName);
  const unpack = customSerializersRegistry.get(typeName)?.[1];
  if (!unpack) throw new Error("Custom unpack serializer for '" + typeName + "' is missing");
  return unpack(s);
}
`;

  const classMatch = /\nexport class ([A-Za-z_$][\w$]*) implements c\.Contract \{/m.exec(output);
  if (!classMatch) throw new Error("Generated custom wrapper class could not be located");
  if (!output.includes("function invokeCustomPackToBuilder")) {
    output = output.replace(
      classMatch[0],
      `${helperRuntime}\nexport class ${classMatch[1]} implements c.Contract {`,
    );
  }
  if (!output.includes("static registerCustomPackUnpack")) {
    const classStart = new RegExp(
      `(\\nexport class ${classMatch[1]} implements c\\.Contract \\{\\n)`,
    );
    const registration = `
  static registerCustomPackUnpack<T>(
    typeName: string,
    packToBuilderFn: CustomPackToBuilderFn<T> | null,
    unpackFromSliceFn: CustomUnpackFromSliceFn<T> | null,
  ): void {
    if (customSerializersRegistry.has(typeName)) {
      throw new Error("Custom pack/unpack for '" + typeName + "' already registered");
    }
    customSerializersRegistry.set(typeName, [packToBuilderFn, unpackFromSliceFn]);
  }
`;
    if (!classStart.test(output))
      throw new Error("Generated wrapper registration point could not be located");
    output = output.replace(classStart, `$1${registration}`);
  }
  writeFileSync(outputPath, output);
}
if (!output.endsWith("\n")) writeFileSync(outputPath, output + "\n");
