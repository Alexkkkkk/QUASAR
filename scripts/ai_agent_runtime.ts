/**
 * Unified off-chain AI agent pipeline.
 *
 * This is a prepare-only orchestration layer: it requests an advisory model
 * decision, evaluates the deterministic policy, and signs only an authorized
 * payload. It never broadcasts or submits a TON transaction.
 */
import type { Address } from "@ton/core";
import type { KeyPair } from "@ton/crypto";
import {
  requestOracleDecision,
  signOracleDecision,
  type OracleProvider,
  type SignedDecision,
} from "./ai_oracle.js";
import type { OracleObservation } from "./oracle_signals.js";
import { evaluateAiPolicy, type AiPolicyInput, type AiPolicyResult } from "./ai_policy_engine.js";

export type AiAgentRuntimeOptions = {
  provider: OracleProvider;
  prompt: string;
  keyPair: KeyPair;
  contractAddress: Address;
  networkGlobalId: number;
  policy: Omit<AiPolicyInput, "decision">;
  observations?: OracleObservation[];
  nowMs?: number;
};

export type AiAgentRuntimeResult = {
  decision: Awaited<ReturnType<typeof requestOracleDecision>>;
  policy: AiPolicyResult;
  signed?: SignedDecision;
};

/**
 * Run inference -> deterministic policy -> Ed25519 signing.
 * Denied recommendations are returned for review and are never signed.
 */
export async function prepareAiAgentDecision(
  options: AiAgentRuntimeOptions,
): Promise<AiAgentRuntimeResult> {
  const decision = await requestOracleDecision(options.provider, options.prompt, {
    observations: options.observations,
    nowMs: options.nowMs,
  });
  const policy = evaluateAiPolicy({
    ...options.policy,
    decision,
  });
  if (policy.status !== "authorized") return { decision, policy };

  const signed = signOracleDecision(policy.signedArgs, options.keyPair, {
    contractAddress: options.contractAddress,
    networkGlobalId: options.networkGlobalId,
  });
  return { decision, policy, signed };
}
