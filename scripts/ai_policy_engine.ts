/**
 * QUASAR deterministic AI policy boundary.
 * Model recommendations are untrusted. Only bounded actions are converted
 * into the existing signed TON ABI; transaction submission remains external.
 */
import { createHash } from "node:crypto";
import {
  MAX_SIGNED_DECISION_TTL_SECONDS,
  type OracleDecision,
  type SignedDecisionArgs,
} from "./ai_oracle.js";

export const AI_POLICY_VERSION = "quasar-ai-policy/v2";
export const AI_POLICY_DEFAULTS = {
  minHeartbeatConfidence: 0.7,
  minRebalanceConfidence: 0.85,
  minPauseConfidence: 0.9,
  maxEvidenceAgeMs: 5 * 60_000,
  maxFutureClockSkewMs: 30_000,
  rebalanceRiskFloor: 50,
  pauseRiskFloor: 85,
  maxBurnShareStep: 5,
  minBurnShare: 10,
  maxBurnShare: 90,
} as const;

export type AiPolicyInput = {
  decision: OracleDecision;
  nowUnixSeconds: number;
  ttlSeconds: number;
  queryId: bigint;
  nonce: bigint;
  previousNonce: bigint;
  /** Must match the on-chain owner/governance autonomy switch. */
  autonomyEnabled: boolean;
  /** Fresh on-chain value; required for a rebalance recommendation. */
  currentBurnShare?: number;
  source?: { provider: string; model: string; agentId?: string };
};

