# DeFi bounce validation and independent analysis

This runbook documents the additional validation layers for the DeFi bounce/accounting paths.

## Required local checks

From the repository root:

```sh
npm ci
./scripts/setup-toolchain.sh
source "$HOME/.acton/bin/env"
npm run build
cd tolk
acton test tests/quasar-defi.test.tolk --fuzz-seed 20261024 --save-test-trace build/security-traces/defi-bounce
```

The emulator-generated BuybackTon test currently verifies the outbound BuybackTon transaction, Master rejection, emulator-generated bounce presence and direction, and derives the net returned TON from the DeFi reserve delta. It does not yet directly inspect the bounced message's opcode/query ID/body or its inbound `valueCoins`; the reserve delta is the current accounting oracle. The emulator-generated TonPayout test verifies the outbound payout, bounce direction, and net returned amount through the held-claim amount and reserve/liability invariants. Do not describe the BuybackTon test as directly asserting the bounced payload or inbound value until those trace fields are inspected explicitly. Synthetic bounced callbacks remain useful for replay/forgery negative-path tests only, not as evidence of an emulator-generated bounce.

## MuTON: independent mutation campaign

[MuTON](https://github.com/trailofbits/muton) supports Tolk and complements (does not replace) Acton's built-in mutation engine. QUASAR provides a manually dispatched workflow at `.github/workflows/muton-defi.yml`, pinned to MuTON 3.1.0. It targets `tolk/contracts/QuasarDeFi.tolk` and runs the focused Acton DeFi test file for each mutant.

PR #582's reusable `security-depth.yml` runs the full critical Acton mutation inventories for both `QuasarMaster` and `QuasarDeFi`; its JSONL validator requires a complete contract-specific inventory, rejects missing records and timeouts, and enforces the 10% anti-vacuity floor. Surviving mutants and compile errors remain explicit review items; the score is not a security sign-off. The independent MuTON campaign is a standalone manual/weekly workflow at `.github/workflows/muton-defi.yml`, not a required per-commit check. Run it from Actions → QUASAR MuTON DeFi campaign → Run workflow. It stores the resumable SQLite campaign database and text results as artifacts. Review uncaught mutants and compile errors; do not interpret a percentage alone as proof. The first campaign may take a long time.

## Gas profiling

`.github/workflows/defi-gas-profile.yml` builds canonical artifacts, runs the DeFi emulator test file, and exports:
- an Acton gas/fee snapshot for opcode and trace-chain metrics;
- a gas-weighted collapsed execution profile.

The first successful run is a calibration artifact, not a regression baseline. Repeat it under the same pinned toolchain and deterministic test inputs before promoting a reviewed snapshot into a checked-in baseline. Do not enable `--fail-on-diff` against an unreviewed or unstable baseline.

Acton gas snapshots include transaction count, gas used, gas fees, forward fees, and total fees. See the [Acton gas profiling guide](https://ton-blockchain.github.io/acton/docs/testing/gas-profiling-with-snapshots).

## Transaction replay and symbolic analysis

Use the existing testnet-only retracer workflow for a real testnet transaction hash, and the existing TSA workflow for advisory symbolic analysis. Neither substitutes for local emulator tests or independent security review. Do not put secrets or mainnet transaction signing into these workflows.

## Release gate

Keep PR #582 Draft until:
1. canonical Tolk build and verification image pass;
2. focused DeFi tests pass with emulator-generated bounce traces; for BuybackTon, add explicit trace assertions for bounced opcode/query ID/body and inbound `valueCoins` (or document a supported Acton trace limitation and retain the reserve-delta oracle);
3. replay/forgery and duplicate-message cases pass;
4. the Acton mutation report has no unexplained survivors, compile errors, or timeouts;
5. MuTON results have been reviewed and all high-severity uncaught mutants triaged;
6. gas profile and snapshot have been captured and reviewed;
7. independent security review is complete.

Mainnet remains NO-GO. Green CI, mutation scores, and testnet activity are not an audit or deployment authorization.

## Bounded TLA+ accounting model

The CI job `defi-accounting-model` runs TLC 1.8.0 against
`docs/formal/DeFiBounceAccounting.tla`. The finite model explores three
unique query IDs, success settlement, bounce credit, and duplicate bounce
delivery. It checks that a query cannot be both pending and credited and that
each accepted bounce contributes at most one abstract returned-value unit.
The TLC JAR is SHA-256 verified before execution.

This is a bounded abstract state-machine check, not a proof of the compiled
Tolk bytecode, actual TON fee arithmetic, message provenance, or deployment
safety. Those still require emulator traces, mutation triage, and independent
review.

## CI supply-chain controls

The shared verification workflow now runs pinned `pinact` in offline
verification mode and `zizmor` annotations over GitHub Actions workflows.
The trusted-main workflow runs OpenSSF Scorecard weekly and on demand.
Canonical build artifacts receive a Sigstore provenance attestation only on
trusted `main` runs; pull-request code is never given signing permissions.
