# QUASAR — Release Gates Status

Date: 2026-12-08. Branch of record: `main` — release gates landed via PR #432 (merge commit `ce48950`). This file tracks every
release gate from [`TESTNET_DEPLOY_CHECKLIST.md`](TESTNET_DEPLOY_CHECKLIST.md)
and [`MAINNET_READINESS_CHECKLIST.md`](MAINNET_READINESS_CHECKLIST.md) as
either **CLOSED** (with in-repo, machine-verifiable evidence) or **OPEN —
HUMAN-REQUIRED** (with the owner and the action required). A gate marked
CLOSED here means "the repository-side preparation is done and reproducible";
it never substitutes a human signature or an on-chain fact.

## Status table

| # | Gate | Status | Evidence / Required action | Owner |
|---|---|---|---|---|
| 1 | Reproducible build (clean checkout, Acton 1.2.1, lint, tests) | **CLOSED (repository-side)** | `npm run rehearsal:dry-run` record on this branch: all 9 executable gates PASS (`security:check`, `build`, `abi:verify`, `abi:dapp`, `deployment:check`, `deployment:dry-run`, `migration:test`, `testnet:smoke`, full local test suite) — record in `docs/TESTNET_REHEARSAL_EVIDENCE.md` update commit; re-runnable via `bash scripts/rehearsal_dryrun.sh` | — |
| 2 | Reviewed ABI/BOC/wrapper hashes archived | **CLOSED (repository-side)** | `npm run hashes:build` artifacts + `docs/build-hashes.json`; new deterministic manifest `docs/release-manifest.json` (345 entries, `manifestSha256=03364febf0eb…12f0e` at generation, regenerated at release commit via `npm run manifest:build`) | — |
| 3 | Source snapshot comparison by 2 independent parties | **OPEN — HUMAN** | Second operator re-runs `npm run manifest:build` on a clean checkout of the release commit and compares `manifestSha256` with the recorded value; record both hashes in the evidence pack §0 | project owner + reviewer |
| 4 | Internal source-level review (Tolk lazy parse, bounces, replay, gas, authz) | **OPEN — HUMAN** | Execute `docs/INTERNAL_REVIEW_CHECKLIST.md` (all A/B/C lines signed by a reviewer who is not the author); findings go to evidence pack §6 | independent reviewer |
| 5 | Signer/multisig policy defined | **CLOSED (policy doc)** | `docs/SIGNER_MULTISIG_POLICY.md`: 3-of-5 owner/admin via timelock, 2-of-3 guardian, 2-of-3 treasury, oracle 1+rotation ≤90d, hard rules §2 | — |
| 6 | Signer policy executed on-chain (multisigs deployed, thresholds verified) | **OPEN — HUMAN** | Deploy role multisigs, verify on-chain, run pause drill on testnet; record in evidence pack §4 (`get_min_delay()` ≥ 259200 s) | governance |
| 7 | Disposable testnet rehearsal — dry-run stage | **CLOSED (machine)** | Re-verified on main `ce48950` (2026-12-08, after #432/#413 merge): `npm run rehearsal:dry-run` → RESULT: OK, 9/9 executable gates PASS, incl. offline StateInit dry-run covering MasterCore/Wallet/DeFi/AdminTimelock; matrix in `docs/TESTNET_REHEARSAL_RUNBOOK.md` Stage A | — |
| 8 | Disposable testnet rehearsal — on-chain stage (deploy, happy, reject, bounce, reconciliation) | **OPEN — HUMAN** | Execute `docs/TESTNET_REHEARSAL_RUNBOOK.md` Stage B (B1–B10) with a funded disposable wallet after the deployment decision; capture tx hashes per row | deployer + governance |
| 9 | Deployment scripts for QuasarWallet / QuasarDeFi / QuasarAdminTimelock | **CLOSED (code; broadcast still separately approved)** | Delivered by PR #413 (commit `01e2eab` on main): `tolk/scripts/deploy-wallet-testnet.tolk`, `deploy-defi-testnet.tolk`, `deploy-admin-timelock-testnet.tolk`; `deploy-testnet.yml` computes all four StateInit addresses offline on dry-run; broadcast remains manual-gated (environment + branch allowlist + balance guard) | — |
| 10 | Monitoring spec + reference config | **CLOSED (spec/config)** | `docs/MONITORING_SPEC.md` + `monitoring/monitoring.example.json` (read-only monitors, thresholds, stale-data alarm) | — |
| 11 | Monitoring deployed & alarm drill | **OPEN — HUMAN** | Fill addresses from approved `deployment.json`, route alerts, prove stale-data alarm; checklist in `MONITORING_SPEC.md` §4 | operations |
| 12 | Release evidence pack prepared | **CLOSED (template)** | `docs/RELEASE_EVIDENCE_TEMPLATE.md` §0–§7 | — |
| 13 | Release evidence pack filled & signed | **OPEN — HUMAN** | Fill after gates 3, 4, 6, 8; five approvals (`governance`, `independentSnapshot`, `securityReview`, `testnetRehearsal`, `multisigGo`) feed `migration:release-check`, which fails closed without them | governance |
| 14 | Migration/state-transition plan | **CLOSED (doc, fresh-deployment scope)** | `docs/TESTNET_STATE_MIGRATION_PLAN.md` + `docs/STATE_MIGRATION_PLAN.md`; fresh-deployment path requires no legacy snapshot (`TESTNET_BOOTSTRAP_PLAN.md`) | — |
| 15 | CI/CD broadcast gating | **CLOSED (as designed: manual-gated)** | `.github/workflows/deploy-testnet.yml`: environment `testnet`, branch allowlist, `check_broadcast_dispatch.py`, balance guard — broadcast stays manual `workflow_dispatch`; auto-broadcast intentionally NOT enabled | — |
| 16 | Independent security audit of Tolk/Acton 3.0.0 | **OPEN — HUMAN** | External/qualified internal audit per `MAINNET_READINESS_CHECKLIST.md` §3; remediation loop with the same reproducibility gates | governance |

## Broadcast attempt log

| When (UTC) | Run | Dispatch inputs | Result |
|---|---|---|---|
| 2026-12-08T16:05Z | [`48101525237`](https://github.com/Alexkkkkk/QUASAR/actions/runs/48101525237) | `broadcast=true`, `owner_address=kQAycaOuouxkoQgi90xkU21ny7MJdBEt76C1CdxRpCtEy8sS`, `min_deployer_balance_ton=1`, ref `main` | Guards and preflight PASS (`check_broadcast_dispatch`, 9/9 preflight gates, Tolk tests, offline StateInit `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`, `[deployer-balance] OK: 4.153 TON`). The broadcast step then **failed closed with `exit 233`**: `QuasarMasterCore` already exists at the deterministic StateInit address (`state=active`, `totalSupply=2000000000`, first tx `2026-12-06T09:15:24Z`). Guard: `assert (existing == null) throw 233` in `tolk/scripts/deploy-testnet.tolk`. No transaction was sent; deployer balance and `seqno` unchanged, so nothing was spent. |

Consequences, stated factually:

- `QuasarWallet`, `QuasarDeFi` and `QuasarAdminTimelock` are **not** deployed — the job stops at the core step, so their broadcast steps never run. Gate 8 (on-chain rehearsal) and gate 9 (broadcast of the module scripts) remain **OPEN**.
- The core deployment path is deliberately **not idempotent**; a repeated `broadcast=true` will fail at the same guard until either the guard is made idempotent or a separate modules-only path exists. Neither change is made here — both alter the signer-path policy and need an explicit decision.
- On-chain state re-read after the attempt: master `state=active`, balance `1.394 TON`; deployer `state=active`, balance `4.153 TON`, `seqno = 3`, latest transaction still `2026-12-06T09:15:24Z`.
| 17 | Mainnet readiness decision | **OPEN — HUMAN** | Blocked until 3, 4, 6, 8, 11, 13, 16 are signed; separate decision, not automated | governance |
| 18 | GitHub Pages publishing | **OPEN — HUMAN (unchanged)** | Manual publishing flow retained by design; not a launch blocker but tracked here | web ops |

## Reading rules

- A checkbox in the two checklists is **signed by humans only**; this file never
  ticks them.
- `migration:release-check` is intentionally SKIP in the dry-run stage until
  `docs/migration/release-evidence.json` exists with all five approvals — it
  fails closed by design (`docs/MIGRATION_SNAPSHOT_TOOL.md`).
- No broadcast was executed or enabled while preparing this file; every new
  script is dry-run/read-only.