export type AiPolicyDenialCode =
  | "invalid-clock"
  | "invalid-ttl"
  | "invalid-query-id"
  | "invalid-nonce"
  | "stale-or-incomplete-evidence"
  | "low-confidence"
  | "autonomy-disabled"
  | "invalid-parameter-snapshot"
  | "risk-below-threshold"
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
  return {
    status: "denied",
    policyVersion: AI_POLICY_VERSION,
    code,
    explanation,
  };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Evaluate a recommendation. Target values are computed here, never trusted from model output. */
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
    return deny(
      "invalid-nonce",
      "nonce must fit uint64 and be strictly greater than previousNonce",
    );
  }

  const decision = input.decision;
  if (
    !Number.isInteger(decision.riskScore) ||
    decision.riskScore < 0 ||
    decision.riskScore > 100 ||
    !Number.isFinite(decision.confidence) ||
    decision.confidence < 0 ||
    decision.confidence > 1 ||
    typeof decision.rationale !== "string" ||
    decision.rationale.trim() === "" ||
    decision.rationale.length > 500 ||
    typeof input.autonomyEnabled !== "boolean"
  ) {
    return deny("stale-or-incomplete-evidence", "decision fields or autonomy state are invalid");
  }

  if (decision.signalAnalysis) {
    const telemetry = decision.signalAnalysis;
    if (
      telemetry.status !== "ready" ||
      !Number.isInteger(telemetry.sampleCount) ||
      telemetry.sampleCount < 1 ||
      telemetry.latestTimestampMs === null ||
      !Number.isFinite(telemetry.latestTimestampMs) ||
      telemetry.riskScore === null ||
      !Number.isFinite(telemetry.riskScore) ||
      telemetry.riskScore < 0 ||
      telemetry.riskScore > 100 ||
      !Number.isFinite(telemetry.confidence) ||
      telemetry.confidence < 0 ||
      telemetry.confidence > 1 ||
      !Array.isArray(telemetry.blockers) ||
      telemetry.latestTimestampMs! >
        input.nowUnixSeconds * 1000 + AI_POLICY_DEFAULTS.maxFutureClockSkewMs ||
      input.nowUnixSeconds * 1000 - telemetry.latestTimestampMs! >
        AI_POLICY_DEFAULTS.maxEvidenceAgeMs
    ) {
      return deny(
        "stale-or-incomplete-evidence",
        "telemetry is malformed, stale, or incomplete; no signed decision may be prepared",
      );
    }
  }

  if (
    decision.action === "pause" &&
    (!decision.signalAnalysis ||
      decision.signalAnalysis.riskScore === null ||
      decision.signalAnalysis.riskScore < AI_POLICY_DEFAULTS.pauseRiskFloor ||
      decision.signalAnalysis.confidence < AI_POLICY_DEFAULTS.minPauseConfidence)
  ) {
    return deny(
      "risk-below-threshold",
      "emergency pause requires fresh deterministic telemetry with risk >= 85 " +
        "and confidence >= 0.9",
    );
  }

  if (
    decision.action === "rebalance" &&
    (!decision.signalAnalysis ||
      decision.signalAnalysis.riskScore === null ||
      decision.signalAnalysis.riskScore < AI_POLICY_DEFAULTS.rebalanceRiskFloor ||
      decision.signalAnalysis.confidence < AI_POLICY_DEFAULTS.minRebalanceConfidence)
  ) {
    return deny(
      "risk-below-threshold",
      "rebalance requires fresh deterministic telemetry with risk >= 50 and confidence >= 0.85",
    );
  }

  let action: SignedDecisionArgs["action"] = "heartbeat";
  let value = 0;
  let explanation = "A bounded no-op heartbeat is authorized.";

  if (decision.action === "hold") {
    if (decision.confidence < AI_POLICY_DEFAULTS.minHeartbeatConfidence) {
      return deny(
        "low-confidence",
        "heartbeat confidence must be at least " + AI_POLICY_DEFAULTS.minHeartbeatConfidence,
      );
    }
  } else if (decision.action === "pause") {
    if (decision.riskScore < AI_POLICY_DEFAULTS.pauseRiskFloor) {
      return deny(
        "risk-below-threshold",
        "emergency pause requires riskScore >= " + AI_POLICY_DEFAULTS.pauseRiskFloor,
      );
    }
    if (decision.confidence < AI_POLICY_DEFAULTS.minPauseConfidence) {
      return deny(
        "low-confidence",
        "emergency pause confidence must be at least " + AI_POLICY_DEFAULTS.minPauseConfidence,
      );
    }
    action = "pause";
    value = 1;
    explanation = "Emergency pause authorized; only owner/governance can resume trading.";
  } else if (decision.action === "rebalance") {
    if (!input.autonomyEnabled) {
      return deny(
        "autonomy-disabled",
        "parameter automation requires owner/governance-enabled full autonomy",
      );
    }
    if (decision.riskScore < AI_POLICY_DEFAULTS.rebalanceRiskFloor) {
      return deny(
        "risk-below-threshold",
        "burn-share adjustment requires riskScore >= " + AI_POLICY_DEFAULTS.rebalanceRiskFloor,
      );
    }
    if (decision.confidence < AI_POLICY_DEFAULTS.minRebalanceConfidence) {
      return deny(
        "low-confidence",
        "parameter adjustment confidence must be at least " +
          AI_POLICY_DEFAULTS.minRebalanceConfidence,
      );
    }
    const current = input.currentBurnShare;
    if (
      !Number.isInteger(current) ||
      current! < AI_POLICY_DEFAULTS.minBurnShare ||
      current! >= AI_POLICY_DEFAULTS.maxBurnShare
    ) {
      return deny(
        "invalid-parameter-snapshot",
        "fresh on-chain burn share must be an integer from 10 to 89",
      );
    }
    action = "setBurnShare";
    value = Math.min(
      current! + AI_POLICY_DEFAULTS.maxBurnShareStep,
      AI_POLICY_DEFAULTS.maxBurnShare,
    );
    explanation =
      "One bounded risk-reducing adjustment authorized: burn share increases by at most 5 " +
      "points and never exceeds 90%.";
  } else {
    return deny(
      "human-review-required",
      'AI recommendation "' +
        decision.action +
        '" remains advisory; buyback, distribution and treasury actions require human approval.',
    );
  }

  const evidence = {
    policyVersion: AI_POLICY_VERSION,
    action: decision.action,
    riskScore: decision.riskScore,
    confidence: decision.confidence,
    rationale: decision.rationale,
    signalAnalysis: decision.signalAnalysis ?? null,
    autonomyEnabled: input.autonomyEnabled,
    currentBurnShare: input.currentBurnShare ?? null,
    authorizedAction: action,
    authorizedValue: value,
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
      action,
      value,
      payloadHash: BigInt("0x" + evidenceHash),
    },
    explanation,
  };
}
