import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_POLICY_VERSION,
  evaluateAiPolicy,
  type AiPolicyInput,
} from "../scripts/ai_policy_engine.js";

const NOW = 1_800_000_000;

function makeInput(overrides: Partial<AiPolicyInput> = {}): AiPolicyInput {
  return {
    decision: {
      action: "hold",
      riskScore: 15,
      confidence: 0.91,
      rationale: "Signals are within configured bounds.",
    },
    nowUnixSeconds: NOW,
    ttlSeconds: 600,
    queryId: 7n,
    nonce: 8n,
    previousNonce: 7n,
    ...overrides,
  };
}

test("AI policy authorizes only a bounded signed heartbeat", () => {
  const result = evaluateAiPolicy(makeInput());
  assert.equal(result.status, "authorized");
  if (result.status !== "authorized") return;
  assert.equal(result.policyVersion, AI_POLICY_VERSION);
  assert.equal(result.signedArgs.action, "heartbeat");
  assert.equal(result.signedArgs.value, 0);
  assert.equal(result.signedArgs.validUntil, NOW + 600);
  assert.ok(result.signedArgs.payloadHash && result.signedArgs.payloadHash > 0n);
});

test("AI policy denies state-changing model recommendations", () => {
  for (const action of ["buyback", "distribute", "pause"] as const) {
    const result = evaluateAiPolicy(makeInput({
      decision: { action, riskScore: 10, confidence: 0.99, rationale: "model proposal" },
    }));
    assert.equal(result.status, "denied");
    if (result.status === "denied") assert.equal(result.code, "human-review-required");
  }
});

test("AI policy rejects TTL outside the contract window", () => {
  for (const ttlSeconds of [0, -1, 901, 1.5]) {
    const result = evaluateAiPolicy(makeInput({ ttlSeconds }));
    assert.equal(result.status, "denied");
    if (result.status === "denied") assert.equal(result.code, "invalid-ttl");
  }
});

test("AI policy rejects reused and out-of-range nonces", () => {
  for (const nonce of [7n, 0n, (1n << 64n)]) {
    const result = evaluateAiPolicy(makeInput({ nonce }));
    assert.equal(result.status, "denied");
    if (result.status === "denied") assert.equal(result.code, "invalid-nonce");
  }
});

test("AI policy rejects low-confidence heartbeat recommendations", () => {
  const result = evaluateAiPolicy(makeInput({
    decision: { action: "hold", riskScore: 10, confidence: 0.69, rationale: "uncertain" },
  }));
  assert.equal(result.status, "denied");
  if (result.status === "denied") assert.equal(result.code, "low-confidence");
});

test("AI policy rejects a timestamp that overflows the on-chain uint32", () => {
  const result = evaluateAiPolicy(makeInput({ nowUnixSeconds: 0xffff_ffff - 10, ttlSeconds: 20 }));
  assert.equal(result.status, "denied");
  if (result.status === "denied") assert.equal(result.code, "invalid-clock");
});
