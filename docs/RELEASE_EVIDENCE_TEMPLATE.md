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

### Deployment records (B1–B4)

| Step | Address / transaction hash / result | Evidence reference |
|---|---|---|
| B1 `QuasarMasterCore` account/deployment | | |
| B2 `QuasarWallet` account/deployment; state whether a new transaction is confirmed | | |
| B3 `QuasarDeFi` account/deployment | | |
| B4 `QuasarAdminTimelock` account/deployment; include observed `get_min_delay()` | | |

### Functional scenarios (B5–B9)

The scenario ID, contract and category must match `REQUIRED_SCENARIOS` in
`scripts/testnet_rehearsal_check.ts`. Record one primary transaction hash per
row; for a multi-transaction scenario, the evidence reference must link every
transaction hash and trace. `PASS` means the expected outcome was observed,
including an expected abort or bounce.

The master target is a HUMAN decision gate: the validator labels `master-*`
scenarios `QuasarMaster`, while the currently recorded master address is
`QuasarMasterCore`. Do not claim those scenarios passed against that address
until governance records the target decision or an approved deployment changes
the target.

| Scenario ID | Contract | Category | Status | Primary tx hash | Evidence reference | Observed at (UTC) |
|---|---|---|---|---|---|---|
| `master-mint` | `QuasarMaster` | `happy` | | | | |
| `master-transfer` | `QuasarMaster` | `happy` | | | | |
| `master-burn` | `QuasarMaster` | `happy` | | | | |
| `master-unauthorized-admin` | `QuasarMaster` | `failure` | | | | |
| `wallet-transfer` | `QuasarWallet` | `happy` | | | | |
| `wallet-insufficient-balance` | `QuasarWallet` | `failure` | | | | |
| `wallet-bounce-accounting` | `QuasarWallet` | `bounce` | | | | |
| `defi-liquidity` | `QuasarDeFi` | `happy` | | | | |
| `defi-swap` | `QuasarDeFi` | `happy` | | | | |
| `defi-farming` | `QuasarDeFi` | `happy` | | | | |
| `defi-bounce` | `QuasarDeFi` | `bounce` | | | | |
| `timelock-execute-after-delay` | `QuasarAdminTimelock` | `happy` | | | | |
| `timelock-execute-too-early` | `QuasarAdminTimelock` | `failure` | | | | |
| `timelock-invalid-target` | `QuasarAdminTimelock` | `failure` | | | | |
| `all-invalid-message` | `all` | `failure` | | | | |
| `all-underfunded-bounce` | `all` | `bounce` | | | | |

### Reconciliation (B10)

| Pre-run baseline | Post-run diff report | Unexplained deltas | Reviewer |
|---|---|---|---|
| | | Must be zero; explain each balance and last-transaction delta | |

Attach traces; record disposable wallet retirement.

## 4. Signer/multisig confirmations (no keys here)

| Role | Address | Threshold | On-chain verified | Custodian initials |
|---|---|---|---|---|
| owner | | 3-of-5 policy | | |
| admin | | 3-of-5 policy | | |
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

The rehearsal validator requires these three evidence approvals to be `true`.
Each value is supplied by the named human approver, not inferred from this
template or from a successful validator run.

| Validator field | Approved (`true` / `false`) | Approver | Date / evidence reference |
|---|---|---|
| `securityReview` | | | |
| `keysVerified` | | | |
| `independentRehearsal` | | | |

Separate release decisions:

| Decision | Name | Date / evidence reference |
|---|---|---|
| Signer policy execution | | |
| Testnet rehearsal acceptance | | |
| Deployment authorization | | |
| Public release approval | | |
