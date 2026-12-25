/**
 * QUASAR AI policy engine.
 *
 * Model output is advisory. This module is the deterministic boundary between
 * agent orchestration and the existing TON signed-decision ABI. The only
 * automatically signable action is a heartbeat (no economic/state-control
 * effect). Every state-changing recommendation fails closed for human review.
 */
import { createHash } from "node:crypto";
import {
  MAX_SIGNED_DECISION_TTL_SECONDS,
  type OracleDecision,
  type SignedDecisionArgs,
} from "./ai_oracle.js";

export const AI_POLICY_VERSION = "quasar-ai-policy/v1";
export const AI_POLICY_DEFAULTS = {
  minHeartbeatConfidence: 0.7,
  maxEvidenceAgeMs: 5 * 60_000,
} as const;

export type AiPolicyInput = {
  decision: OracleDecision;
  nowUnixSeconds: number;
  ttlSeconds: number;
  queryId: bigint;
  nonce: bigint;
  previousNonce: bigint;
  source?: {
    provider: string;
    model: string;
    agentId?: string;
  };
};

export type AiPolicyDenialCode =
  | "invalid-clock"
  | "invalid-ttl"
  | "invalid-query-id"
  | "invalid-nonce"
  | "stale-or-incomplete-evidence"
  | "low-confidence"
  | "human-review-required";

export type AiPolicyResult =
  | {
      status: "authorized";
      policyVersion: string;
      evidenceHash: string;
      signedArgs: SignedDecisionArgs;
      explanation: string;
    }
  | {
      status: "denied";
      policyVersion: string;
      code: AiPolicyDenialCode;
      explanation: string;
    };

const U64_MAX = (1n << 64n) - 1n;
const U32_MAX = 0xffff_ffff;

function deny(code: AiPolicyDenialCode, explanation: string): AiPolicyResult {
  return { status: "denied", policyVersion: AI_POLICY_VERSION, code, explanation };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Evaluate an agent recommendation against a deterministic allowlist.
 *
 * "hold" may become a signed heartbeat. "pause", "buyback", and "distribute"
 * are recommendations only and cannot be converted into signed actions here.
 * The model cannot change fee parameters or unpause trading.
 */
export function evaluateAiPolicy(input: AiPolicyInput): AiPolicyResult {
  if (!Number.isInteger(input.nowUnixSeconds) || input.nowUnixSeconds < 0) {
    return deny("invalid-clock", "nowUnixSeconds must be a non-negative integer");
  }
  if (
    !Number.isInteger(input.ttlSeconds) ||
    input.ttlSeconds < 1 ||
    input.ttlSeconds > MAX_SIGNED_DECISION_TTL_SECONDS
  ) {
    return deny(
      "invalid-ttl",
      "ttlSeconds must be an integer from 1 to " + MAX_SIGNED_DECISION_TTL_SECONDS,
    );
  }
  if (input.nowUnixSeconds + input.ttlSeconds > U32_MAX) {
    return deny("invalid-clock", "validUntil would exceed the on-chain uint32 field");
  }
  if (input.queryId < 0n || input.queryId > U64_MAX) {
    return deny("invalid-query-id", "queryId must fit uint64");
  }
  if (
    input.nonce < 0n ||
    input.nonce > U64_MAX ||
    input.previousNonce < 0n ||
    input.previousNonce > U64_MAX ||
    input.nonce <= input.previousNonce
  ) {
    return deny("invalid-nonce", "nonce must fit uint64 and be strictly greater than previousNonce");
  }

  const decision = input.decision;
  if (
    decision.signalAnalysis &&
    (decision.signalAnalysis.status !== "ready" ||
      decision.signalAnalysis.latestTimestampMs === null ||
      input.nowUnixSeconds * 1000 - decision.signalAnalysis.latestTimestampMs >
        AI_POLICY_DEFAULTS.maxEvidenceAgeMs)
  ) {
    return deny(
      "stale-or-incomplete-evidence",
      "telemetry is stale or incomplete; no signed decision may be prepared",
    );
  }

  if (decision.action !== "hold") {
    return deny(
      "human-review-required",
      'AI recommendation "' + decision.action +
        '" is advisory only; state-changing actions require a separately reviewed operator workflow',
    );
  }
  if (
    !Number.isFinite(decision.confidence) ||
    decision.confidence < AI_POLICY_DEFAULTS.minHeartbeatConfidence
  ) {
    return deny(
      "low-confidence",
      "heartbeat confidence must be at least " + AI_POLICY_DEFAULTS.minHeartbeatConfidence,
    );
  }

  const evidence = {
    policyVersion: AI_POLICY_VERSION,
    action: decision.action,
    riskScore: decision.riskScore,
    confidence: decision.confidence,
    rationale: decision.rationale,
    signalAnalysis: decision.signalAnalysis ?? null,
    source: input.source ?? null,
    queryId: input.queryId.toString(),
    nonce: input.nonce.toString(),
    validUntil: input.nowUnixSeconds + input.ttlSeconds,
  };
  const evidenceHash = sha256Hex(JSON.stringify(evidence));

  return {
    status: "authorized",
    policyVersion: AI_POLICY_VERSION,
    evidenceHash,
    signedArgs: {
      queryId: input.queryId,
      nonce: input.nonce,
      validUntil: input.nowUnixSeconds + input.ttlSeconds,
      action: "heartbeat",
      value: 0,
      payloadHash: BigInt("0x" + evidenceHash),
    },
    explanation: "Only a bounded heartbeat is authorized; no economic parameter or user asset can be changed.",
  };
}
