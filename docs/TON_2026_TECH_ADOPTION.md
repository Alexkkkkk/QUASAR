# TON technology adoption for QUASAR (December 2026)

This record separates capabilities already present in QUASAR from upstream TON capabilities and from work that still requires a contract migration. It is deliberately conservative: a new compiler or cryptographic primitive is not adopted merely because it is newer.

## Upstream capabilities verified

- Tolk is TON's recommended statically typed smart-contract language; Acton is the recommended end-to-end toolchain.
- Acton supports local transaction-chain tests, simulator/network forks, localnet, fuzzing, mutation testing, coverage, gas snapshots/per-function reports, source maps and generated TypeScript wrappers.
- Acton provides source verification workflows, but verification is a release operation and must be explicitly approved.
- TON announced TEP-911 in December 2026 for post-quantum wallet backup-key registration using ML-DSA-44 and SLH-DSA-SHA2-192s. This is a wallet recovery standard, not a drop-in replacement for Ed25519 contract message signatures. Do not claim QUASAR is post-quantum secure until TVM verification support, wallet support, protocol migration and independent review are demonstrated.

## Current QUASAR baseline

- Canonical contracts are Tolk under `tolk/contracts/`.
- `tolk/Acton.toml` pins Acton 1.2.1. Keep this pin until the repository's full lock/artifact/wrapper/ABI pipeline is verified against a newer stable release.
- Fuzz testing is configured in `tolk/Acton.toml` (`runs = 64`); coverage is enabled and writes an LCOV report under `build/synchronized/coverage/`.
- `QuasarAIOracle` verifies Ed25519 attestations, domain-binds signatures to the oracle contract, checks monotonic nonce and expiry, and starts paused.
- Signer rotation requires a 24-hour delay. The owner can now cancel a pending rotation before activation.
- The AI oracle is not yet a protocol-wide controller. DeFi, Staking, Referral, Master and Timelock have not all been integrated with one canonical action envelope.

## Adopt now

1. Keep inference off-chain and make TVM the deterministic enforcement layer.
2. Use typed, versioned, domain-separated action payloads; bind network, controller, target, action type, nonce, expiry, payload hash and policy/model version.
3. Require replay protection, strict expiry, per-action caps, cooldowns, explicit allowlists and independently enforced module invariants.
4. Preserve asynchronous message semantics: track dispatch, bounce and reconciliation; never mark an action successful merely because a message was sent.
5. Use Acton simulator and complete transaction-chain tests before any testnet rehearsal.
6. Add adversarial fuzz cases for forged signatures, altered payloads, cross-domain replay, duplicate/out-of-order nonce, expiry boundaries, unknown target/action, limit overflow, signer rotation and bounced dispatch.
7. Capture gas baselines for controller and module handlers; reject changes that exceed reviewed budget.
8. Generate wrappers from the pinned compiler and verify ABI/storage compatibility before client or deployment changes.

## Defer until proven compatible

- **Acton upgrade:** evaluate the latest stable numbered release in an isolated branch; regenerate wrappers, BoC, ABI and source maps, compare code hashes and run the complete test suite before changing the project pin.
- **TEP-911 / post-quantum recovery:** track the wallet ecosystem and TVM support. Keep this separate from AI oracle signing and do not store secret recovery material in contracts.
- **On-chain model inference:** do not attempt to execute a large neural network in TVM. Put inference off-chain; commit decisions and enforce policy on-chain.
- **Unrestricted autonomous execution:** do not grant arbitrary calls, wallet custody, owner rotation, supply-cap changes, user withdrawals or timelock bypass to AI.

## Rollout gates

1. Compile and lint all Tolk contracts with the repository-pinned Acton.
2. Run all existing tests and new adversarial/fuzz tests in CI.
3. Review storage/ABI changes and migration implications for every deployed address.
4. Complete simulator end-to-end tests and gas snapshots.
5. Complete independent security review.
6. Rehearse on testnet only after explicit owner approval.
7. Mainnet deployment and real asset movement require a separate explicit authorization.

No deploy, broadcast, wallet key access, or mainnet transaction is part of this work.
