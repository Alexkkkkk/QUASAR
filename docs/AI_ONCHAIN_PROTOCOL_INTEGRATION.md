# QUASAR On-chain AI Protocol Integration

## Objective

Make AI a protocol-wide controller for explicitly allowlisted, bounded operations while keeping execution and enforcement deterministic on TON. This is not an attempt to execute a neural network inside TVM: model inference remains off-chain, while every accepted decision, authorization check, action dispatch, and resulting state transition is enforced on-chain.

This document is the implementation contract for the follow-up integration. The current `QuasarAIOracle` is only an attestation registry; it is not yet a protocol controller.

## Existing repository facts

- `QuasarAIOracle.tolk` verifies an Ed25519 signature over a domain-separated assessment, checks a monotonic nonce and bounded expiry, and stores the latest assessment.
- `QuasarMaster.tolk` contains a legacy AI command surface and its own autonomy/heartbeat/signature mechanisms. It must be reconciled with the new controller rather than granting a second independent authority.
- `QuasarDeFi.tolk`, `QuasarStakingModule.tolk`, and `QuasarReferralModule.tolk` each have independent storage and message dispatch.
- `QuasarAdminTimelock.tolk` independently enforces managed targets, administrator authorization, and a minimum delay.
- TON contracts cannot synchronously read another contract's getter. Every cross-contract interaction must be an explicit message with asynchronous success/failure handling.

## Target architecture

1. **AI inference and policy service (off-chain):** gathers public/on-chain state, computes recommendations, applies model quorum and policy checks, and signs a typed action envelope. It holds no user wallet keys.
2. **QuasarAIOracle (on-chain):** verifies signer identity, signature, protocol/chain/contract domain, action hash, nonce, expiry, pause state, and signer-rotation delay. It records accepted decisions and emits/forwards only authenticated action envelopes.
3. **QuasarAIController (on-chain):** maintains the protocol-wide action allowlist, per-module controller registrations, per-action limits, cooldowns, replay protection, emergency state, and action lifecycle records. It must not have arbitrary wallet custody or unrestricted arbitrary-call authority.
4. **Module adapters (on-chain):** Master, DeFi, Staking, Referral, and Timelock accept only typed AI messages from their explicitly configured controller and independently validate all business invariants before changing state.
5. **Audit and recovery:** every action has an ID, decision hash, initiator/controller identity, expiry, execution result, and bounce/recovery state. A failed downstream message must not be recorded as successful.

## Authority model

| Capability | AI may do | Hard restriction |
|---|---|---|
| Master/tokenomics | Propose or apply bounded fee, buyback, and operational parameter changes | No arbitrary minting, owner rotation, or supply-cap changes |
| DeFi | Tune allowlisted strategy parameters and request bounded rebalances | No arbitrary token transfer, withdrawal, spender approval, or unrestricted pool call |
| Staking | Tune configured reward/lock parameters within audited bounds | Never reduce or confiscate principal; no arbitrary reward withdrawal |
| Referral | Tune reward parameters within configured caps | Cannot rewrite ownership/referral history or pay an arbitrary address |
| Timelock | Submit proposals for delayed execution | Cannot shorten delay, bypass proposer/guardian/governance checks, or self-approve |
| Emergency | Trigger pause when deterministic risk thresholds are met | Unpause requires separate owner/guardian/governance authorization |

AI authority is opt-in and revocable. Owner, guardian, user asset rights, supply limits, solvency checks, and governance/timelock rules remain higher priority. No AI command can override a module's own accounting invariants.

## Typed action envelope

The canonical signed envelope must include:

- protocol domain and network/workchain identifier;
- controller and target module addresses;
- action type and schema version;
- monotonically increasing nonce and unique action ID;
- creation time and strict expiry;
- canonical payload hash and model/policy version hash;
- risk score and confidence;
- maximum permitted value/amount and applicable slippage/fee bounds;
- signer signature.

Every consumer recomputes the payload hash and validates its own limits. The controller must reject unknown action types, targets not in the allowlist, replayed IDs/nonces, stale or excessively long-lived envelopes, and actions exceeding configured limits. Never use an untyped arbitrary cell as an unrestricted command.

## Required module integration

### Master
- Reconcile the legacy `AiSignedDecision` and `Ai*` messages with the canonical envelope.
- Keep owner-only key management and explicit autonomy opt-in.
- Route only the approved bounded action types through the controller.
- Preserve owner override, veto, cooldown, heartbeat, and emergency pause semantics.
- Remove duplicate signer/nonce authorities only after a migration-compatible replacement and tests exist.

### DeFi
- Add a dedicated controller address and typed configuration/rebalance messages.
- Permit only reviewed strategy parameters and bounded rebalance requests.
- Preserve reserves, liabilities, pending payout/swap state machines, and bounce recovery.
- AI must not be able to invoke user payout/claim paths on behalf of users.

### Staking
- Add a dedicated controller address and typed parameter-update message.
- Validate reward rate, lock period, minimum stake, and available reward funding against compile-time and storage limits.
- Preserve user positions, principal, claim sequencing, and reward accounting.

### Referral
- Add a dedicated controller address and typed parameter-update message.
- Bound reward basis points and total liability against funded balances.
- Preserve referral registration immutability and claim/payout recovery paths.

### AdminTimelock
- Allow AI to create a proposal only through a dedicated, narrowly scoped proposer role.
- Enforce the existing minimum delay and managed-target allowlist.
- Do not grant AI the admin role, execution bypass, guardian role, or ability to change the delay.
- Require the normal authorization path at execution time.

### Wallet
- No general AI spending authority.
- No signing for users, changing wallet owners, arbitrary transfers, or bypassing user signatures.
- Any future automation must be separately opt-in, capped, revocable, and isolated from ordinary wallet authorization.

## Implementation sequence and acceptance gates

1. **ABI and storage audit:** identify the active deployment artifacts and exact message/storage compatibility for each module. Do not assume a new Tolk layout is compatible with historical Tact deployments.
2. **Controller and envelope:** implement typed messages, action registry, signer/domain binding, nonce/expiry checks, per-action limits, pause, and event/audit records.
3. **Master adapter:** migrate/reconcile the existing AI interface without creating two competing authorities.
4. **DeFi, Staking, Referral adapters:** integrate one module at a time with independent validation and asynchronous bounce handling.
5. **Timelock proposer integration:** AI may propose; existing delay and execution authorization remain unchanged.
6. **Off-chain signer/policy service:** add quorum-based signing, key isolation, monitoring, deterministic payload encoding, and revocation.
7. **Adversarial tests and audit:** compile all contracts; generate ABI/wrappers; test spoofed senders, forged/altered signatures, cross-domain replay, duplicate/out-of-order nonce, expired/far-future envelopes, paused controller, signer rotation, unknown action, wrong module, limit violations, insufficient funding, bounced dispatch, and recovery.
8. **Testnet rehearsal:** deploy only after all gates pass, using disposable test keys and explicit approval. Mainnet requires a separate explicit authorization after independent review.

## Current status

- Implemented in PR #544: isolated signed AI attestation registry, delayed owner-controlled signer rotation, and a separate owner-configured on-chain module health attestation registry with replay/expiry checks.
- Not yet implemented: protocol-wide AI controller, AI module adapters, automatic health reporter adapters in the five modules, off-chain quorum signer, deployment, and end-to-end testnet verification.
- Do not merge or deploy the architecture as complete until all acceptance gates above pass.
