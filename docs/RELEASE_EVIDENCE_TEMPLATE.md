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

| Step | tx hash / result | Notes |
|---|---|---|
| B1 deploy master | | |
| B2 deploy wallet/DeFi/timelock | | |
| B3 mint/transfer/burn | | |
| B4 liquidity/swap/farm + timelock execute | | |
| B5 unauthorized admin rejected | | |
| B6 over-balance transfer rejected | | |
| B7 timelock early/wrong-target rejected | | |
| B8 malformed/under-gas bounce | | |
| B9 cross-contract bounce | | |
| B10 reconciliation diff | | |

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
