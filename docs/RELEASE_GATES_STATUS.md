# QUASAR — Release Gates Status

Date: 2026-12-31. Branch of record: `main` — published deployment state and module-only deployment guards are current after PR #434, PR #435 and PR #436. This file tracks every
release gate from [`TESTNET_DEPLOY_CHECKLIST.md`](TESTNET_DEPLOY_CHECKLIST.md)
and [`MAINNET_READINESS_CHECKLIST.md`](MAINNET_READINESS_CHECKLIST.md) as
either **CLOSED** (with in-repo, machine-verifiable evidence) or **OPEN —
HUMAN-REQUIRED** (with the owner and the action required). A gate marked
CLOSED here means "the repository-side preparation is done and reproducible";
it never substitutes a human signature or an on-chain fact.

> **Decision clarification (2026-12-30):** Issue #399 contains an earlier checklist that listed a third-party audit as a mainnet blocker. The current owner policy is recorded in Gate 16 below: the external audit was waived as a release prerequisite and has not been performed. This waiver is not an audit, security assurance, or evidence that the contracts are safe. Gates 3, 4, 6, 8, 11, 13, 17 and 19 remain independently open/required as stated here; the mainnet status remains **NO-GO**. The historical issue description must not be read as evidence that an audit occurred or as overriding the current gate register.

## Status table

