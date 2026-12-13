# QUASAR — Release Evidence Template

Fill one copy per release candidate. Store the completed pack with the release
tag. Nothing here is filled by CI automatically except the referenced run URLs;
human owners sign their sections.

## 0. Identification

| Field | Value |
|---|---|
| Release candidate | `<tag / RC-id>` |
| Exact commit | `<full SHA>` |
| Working tree clean at manifest time | yes / no |
| Acton/Tolk toolchain | `1.2.1` (pin from `tolk/Acton.toml`) |
| Manifest | `docs/release-manifest.json`, `manifestSha256 = <hex>` |
| Reproduced by (2nd operator) | `<name, date, their manifestSha256>` |

## 1. Reproducible build gates (Stage A record)

Paste the `scripts/rehearsal_dryrun.sh` record table here (PASS/FAIL/SKIP per
line), plus CI run URLs:
- preflight & dry-run run: `<URL>`
- tests run: `<URL>`
- lint run: `<URL>`

## 2. Reviewed artifacts

- Reviewed ABI snapshots / BOCs / wrappers: `docs/build-hashes.json` (`sha256` of the file: `<hex>`)
- Independent source snapshot comparison (2 parties): `<names, date, result>`
- Internal review checklist sign-off: `docs/INTERNAL_REVIEW_CHECKLIST.md` — all lines signed? yes / no (link copy)

## 3. Testnet rehearsal evidence (Stage B)

This manual table follows the high-level B1–B10 groups in `docs/REHEARSAL_SCENARIO_MATRIX.md`. It is not the machine-readable evidence accepted by `scripts/testnet_rehearsal_check.ts`, which requires 16 granular scenario IDs. For the current testnet release, the approved master target is `QuasarMasterCore`; legacy `QuasarMaster` is not an acceptable substitute. Before Stage B, record the reviewed crosswalk and target contract as described in `docs/GATE8_REHEARSAL_CHECKLIST.md`. The machine-checked mapping lives in [`gate8/scenario-crosswalk.json`](gate8/scenario-crosswalk.json) (`npm run gates:check` validates it against `scripts/testnet_rehearsal_check.ts`). This template does not close Gate 8.

| Step | tx hash / result | Notes |
|---|---|---|
| B1 deploy `QuasarMasterCore` | | |
| B2 record `QuasarWallet` account state and deployment evidence, where confirmed | | |
| B3 deploy `QuasarDeFi` | | |
| B4 deploy `QuasarAdminTimelock` and record `get_min_delay()` | | |
| B5 happy path: mint, transfer, burn | | |
| B6 DeFi: liquidity, swap, farming | | |
| B7 Timelock: queue and execute after delay | | |
| B8 reject unauthorized calls, bad parameters, and insufficient-balance transfers | | |
| B9 bounce: malformed, under-gas, and cross-contract messages | | |
| B10 reconcile against the pre-run snapshot | | |

Attach traces; record disposable wallet retirement.

## 4. Signer/multisig confirmations (no keys here)

| Role | Address | Threshold | On-chain verified | Custodian initials |
|---|---|---|---|---|
| owner/admin | | 3-of-5 | | |
| guardian | | 2-of-3 | | |
| treasury | | 2-of-3 | | |
| oracle | | 1 + rotation ≤90d | | |

`get_min_delay()` observed: `<seconds>` (must be ≥ 259200).

## 5. Monitoring

- Config used: `monitoring/monitoring.example.json` (addresses filled: yes/no)
- Synthetic alarm drill: date, result.
- Live alert log location: `<URL/register>`.

## 6. Findings and limitations

- Internal review findings (critical/high) and remediation commits: `<list>`
- Known limitations carried into release: `<list>`
- Migration/state-transition constraints: reference `docs/TESTNET_STATE_MIGRATION_PLAN.md` status.

## 7. Approvals (human)

| Decision | Name | Date |
|---|---|---|
| Independent internal review sign-off | | |
| Signer policy execution | | |
| Testnet rehearsal acceptance | | |
| Deployment authorization (separate decision) | | |
| Public release approval | | |
