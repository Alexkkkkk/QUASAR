# QUASAR unified AI and TON policy architecture

## Trust boundary

QUASAR uses a hybrid architecture. Language models and agent frameworks run
off-chain; the TON contract is the final deterministic enforcement point.
There is no model inference in TVM and no AI-provided code is executed by the
contract.

~~~text
TON / indexer read adapters
        |
        v
Normalized observations
        |
        v
Deterministic signal analysis (EWMA, MAD, drawdown, outflow)
        |
        v
AI provider / agent orchestration (provider is replaceable)
        |
        v
Deterministic policy engine (scripts/ai_policy_engine.ts)
        |
        +---- deny / human review
        |
        v
Ed25519 signing of fixed ABI payload (existing ai_oracle.ts)
        |
        v
Human-controlled relay (outside this repository's automatic path)
        |
        v
QuasarMaster: signature + expiry + TTL + nonce + action bounds
        |
        v
State transition + on-chain event
~~~

## Off-chain AI layer

- scripts/ai_oracle.ts supplies the provider interface and current xAI/Grok
  adapter. The provider is replaceable; provider output is untrusted input.
- scripts/oracle_signals.ts computes deterministic preflight metrics from
  normalized observations. It does not fetch or trust a market feed itself.
- scripts/ai_policy_engine.ts validates time, uint32/uint64 bounds, TTL,
  monotonic nonce, telemetry freshness, action allowlist and confidence.
- tests/ai_policy_engine.test.ts covers authorization and fail-closed cases.
- The policy engine currently authorizes only a signed heartbeat. Model
  recommendations for buyback, distribution, or pause are advisory and require
  a separate reviewed operator process; they are not automatically signed.

The policy engine hashes the normalized evidence and binds the hash into the
existing payloadHash field. This does not change the AiSignedDecision ABI.

## On-chain enforcement

QuasarMaster remains the authoritative policy boundary:

- The oracle public key must be configured by the owner.
- Ed25519 signature verification is over the exact domain-separated payload.
- validUntil must not be expired and cannot be more than 900 seconds ahead.
- The nonce must strictly increase.
- setBurnShare remains bounded to 0..100 and is subject to the existing
  cooldown and audit log.
- The signed emergency-pause action is now one-way: it can pause trading
  (value = 1) but cannot unpause it. Resuming trading remains an owner /
  governance operation, regardless of the AI autonomy flag.
- Unknown action identifiers fail closed.

The one-way pause guard does not add storage fields or alter message layouts.
The contract remains a deterministic verifier; it does not call an LLM,
download model weights, execute arbitrary agent tools, or hold model-provider
credentials.

## Deliberate limits

This implementation does not authorize autonomous transfers, minting, supply
changes, treasury or oracle-key rotation, owner/guardian changes, custody
operations, or timelock bypass. It does not submit transactions or broadcast
messages. The operator remains responsible for reviewing and relaying any
signed payload.

No model, benchmark, GitHub release, or agent framework can bypass the
contract's signature and state-transition rules. New AI actions require an
explicit ABI, threat-model, contract-test, and governance review rather than
being added from model-generated suggestions.

## Verification

Run offline checks only:

~~~bash
npm run oracle:test
node --import tsx --test tests/ai_policy_engine.test.ts
npm run typecheck
npm run build
npm run test:tolk
npm run abi:verify
~~~

Do not run deployment, broadcast, wallet-connect, mainnet, or contract
publishing commands as part of this change.
