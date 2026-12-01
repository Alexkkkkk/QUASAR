// Regression tests for code-scanning alert #24 (js/http-to-file-access):
// LLM responses are untrusted network data and must never reach the
// state-file write sink verbatim.
import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeLlmText } from "../scripts/ai/swarm/learn.mjs";
import { writeState } from "../scripts/ai/swarm/knowledge.mjs";

test("sanitizeLlmText strips control characters and caps length", () => {
  assert.equal(sanitizeLlmText("  hello \u001B[31m world\u0007 "), "hello  world");
  assert.equal(sanitizeLlmText("\u0000\u0008\u000B\u001F\u007Fabc"), "abc");
  // keeps normal newlines/tabs (only C0 minus \t\n\r is stripped)
  assert.equal(sanitizeLlmText("line1\nline2\tok"), "line1\nline2\tok");
  const long = "x".repeat(20_000);
  assert.equal(sanitizeLlmText(long).length, 8_000);
  assert.equal(sanitizeLlmText("x".repeat(9_000), 100).length, 100);
  assert.equal(sanitizeLlmText(""), null);
  assert.equal(sanitizeLlmText(undefined), null);
});

test("writeState rejects path-like or hostile filenames", () => {
  assert.throws(() => writeState("../evil.json", {}), /invalid state filename/);
  assert.throws(() => writeState("sub/dir.json", {}), /invalid state filename/);
  assert.throws(() => writeState(".hidden", {}), /invalid state filename/);
  assert.throws(() => writeState("UPPER.json", {}), /invalid state filename/);
  assert.throws(() => writeState("x".repeat(300) + ".json", {}), /invalid state filename/);
});

test("writeState rejects oversized payloads", () => {
  const huge = "y".repeat(513 * 1024);
  assert.throws(() => writeState("huge.json", huge), /state exceeds size limit/);
});