| # | Gate | Status | Evidence / Required action | Owner |
|---|---|---|---|---|
| 1 | Reproducible build (clean checkout, Acton 1.3.0, lint, tests) | **CLOSED (repository-side)** | `npm run rehearsal:dry-run` record on this branch: all 9 executable gates PASS (`security:check`, `build`, `abi:verify`, `abi:dapp`, `deployment:check`, `deployment:dry-run`, `migration:test`, `testnet:smoke`, full local test suite) — record in `docs/TESTNET_REHEARSAL_EVIDENCE.md` update commit; re-runnable via `bash scripts/rehearsal_dryrun.sh` | — |
| 2 | Reviewed ABI/BOC/wrapper hashes archived | **CLOSED (repository-side)** | `npm run hashes:build` artifacts + `docs/build-hashes.json`; new deterministic manifest `docs/release-manifest.json` (345 entries, `manifestSha256=03364febf0eb…12f0e` at generation, regenerated at release commit via `npm run manifest:build`) | — |
| 3 | Source snapshot comparison by 2 independent parties | **OPEN — HUMAN** | Second operator re-runs `npm run manifest:build` on a clean checkout of the release commit and compares `manifestSha256` with the recorded value; record both hashes in the evidence pack §0 | project owner + reviewer |
| 4 | Internal source-level review (Tolk lazy parse, bounces, replay, gas, authz) | **OPEN — HUMAN** | Execute `docs/INTERNAL_REVIEW_CHECKLIST.md` (all A/B/C lines signed by a reviewer who is not the author); findings go to evidence pack §6 | independent reviewer |
| 5 | Signer/multisig policy defined | **CLOSED (policy doc)** | `docs/SIGNER_MULTISIG_POLICY.md`: 3-of-5 owner/admin via timelock, 2-of-3 guardian, 2-of-3 treasury, oracle 1+rotation ≤90d, hard rules §2 | — |
| 6 | Signer policy executed on-chain (multisigs deployed, thresholds verified) | **OPEN — HUMAN** | Deploy role multisigs, verify on-chain, run pause drill on testnet; record in evidence pack §4 (`get_min_delay()` ≥ 259200 s) | governance |
| 7 | Disposable testnet rehearsal — dry-run stage | **CLOSED (machine)** | `npm run rehearsal:dry-run` covers security, build, ABI, deployment checks, migration tests, read-only core smoke and the local suite; the Stage A matrix is in `docs/TESTNET_REHEARSAL_RUNBOOK.md` | — |
| 8 | Disposable testnet rehearsal — on-chain stage (deploy, happy, reject, bounce, reconciliation) | **OPEN — HUMAN** | B1–B4 are recorded in `docs/REHEARSAL_SCENARIO_MATRIX.md`; complete B5–B10, including pre-run snapshot and reconciliation, with the approved rehearsal process | deployer + governance |
| 9 | Deployment scripts for QuasarWallet / QuasarDeFi / QuasarAdminTimelock | **CLOSED (code; broadcast still separately approved)** | Module scripts and `.github/workflows/deploy-modules-testnet.yml` provide isolated dry-run and guarded broadcast; the workflow never redeploys `QuasarMasterCore`, and `scripts/report_module_deployment.py` verifies module accounts after broadcast | — |
| 10 | Monitoring spec + reference config | **CLOSED (spec/config)** | `docs/MONITORING_SPEC.md` + `monitoring/monitoring.example.json` (read-only monitors, thresholds, stale-data alarm) | — |
| 11 | Monitoring deployed & alarm drill | **OPEN — HUMAN** | Fill addresses from approved `deployment.json`, route alerts, prove stale-data alarm; checklist in `MONITORING_SPEC.md` §4 | operations |
| 12 | Release evidence pack prepared | **CLOSED (template)** | `docs/RELEASE_EVIDENCE_TEMPLATE.md` §0–§7 | — |
| 13 | Release evidence pack filled & signed | **OPEN — HUMAN** | Fill after gates 3, 4, 6, 8; five approvals (`governance`, `independentSnapshot`, `securityReview`, `testnetRehearsal`, `multisigGo`) feed `migration:release-check`, which fails closed without them | governance |
| 14 | Migration/state-transition plan | **CLOSED (doc, fresh-deployment scope)** | `docs/TESTNET_STATE_MIGRATION_PLAN.md` + `docs/STATE_MIGRATION_PLAN.md`; fresh-deployment path requires no legacy snapshot (`TESTNET_BOOTSTRAP_PLAN.md`) | — |
| 15 | CI/CD broadcast gating | **CLOSED (as designed: manual-gated)** | `.github/workflows/deploy-testnet.yml` and `.github/workflows/deploy-modules-testnet.yml`: environment `testnet`, branch allowlist, `check_broadcast_dispatch.py`, balance guard — broadcast stays manual `workflow_dispatch`; auto-broadcast intentionally NOT enabled | — |
| 16 | Independent third-party security audit of Tolk/Acton 3.0.0 | **WAIVED — OWNER POLICY** | Owner has permanently waived an external independent audit as a release prerequisite. No independent audit has been performed or is planned; this waiver is not a security assurance and does not waive Gate 4 internal review or technical remediation. | governance |
| 17 | Mainnet readiness decision | **OPEN — HUMAN** | Blocked until 3, 4, 6, 8, 11, 13 and 19 are completed and signed; Gate 16 is permanently waived by owner and is not a prerequisite. Separate decision, not automated. | governance |
| 18 | GitHub Pages publishing | **OPEN — HUMAN (unchanged)** | Manual publishing flow retained by design; not a launch blocker but tracked here | web ops |
| 19 | Timelock authority wired to Master and DeFi | **OPEN — ENGINEERING + HUMAN** | Issue #615: current module deployment initializes the DeFi owner and timelock admin as the owner EOA; MasterCore is initialized with the deployer EOA and has no owner-transfer entrypoint. An active timelock account is not proof that privileged calls are routed through it. Design a non-circular authority model, add end-to-end queue/delay/execute and direct-call rejection tests, and make preflight fail closed on mismatched roles. No existing testnet account may be changed as part of this gate. | engineering + governance |

### Timelock integration clarification (2026-12-31)

The testnet snapshot proves that the `QuasarAdminTimelock` account is active and that its minimum delay getter returned 259200 seconds. It does **not** prove that the timelock controls the deployed Master/DeFi contracts. The current module workflow supplies the owner EOA as the DeFi owner and as the timelock admin; the core deployment initializes its owner from the deployer address. `QuasarMasterCore` authenticates `Mint` against its stored owner and has no ownership-transfer message. The timelock emits managed calls from its own contract address, so those calls cannot satisfy an EOA-owned target's owner check. This integration gap is tracked in [Issue #615](https://github.com/Alexkkkkk/QUASAR/issues/615) and keeps Gate 19 open. Account activity and standalone timelock tests are not end-to-end authority evidence.

## CI merge enforcement (ruleset `QUASAR main protection`, id 24596486)

Read from the GitHub API on 2026-12-12 (`updated_at` `2026-12-12T10:27:11Z`).
This section exists because a gate that is only described in prose is not a
gate: every value below was re-read from the API rather than asserted.

