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
- The policy engine authorizes a no-op heartbeat, a one-way emergency pause
  from fresh deterministic telemetry at risk >= 85 and confidence >= 0.9,
  and a narrowly bounded burn-share increase only
  when owner/governance autonomy is enabled, deterministic telemetry risk >= 50,
  and a fresh on-chain parameter snapshot is supplied. Buyback, distribution and treasury actions remain
  human-approved.

The policy engine hashes the normalized evidence and binds the hash into the
existing payloadHash field. The signed preimage also binds the target contract
address and network global ID. This changes neither the AiSignedDecision ABI
nor storage layout; signatures made with the earlier preimage are invalid.

## On-chain enforcement

QuasarMaster remains the authoritative policy boundary:

- The oracle public key must be configured by the owner.
- Ed25519 signature verification is over the exact domain-separated payload,
  including the current QuasarMaster address and TON `GLOBALID`; signatures
  cannot be replayed across contracts or networks.
- validUntil must not be expired and cannot be more than 600 seconds ahead.
- The nonce must strictly increase.
- signed setBurnShare requires full autonomy enabled by owner/governance,
  enforces a 10..90 range, cannot decrease burn share, cannot increase it by
  more than five points per action, and remains subject to cooldown and audit.
- The signed emergency-pause action is now one-way: it can pause trading
  (value = 1) but cannot unpause it. Resuming trading remains an owner /
  governance operation, regardless of the AI autonomy flag.
- Unknown action identifiers fail closed.

Legacy AI message handlers are now read-only/recommendation-only for price and
anomaly inputs. Legacy direct rebalance, pause, minting, treasury, buyback and
oracle-rotation messages fail closed; state-changing AI commands must use the
signed decision path. This prevents old address-authenticated message formats
from bypassing the central policy engine.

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

## Open-source design references

The implementation follows current open-source agent-governance patterns without
embedding an agent framework inside TVM:

- [IBM CPEX](https://github.com/IBM/cpex): deterministic reference-monitor
  pattern for evaluating every agent capability before execution. QUASAR
  applies this principle in the off-chain policy engine and repeats the
  authoritative action checks inside the TON contract.
- [Microsoft Agent Governance Toolkit](https://github.com/microsoft/agent-governance-toolkit):
  zero-trust agent identity, policy enforcement and tamper-evident audit
  concepts. QUASAR keeps the signer identity, owner-enabled autonomy flag,
  signed evidence and on-chain action log separate.
- [NVIDIA NeMo Guardrails](https://github.com/NVIDIA/NeMo-Guardrails):
  optional model/tool input and output checks at the provider boundary. Such
  checks may reject or flag a recommendation, but they never replace the
  deterministic contract authorization.

These projects are design references, not dependencies of the TON contract.
Tolk/TVM remains deterministic and does not execute external agent runtimes,
MCP tools, Python/Rust/TypeScript packages or model inference.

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
