// Compatibility shim for @ton/tolk-abi-to-typescript@0.5.0.
//
// The generator emits calls to invokeCustomPackToBuilder / invokeCustomUnpackFromSlice
// for structs carrying custom_pack_unpack, but its struct generator does not always set
// the has_customPackUnpack template flag, so the wrapper can come out uncompilable
// (missing helpers, no registration API). This module keeps the narrow patch, and makes
// detection independent of the Acton ABI schema generation:
//   * schema with a top-level `declarations` array  -> custom_pack_unpack per declaration
//   * schema with a `types` map (v4 style)          -> custom_pack_unpack per named type
// If a wrapper needs the runtime but the ABI declares no custom type, generation fails
// closed instead of silently writing an uncompilable file.

const HELPER_RUNTIME = `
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

/**
 * Names of ABI types that declare custom_pack_unpack, in stable order.
 * Accepts both Acton ABI layouts: `declarations: [{ name, custom_pack_unpack }]`
 * and `types: { Name: { custom_pack_unpack } }`.
 */
export function customSerializedTypeNames(abi) {
  const names = new Set();
  const declarations = Array.isArray(abi?.declarations) ? abi.declarations : [];
  for (const declaration of declarations) {
    if (!declaration?.custom_pack_unpack) continue;
    if (typeof declaration.name !== "string" || declaration.name.length === 0) {
      throw new Error("ABI declaration with custom_pack_unpack has no name");
    }
    names.add(declaration.name);
  }
  const types = abi?.types;
  if (types && typeof types === "object" && !Array.isArray(types)) {
    for (const [name, type] of Object.entries(types)) {
      if (type?.custom_pack_unpack) names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * Apply the custom pack/unpack compatibility patch to a generated wrapper.
 * Returns the (possibly unchanged) wrapper source; throws when the wrapper needs the
 * runtime but the ABI declares no custom type, or the patch anchors are missing.
 */
export function patchCustomSerializers(output, typeNames) {
  const hasCustomCalls =
    output.includes("invokeCustomPackToBuilder<") ||
    output.includes("invokeCustomUnpackFromSlice<");
  if (!hasCustomCalls) return output;
  if (!Array.isArray(typeNames) || typeNames.length === 0) {
    throw new Error(
      "Generated wrapper calls custom serializers, but the ABI declares no custom_pack_unpack type; " +
        "refusing to publish an uncompilable wrapper (unexpected Acton ABI schema?)",
    );
  }
  const classMatch = /\nexport class ([A-Za-z_$][\w$]*) implements c\.Contract \{/m.exec(output);
  if (!classMatch) throw new Error("Generated custom wrapper class could not be located");

  let patched = output;
  if (!patched.includes("function invokeCustomPackToBuilder")) {
    patched = patched.replace(
      classMatch[0],
      `${HELPER_RUNTIME}\nexport class ${classMatch[1]} implements c.Contract {`,
    );
  }
  if (!patched.includes("static registerCustomPackUnpack")) {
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
    if (!classStart.test(patched))
      throw new Error("Generated wrapper registration point could not be located");
    patched = patched.replace(classStart, `$1${registration}`);
  }
  return patched;
}
