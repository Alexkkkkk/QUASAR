# QUASAR security analysis tooling

This runbook describes three independent layers for inspecting canonical Tolk contracts. None of these tools is a mainnet release approval.

## 1. Acton mutation testing (blocking CI)

The required CI path runs critical mutation sessions independently for `QuasarMaster` and `QuasarDeFi`, alongside deterministic fuzzing and line/branch coverage.

- Mutation sessions are append-only JSONL files under `tolk/build/mutation-sessions/`.
- The session ID is deterministic for the contract, base revision, workflow, Tolk sources/tests, Acton configuration and validator. An interrupted run can resume the same session.
- GitHub Actions stores each attempt under a unique immutable cache key and restores the newest compatible session on retry.
- A completed cached session is reused only after the JSONL validator verifies complete inventory, native statuses, score, contract identity and zero timeouts.
- An incomplete session is retained for Acton to resume. A completed but inconclusive session is not treated as a pass and is restarted.
- Mutation workers are capped at four. The 120-second per-mutant timeout and 10% minimum remain unchanged.

The 10% value is an anti-vacuity floor only, not an approved QUASAR security-quality target. Compile errors and survivors require separate item-by-item review; timeouts make the run inconclusive. A green gate is not a security sign-off.

The seeded fuzz job also exports Acton transaction-trace bundles as a CI artifact. Open these locally with the pinned Acton Test UI/Studio to inspect message trees, transaction phases, exit codes and gas details. See the [Acton mutation testing guide](https://ton-blockchain.github.io/acton/docs/testing/mutation-testing/overview) plus [saved trace bundle format](https://ton-blockchain.github.io/acton/docs/testing/saved-trace-bundles) and [Acton trace debugging](https://ton-blockchain.github.io/acton/docs/debug).

## 2. TON Symbolic Analyzer (manual, advisory)

Run **Actions → QUASAR TSA symbolic analysis → Run workflow**, select a contract, and download the SARIF artifact.

The workflow builds canonical Tolk BoC with pinned Acton, then runs TSA at pinned revision `c36577fe524e250dd49c8ab6470e4b268c535871` in BoC mode. It enables bounced-message analysis and saves a SARIF report.

Important limitations:

- TSA analyzes TVM bytecode, not Tolk source semantics. BoC reports identify cell hashes and instruction offsets, not Tolk source lines.
- The workflow does not supply a production persistent-data snapshot. Findings depend on initial C4 state and message assumptions; reproduce every finding in Acton before changing contract code.
- The workflow is advisory and manually triggered. It does not turn experimental symbolic findings into a blocking release gate.
- TSA automatic test generation currently targets Blueprint projects; generated tests are not automatically imported into QUASAR's Acton suite.

See [TSA](https://github.com/espritoxyz/tsa) and its [BoC analysis guide](https://github.com/espritoxyz/tsa/blob/master/docs/modes/error-detection-mode.md).

## 3. retracer-core (manual, testnet only)

Run **Actions → QUASAR TON testnet trace replay → Run workflow** and supply a 64-character transaction hash from TON testnet.

The workflow installs the isolated, pinned `tools/trace-replay` dependency `@ton/retracer-core@0.13.0`, replays the full transaction trace, and requires every replayed transaction's state-update hash to match the chain. A mismatch fails the workflow. This is an independent replay of an existing public testnet transaction, not a replacement for deterministic Acton emulator tests.

Do not pass mainnet transaction hashes to this workflow. Raw-message emulation is not on-chain verification: it has no on-chain state-update hash to compare.

See [retracer-core](https://github.com/ton-blockchain/retracer-core) and [TxTracer](https://txtracer.ton.org/).

## Release safety

All three layers are supplemental evidence. Mainnet remains **NO-GO** until independent review of the current Tolk release, complete bounce/accounting evidence, ABI/storage compatibility, mutation survivor/compile-error triage and the project's release gates are closed.