| Rule | Actual value | Consequence |
|---|---|---|
| `required_status_checks` | **7 contexts**: `validate / verify`, `CodeQL`, `Tests (contracts)`, `Tests (dapp)`, `Tests (python)`, `review`, `f61-decision` | any required check that is not green blocks merge (while the F-6.1 decision was undecided the `f61-decision` check failed closed); earlier revisions of this document described six contexts, before `f61-decision` was added |
| `strict_required_status_checks_policy` | `true` | the head branch must be up to date with `main`, so a green run on a stale branch does not count |
| `pull_request` rule | `required_approving_review_count: 0` | **Gate 4 is not technically enforced.** Merge requires a PR and green checks, but no human approval |
| `non_fast_forward`, `deletion`, `creation`, `required_linear_history` | enforced | force-push, branch deletion and direct commits to `main` are blocked |

Gate 4 therefore stays **OPEN** in the precise sense that the review is required
by policy and by `docs/INTERNAL_REVIEW_CHECKLIST.md`, but **not** by the
ruleset: an approval is documentation, not a merge precondition. Raising
`required_approving_review_count` to `1` would close the technical half, and it
is deliberately **not** applied here: on a single-maintainer repository it also
blocks every merge the maintainer performs until a second GitHub identity with
write access approves, so raising it is an owner decision about workflow, not a
repository fix.

`f61-decision` runs `.github/workflows/gate-enforcement.yml`, which executes
`scripts/check_f61_decided.py`. The decision is now recorded as path (b)
`NOT_ENFORCED` (2026-12-12): no threshold logic over a
signer set exists in `tolk/contracts/`, so the policy in
[`SIGNER_MULTISIG_POLICY.md`](SIGNER_MULTISIG_POLICY.md) is **not enforced by the
contracts** and the §1 thresholds are a requirement on the *type* of the address
placed in a role slot. Gate 6 therefore stays **OPEN — HUMAN**; only the
fail-closed decision check is satisfied, and nothing here asserts a deployed
multisig or key custody. Path (a) `EXTERNAL_MULTISIG` remains the target and is a
one-file change once four real N-of-M wallets exist: fill `address`, `kind` and
the on-chain `code_hash` per role, then flip `decision`. With `NOT_ENFORCED`,
`f61-decision` is intentionally green and no longer freezes unrelated PRs; it
only verifies that the recorded decision is one of the accepted terminal
choices. Gate 6 remains open until governance supplies the required evidence.
The F-6.1 unit tests run before the decision step so that a failing decision
check still leaves real test evidence in CI instead of a `skipped` test step.

The live path-(a) verifier (`scripts/verify_f61_live.py`) is intentionally
dormant while the decision is `NOT_ENFORCED`: it exits successfully without
network calls and becomes fail-closed only after `EXTERNAL_MULTISIG` is claimed.
Its network-dependent regression cases are skipped when the public TON endpoint
is unavailable; skipped cases are not evidence of verified multisig custody.

## Technical remediation ledger

The two technical defects previously discussed in release-readiness notes are
closed in the repository at commit `c6b5e46` and are covered by machine checks.
This section records the implementation and evidence so that a search of this
status document does not confuse missing historical wording with an open code
defect.

| Defect | Status | Implementation | Machine evidence |
|---|---|---|---|
| `customPackUnpack` wrapper generation | **CLOSED (repository-side)** | `scripts/acton_custom_packunpack.mjs` patches generated wrappers for both supported ABI layouts (`declarations` and `types`), fails closed when custom serializer calls have no ABI declaration, and is invoked by `scripts/acton_typescript.mjs`. | `tests/acton_custom_packunpack.test.mjs`, `scripts/check_acton_wrappers.ts`, `npm run build`, `npm test` |
| `SweepTon` opcode collision between Master and DeFi | **CLOSED (repository-side)** | `SweepTon` is declared once in `tolk/contracts/QuasarCommon.tolk` with opcode `0x871208ba`; `QuasarMaster` and `QuasarDeFi` import and dispatch the shared declaration. | `tests/shared_opcode_registry.test.mjs`, ABI snapshots `docs/abi/quasar-master.json` and `docs/abi/quasar-defi.json`, `npm run abi:verify` |
| B10 evidence integrity | **CLOSED (repository-side hardening)** | `scripts/b10_reconciliation.py` rejects malformed base64 code, malformed or incomplete v2 baselines, unsupported contract names and invalid fingerprint fields before network comparison. | `tests/test_b10_reconciliation.py` (12 tests), `python3 scripts/b10_reconciliation.py --help` |
| Monitoring reference config integrity | **CLOSED (repository-side hardening)** | `scripts/validate_monitoring_config.py` checks HTTPS, read-only reference shape, unique monitors, stale-data alarm and valid cadence/alert definitions without contacting the network. | `tests/test_monitoring_config.py` (5 tests), `python3 scripts/validate_monitoring_config.py monitoring/monitoring.example.json` |

