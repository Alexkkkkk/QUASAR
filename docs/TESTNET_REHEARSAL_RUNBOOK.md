# QUASAR — Disposable Testnet Rehearsal Runbook

Status: **B1–B4 recorded; remaining on-chain rehearsal is HUMAN-required.**
Date: 2026-12-09. Rule: **no step here may broadcast without the separately approved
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

Prerequisites for any remaining manual scenario (all human):
- Governance decision record approving *this* rehearsal (scope: testnet only).
- Disposable testnet wallet funded from a faucet (≥ `min_deployer_balance_ton`),
  mnemonic in the operator's secret manager — never in the repo.
- Branch allowlist satisfied, environment `testnet` secret present — the existing
  guards in `deploy-testnet.yml` and `deploy-modules-testnet.yml` stay in force.

Run matrix (full scenario detail: `docs/REHEARSAL_SCENARIO_MATRIX.md`):

| # | Step | Tool / action | Evidence captured |
|---|---|---|---|
| B1 | Deploy QuasarMasterCore (fresh StateInit) | Recorded on 2026-12-06; do not redeploy in this rehearsal | core address and prior evidence in the linked smoke record |
| B2 | Record QuasarWallet account state for the owner/core pair | Active in the 2026-12-09 snapshot at [address](https://testnet.tonscan.org/address/kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe); the evidence pack does not establish its first-active date, and no new Wallet tx on that date is confirmed | account state and code-hash comparison in `TESTNET_REHEARSAL_EVIDENCE.md` |
| B3 | Deploy QuasarDeFi with pinned `STATEINIT_TIME` | Confirmed active on 2026-12-09; [address](https://testnet.tonscan.org/address/kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY) | tx `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e` |
| B4 | Deploy QuasarAdminTimelock with delay ≥72 hours | Confirmed active on 2026-12-09; `get_min_delay() = 259200` seconds; [address](https://testnet.tonscan.org/address/kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae) | tx `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f` |
| B5 | Happy path: mint → transfer → burn | Emulator scripts and local tests, then separately approved manual sends | tx hashes and getter reconciliation |
| B6 | DeFi: liquidity, swap and farming paths | Separately approved manual sends / scripts | tx hashes, getter results and reward-state record |
| B7 | Timelock queue then execute after delay | Separately approved manual sends / scripts | queued/execute tx hashes and elapsed-delay proof |
| B8 | Reject unauthorized call, bad params or insufficient balance | Separately approved negative-path sends → expect abort | abort/exit result and transaction trace |
| B9 | Bounce handling for malformed, under-gas and cross-contract messages | Separately approved malformed/low-value sends | bounce tx hashes and unchanged-accounting check |
| B10 | Reconciliation | `scripts/b10_reconciliation.py` against pre-run snapshot | diff report, zero unexplained deltas |

**Acceptance for Stage B:** B1–B4 have the deployment/state evidence listed above.
B5–B10 still require on-chain records and reconciliation; gate 8 remains open.
Only after the relevant module deployment evidence and B1–B10 may
`website/deployment.json` be updated — by the separately approved deployment
decision, not by this runbook. The current file intentionally contains only the
published `QuasarMasterCore`.

## Stage C — Wrap-up

- Attach Stage A record + Stage B evidence to the release evidence pack.
- Retire the disposable wallet (drain, mark retired in the custodian register).
- Update `TESTNET_REHEARSAL_EVIDENCE.md` links; leave human gates unchecked in
  the readiness checklists until a human signs them.
