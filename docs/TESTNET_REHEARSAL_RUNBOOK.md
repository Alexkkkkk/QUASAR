# QUASAR — Disposable Testnet Rehearsal Runbook

Status: **runbook adopted; dry-run stage executable now, on-chain stage HUMAN-required.**
Date: 2026-12-08. Rule: **no step here may broadcast without the separately approved
governance decision** (see `TESTNET_DEPLOY_CHECKLIST.md`). This runbook splits the
rehearsal into a machine-executable dry-run stage and a manual on-chain stage.

## Stage A — Dry-run rehearsal (machine, no keys, no broadcast)

Driver: `bash scripts/rehearsal_dryrun.sh` (also `npm run rehearsal:dry-run`).
It runs, in order, and records PASS/FAIL/SKIP for each:

1. `security:check` — source-level invariants (no active `ton()`/`@pure` misuse).
2. `build` — reproducible Tolk/Acton 1.2.1 synchronization.
3. `abi:verify` / `abi:dapp` — reviewed ABI snapshots vs regenerated artifacts.
4. `deployment:check` — deployment config sanity (read-only).
5. `deployment:dry-run` — StateInit address computation, `DRY_RUN=1`, `BROADCAST=0`.
6. `migration:test` — offline snapshot/export gates. `migration:release-check`
   runs only when the signed evidence pack
   (`docs/migration/release-evidence.json`) exists and fails closed without the
   five human approvals — it is therefore a HUMAN gate and is recorded as SKIP
   in the dry-run stage until a human supplies the pack.
7. `testnet:smoke` — read-only getters against the published testnet core.
8. Full local test suite (Acton emulation incl. DeFi reject/bounce cases).

Exit code is non-zero on any FAIL. The printed record is pasted into the
release evidence pack (`docs/RELEASE_EVIDENCE_TEMPLATE.md`).

**Acceptance for Stage A:** every line PASS (or documented SKIP with reason) on
the exact release commit, reproduced by a second operator.

## Stage B — On-chain rehearsal (manual, disposable wallet, separately approved)

Prerequisites (all human):
- Governance decision record approving *this* rehearsal (scope: testnet only).
- Disposable testnet wallet funded from a faucet (≥ `min_deployer_balance_ton`),
  mnemonic in the operator's secret manager — never in the repo.
- Branch allowlist satisfied, environment `testnet` secret present — the existing
  guards in `deploy-testnet.yml` and `deploy-modules-testnet.yml` stay in force.

Run matrix (full scenario detail: `docs/REHEARSAL_SCENARIO_MATRIX.md`):

| # | Step | Tool / action | Evidence captured |
|---|---|---|---|
| B1 | Deploy QuasarMasterCore (fresh StateInit) | `workflow_dispatch` `deploy-testnet.yml`, `broadcast=true`, `stateinit_time` fresh | recorded tx hash, master address, deploy trace |
| B2 | Deploy QuasarWallet, QuasarDeFi, QuasarAdminTimelock | `workflow_dispatch` `deploy-modules-testnet.yml`, `broadcast=true` | tx hashes, addresses and module account report |
| B3 | Happy path: mint → transfer → burn | emulator scripts and local tests, then manual sends | tx hashes, getter reconciliation |
| B4 | Happy path: liquidity, swap, farming; timelock queue→execute after delay | manual sends / scripts | tx hashes, getters |
| B5 | Reject: unauthorized admin call | direct send bypassing timelock → expect abort | tx hash, exit code, bounce record |
| B6 | Reject: transfer beyond balance / bad params | crafted message → expect revert | tx hash, exit code |
| B7 | Reject: timelock execute before delay / wrong target | scheduled call executed early → expect abort | tx hash, exit code |
| B8 | Bounce: malformed message, under-gas send | low-value/malformed sends to wallet & DeFi | bounce tx hashes, bounce-safe accounting check |
| B9 | Bounce: cross-contract bounce handling | force child → master bounce | accounting unchanged, ledger record |
| B10 | Reconciliation | `scripts/b10_reconciliation.py` against pre-run snapshot | diff report, zero unexplained deltas |

**Acceptance for Stage B:** all matrix rows have tx hashes (or documented abort
results), and the reconciliation diff is empty or explicitly signed off.
Only after the relevant module deployment evidence and B1–B10 may
`website/deployment.json` be updated — by the separately approved deployment
decision, not by this runbook. The current file intentionally contains only the
published `QuasarMasterCore`.

## Stage C — Wrap-up

- Attach Stage A record + Stage B evidence to the release evidence pack.
- Retire the disposable wallet (drain, mark retired in the custodian register).
- Update `TESTNET_REHEARSAL_EVIDENCE.md` links; leave human gates unchecked in
  the readiness checklists until a human signs them.
