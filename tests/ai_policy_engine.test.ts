import assert from "node:assert/strict";
import test from "node:test";
import { AI_POLICY_VERSION, evaluateAiPolicy, type AiPolicyInput } from "../scripts/ai_policy_engine.js";

const NOW = 1_800_000_000;
function makeInput(overrides: Partial<AiPolicyInput> = {}): AiPolicyInput {
  return {
    decision: { action: "hold", riskScore: 15, confidence: 0.91, rationale: "Signals are within configured bounds." },
    nowUnixSeconds: NOW, ttlSeconds: 600, queryId: 7n, nonce: 8n, previousNonce: 7n,
    autonomyEnabled: false, currentBurnShare: 40, ...overrides,
  };
}

test("authorizes a bounded signed heartbeat", () => {
  const result = evaluateAiPolicy(makeInput());
  assert.equal(result.status, "authorized");
  if (result.status !== "authorized") return;
  assert.equal(result.policyVersion, AI_POLICY_VERSION);
  assert.equal(result.signedArgs.action, "heartbeat");
  assert.equal(result.signedArgs.value, 0);
  assert.equal(result.signedArgs.validUntil, NOW + 600);
  assert.ok(result.signedArgs.payloadHash && result.signedArgs.payloadHash > 0n);
});

test("authorizes only a bounded rebalance when full autonomy is enabled", () => {
  const result = evaluateAiPolicy(makeInput({
    autonomyEnabled: true,
    decision: { action: "rebalance", riskScore: 65, confidence: 0.95, rationale: "Elevated risk." },
  }));
  assert.equal(result.status, "authorized");
  if (result.status === "authorized") {
    assert.equal(result.signedArgs.action, "setBurnShare");
    assert.equal(result.signedArgs.value, 45);
  }
});

test("rejects rebalance when autonomy is disabled or snapshot is outside allowed bounds", () => {
  const decision = { action: "rebalance" as const, riskScore: 65, confidence: 0.95, rationale: "Elevated risk." };
  const disabled = evaluateAiPolicy(makeInput({ decision }));
  assert.equal(disabled.status, "denied");
  if (disabled.status === "denied") assert.equal(disabled.code, "autonomy-disabled");
  for (const currentBurnShare of [undefined, 9, 90, 101]) {
    const result = evaluateAiPolicy(makeInput({ autonomyEnabled: true, currentBurnShare, decision }));
    assert.equal(result.status, "denied");
    if (result.status === "denied") assert.equal(result.code, "invalid-parameter-snapshot");
  }
});

test("authorizes emergency pause only above risk and confidence thresholds", () => {
  const ok = evaluateAiPolicy(makeInput({ decision: { action: "pause", riskScore: 90, confidence: 0.95, rationale: "Critical risk." } }));
  assert.equal(ok.status, "authorized");
  if (ok.status === "authorized") { assert.equal(ok.signedArgs.action, "pause"); assert.equal(ok.signedArgs.value, 1); }
  const lowRisk = evaluateAiPolicy(makeInput({ decision: { action: "pause", riskScore: 84, confidence: 0.99, rationale: "Not critical." } }));
  assert.equal(lowRisk.status, "denied");
  const lowConfidence = evaluateAiPolicy(makeInput({ decision: { action: "pause", riskScore: 95, confidence: 0.89, rationale: "Uncertain." } }));
  assert.equal(lowConfidence.status, "denied");
});

test("buyback and distribution remain human-approved", () => {
  for (const action of ["buyback", "distribute"] as const) {
    const result = evaluateAiPolicy(makeInput({ decision: { action, riskScore: 95, confidence: 0.99, rationale: "proposal" } }));
    assert.equal(result.status, "denied");
    if (result.status === "denied") assert.equal(result.code, "human-review-required");
  }
});

test("rejects invalid TTL, nonce, low confidence and uint32 overflow", () => {
  for (const ttlSeconds of [0, -1, 901, 1.5]) assert.equal(evaluateAiPolicy(makeInput({ ttlSeconds })).status, "denied");
  for (const nonce of [7n, 0n, (1n << 64n)]) assert.equal(evaluateAiPolicy(makeInput({ nonce })).status, "denied");
  assert.equal(evaluateAiPolicy(makeInput({ decision: { action: "hold", riskScore: 1, confidence: 0.69, rationale: "uncertain" } })).status, "denied");
  assert.equal(evaluateAiPolicy(makeInput({ nowUnixSeconds: 0xffff_ffff - 10, ttlSeconds: 20 })).status, "denied");
});

test("rejects stale or incomplete telemetry", () => {
  const result = evaluateAiPolicy(makeInput({ decision: {
    action: "hold", riskScore: 10, confidence: 0.99, rationale: "stale",
    signalAnalysis: { status: "stale", latestTimestampMs: NOW * 1000 - 600_000 } as never,
  } }));
  assert.equal(result.status, "denied");
  if (result.status === "denied") assert.equal(result.code, "stale-or-incomplete-evidence");
});
