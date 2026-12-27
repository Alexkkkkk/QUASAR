# QUASAR Tolk testnet rehearsal runbook

The repository provides a **read-only** smoke verifier for the deployed
`QuasarMasterCore`. It calls the testnet JSON-RPC getters and never signs,
sends, or broadcasts a transaction. The former Tact wrapper-based procedure is
historical material and cannot validate the new StateInit, storage or address
space.

## Read-only deployed-core verification

From a clean checkout, run:

```sh
npm ci
npm run testnet:smoke
```

The command reads `website/deployment.json` and verifies:

- `get_jetton_data` returns a non-negative supply that does not exceed
  `get_max_supply`, plus mintability and the documented owner;
- the raw on-chain supply must exactly match `totalSupply` converted using
  `decimals` from `website/deployment.json`; missing, malformed, or
  imprecise metadata fails closed;
- `get_max_supply` is positive and matches the deployed core contract;
- `get_wallet_address(owner)` returns a valid workchain-0 wallet address.

The endpoint can be overridden with `TESTNET_RPC_URL`, and the address or owner
can be overridden with `TESTNET_MASTER_ADDRESS` and `TESTNET_OWNER_ADDRESS`.
`EXPECTED_TESTNET_TOTAL_SUPPLY` is an additional assertion and must agree with
the published metadata; it cannot override a mismatch. A supply drift requires
independent testnet evidence and an explicit metadata update, never a repeated mint.

For the CI-hosted live check, use **GitHub Actions → QUASAR readiness →
Run workflow** and select the branch under review (for this change:
`autofix/411-testnet-supply-smoke`). That workflow runs deterministic
`deployment:preflight` first, then this read-only testnet getter smoke and
published Pages JSON checks. Do not report the live smoke as passed until that
workflow completes successfully on the exact candidate commit.

This verifier is deliberately read-only. A real mint requires a separately
approved disposable testnet wallet and an explicit broadcast workflow run; it
must not be added to the ordinary CI gate.

## Existing testnet and a separate disposable bootstrap

The repository's deployment evidence documents an existing Tolk
`QuasarMasterCore` testnet deployment and its getter state. See
`CORE_VS_LEGACY_MIGRATION.md` and `TESTNET_REHEARSAL_EVIDENCE.md` for the
recorded addresses, snapshots and evidence boundaries. Those records describe
the documented testnet environment; they do not prove that all functional
rehearsal scenarios (B5-B9 / Gate 8) have been completed.

The statement in the original bootstrap planning that earlier QUASAR
deployments were absent applies to the **separate disposable environment**
planned for a fresh bootstrap. It must not be read as evidence that the
documented testnet deployment does not exist, nor as permission to overwrite,
migrate or redeploy it. Follow `TESTNET_BOOTSTRAP_PLAN.md` only when preparing
that separate disposable environment. Do not create a fictitious historical
snapshot or migration root. If external/off-chain obligations are discovered,
stop and approve a distinct migration scope first.

Before an externally approved testnet rehearsal, complete the reproducible build
gates in `docs/TESTNET_DEPLOY_CHECKLIST.md` and provide a reviewed adapter for
all StateInit builders, message encoders and getter decoders. The rehearsal must
use a disposable testnet wallet and exercise deploy reserve handling, TEP-74 and
TEP-89 vectors, authorization failures, liquidity paths, pending payout bounces
and Timelock queue/execute/cancel paths.

A rehearsal record must include the exact git commit, Acton version, generated
BoC/ABI hashes, testnet transaction hashes, generated addresses and a
reconciliation report. The current deployed-core getter record is documented
in `docs/CORE_VS_LEGACY_MIGRATION.md`; a mint rehearsal record must not be
claimed until its transaction hash and wallet state are independently checked.
