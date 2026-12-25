# QUASAR AI Oracle — architecture and security boundary

## What is on-chain

`tolk/contracts/QuasarAIOracle.tolk` is a separate Tolk contract that stores and verifies signed AI risk attestations. It does not execute a neural network in TVM and does not custody, mint, transfer, freeze, or approve tokens.

The AI inference service runs off-chain. It emits a deterministic attestation containing:

- a strictly increasing nonce;
- an expiry timestamp;
- the hash of the exact action being evaluated;
- risk and confidence scores in basis points (0–10,000);
- a model/version hash;
- an Ed25519 signature over a domain-separated payload.

The contract verifies the signature with TON's native Ed25519 verification primitive, checks expiry and nonce monotonicity, binds the payload to its own address and protocol domain, then stores the latest accepted assessment.

## Security properties

- **No model execution in TVM:** inference is not deterministic or economically suitable for ordinary contract execution.
- **Replay protection:** nonce must strictly increase; signatures are bound to this oracle's address.
- **Short-lived decisions:** each attestation has an expiry bounded by the configured maximum validity window.
- **Explicit model identity:** `modelHash` identifies the model/configuration that produced the result.
- **Delayed signer rotation:** only the owner can propose a new signer; activation is a separate owner action after a fixed 24-hour delay, with the pending key and activation time observable on-chain. This creates a review window before a new AI signer becomes authoritative.
- **Emergency pause:** only the owner can pause or resume submissions.
- **No autonomous asset authority:** an attestation is data, not permission to move funds. No wallet or DeFi action is triggered by this contract.

The signer key should be held by an independently operated threshold/MPC signing service, not by a web server or Mini App. The on-chain verifier sees one Ed25519 public key; the off-chain signing policy should require a quorum of independent inference/risk services before producing that signature.

## Integration stages

1. Deploy and test this registry on a local emulator/testnet with a dedicated signer key.
2. Add a shared consumer message and explicit allow-listed oracle address to each intended consumer contract.
3. Make consumers verify the oracle sender, action hash, expiry, nonce, risk ceiling, and their own hard-coded financial limits before using an attestation.
4. Keep human/governance approval and existing contract authorization as higher-priority controls. AI must never bypass owner signatures, timelocks, balance checks, or protocol limits.
5. Add adversarial tests: forged signature, wrong contract/domain, altered action hash, expired/far-future expiry, duplicate/out-of-order nonce, paused state, signer rotation, and maximum-score boundaries.
6. Only after audit and testnet rehearsal consider production deployment. This PR does not change existing deployed addresses or authorize a deployment.

## Master emergency-action policy

The Master AI command surface is fail-safe for emergency pauses: an authorized
AI oracle may pause trading, but it cannot unpause trading, even when the
owner has enabled the legacy full-autonomy flag. Severity scores do not mutate
fee or burn parameters. Recovery remains a separate owner/guardian operation.
This avoids turning a risk alert into an unreviewed economic parameter change.

## Current limitation

This first increment is deliberately an isolated attestation registry. Existing Master, Wallet, DeFi, Staking, Referral, and Timelock contracts are not yet wired to consume its data. A contract cannot synchronously call another contract's getter on TON; consumers need an explicit message-driven integration and must independently enforce their own policy. Until that follow-up exists, the registry is an auditable on-chain record, not a live protocol-wide AI guard.

## Toolchain

The new contract is registered in `tolk/Acton.toml` and uses the repository's pinned Acton 1.2.1 production toolchain. The separate Tolk 1.5 canary remains non-production. No mainnet deployment, key material, or transaction is included.


## Protocol health reporting

The separate `QuasarHealthRegistry` records short-lived health attestations
for Master, DeFi, Staking, Referral, and AdminTimelock. Each module ID has an
owner-configured reporter address; reports are sender-authenticated, nonce
monotonic, time-bounded, and include a hash of the check evidence. The registry
does not run tests inside TVM and does not independently verify the truth of
an invariant digest. Acton remains the test executor. No module reporter
adapter, automatic pause, asset action, or production deployment is included.