These closures are repository-side only. They do not close the on-chain
rehearsal, internal review, multisig, monitoring or release-decision gates
listed above. Gate 16 is waived by owner policy; no independent audit has
been performed or is planned.

## Broadcast attempt log

| When (UTC) | Run | Dispatch inputs | Result |
|---|---|---|---|
| 2026-12-08T16:05Z | [`48101525237`](https://github.com/Alexkkkkk/QUASAR/actions/runs/48101525237) | `broadcast=true`, `owner_address=kQAycaOuouxkoQgi90xkU21ny7MJdBEt76C1CdxRpCtEy8sS`, `min_deployer_balance_ton=1`, ref `main` | Guards and preflight PASS (`check_broadcast_dispatch`, 9/9 preflight gates, Tolk tests, offline StateInit `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`, `[deployer-balance] OK: 4.153 TON`). The broadcast step then **failed closed with `exit 233`**: `QuasarMasterCore` already exists at the deterministic StateInit address (`state=active`, `totalSupply=2000000000`, first tx `2026-12-06T09:15:24Z`). Guard: `assert (existing == null) throw 233` in `tolk/scripts/deploy-testnet.tolk`. No transaction was sent; deployer balance and `seqno` unchanged, so nothing was spent. |

## Read-only on-chain status checked 2026-12-09

| Contract | Address | Observation |
|---|---|---|
| `QuasarWallet` | [`kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe`](https://testnet.tonscan.org/address/kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe) | Active in the 2026-12-09 snapshot; this evidence pack does not include a historical record proving when the account first became active. A new Wallet transaction on that date is not confirmed. |
| `QuasarDeFi` | [`kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY`](https://testnet.tonscan.org/address/kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY) | Active; transaction `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e`, confirmed at 2026-12-09 04:07:59 UTC. |
| `QuasarAdminTimelock` | [`kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae`](https://testnet.tonscan.org/address/kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae) | Active; transaction `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f`, confirmed at 2026-12-09 04:08:31 UTC; `get_min_delay() = 259200` seconds. |

The on-chain code hashes for Wallet, DeFi and Timelock match the locally pinned BOC artifacts. These records cover deployment/state only; the functional scenarios and reconciliation in B5–B10 remain open.

Consequences, stated factually:

- `QuasarWallet`, `QuasarDeFi` and `QuasarAdminTimelock` are active in the documented testnet snapshot; the DeFi and Timelock transactions are recorded above. This package does not independently establish Wallet's first-active date, and a Wallet transaction on 2026-12-09 is not confirmed. Gate 8 (on-chain rehearsal) remains **OPEN** because B5–B10 are incomplete; gate 9 remains closed for repository code and does not close the rehearsal gate.
- The core deployment path remains deliberately **not idempotent**. A repeated core `broadcast=true` stops at the existing-account guard. The separate modules-only workflow avoids that path and does not relax the core guard.
- On-chain state re-read after the 2026-12-08 attempt: master `state=active`, balance `1.394 TON`; the recorded read was specific to that historical attempt.

## Reading rules

- A checkbox in the two checklists is **signed by humans only**; this file never
  ticks them.
- `migration:release-check` is intentionally SKIP in the dry-run stage until
  `docs/migration/release-evidence.json` exists with all five approvals — it
  fails closed by design (`docs/MIGRATION_SNAPSHOT_TOOL.md`).
- No new broadcast is implied by this status file; every documentation update
  remains dry-run/read-only.
