# QUASAR — Monitoring Specification & Config

Status: **spec + reference config adopted in-repo; actual monitoring deployment is HUMAN-required.**
Date: 2026-12-08. Scope: obligations from `MAINNET_READINESS_CHECKLIST.md` §4
("Monitoring covers supply, reserves, custody, pool balances, bounces and
administrative messages").

## 1. Design principles

1. **Read-only**: monitors call public getters and index transactions; they
   never hold keys and can never sign.
2. **Fail-visible**: a monitor that cannot reach the API must alert (stale-data
   alarm), not silently show last values.
3. **Deterministic thresholds** tied to in-contract limits (supply cap, AMM
   limits, timelock delay), not magic numbers.
4. **Evidence-friendly**: every alert writes an entry consumable by the release
   evidence pack.

## 2. Monitored objects and alert thresholds

| Monitor | Source | Check cadence | Alert condition | Severity |
|---|---|---|---|---|
| `jetton supply` | `get_jetton_data().total_supply` on master | 60 s | supply > configured cap; Δsupply ≠ sum of mint/burn txs in window | CRIT |
| `mint/burn events` | master tx stream | on tx | any mint not matching an approved mint record (amount, receiver) | CRIT |
| `custody balances` | role wallet addresses (owner, guardian, treasury) | 5 min | unexpected outgoing tx from any role wallet; role wallet balance < gas reserve | CRIT |
| `timelock queue` | timelock getters (`get_min_delay`, scheduled calls) | 60 s | delay < 259200 s; execute attempted before delay; cancel without guardian record | CRIT |
| `pool balances (CPMM)` | DeFi pool getters | 60 s | reserve invariant drift > epsilon between consecutive checks; liquidity removal not matched to LP burn | CRIT |
| `farm/payout liabilities` | DeFi pending-payout getters | 5 min | pending payouts growing without corresponding deposits; payout ledger vs on-chain delta | HIGH |
| `bounces` | account tx stream (bounce flags) | on tx | bounce rate > N/hour on any contract; any bounce on administrative messages | HIGH |
| `admin messages` | tx stream to admin/timelock | on tx | direct (non-timelock) privileged op; unknown op code | CRIT |
| `oracle signals` | oracle frame stream | 5 min | stale frames > 2 intervals; frame signer mismatch | HIGH |
| `data freshness` | monitor self-check | 60 s | any monitor unable to fetch > 2 cycles | HIGH |

## 3. Reference config

[`monitoring/monitoring.example.json`](../monitoring/monitoring.example.json) is
a deployable, read-only reference (prometheus-style scrape/alert mapping kept
provider-neutral). Replace addresses with the exact release addresses after the
deployment decision; until then it ships with the known testnet core only.

Before deployment, validate the reference without network access:

```bash
python3 scripts/validate_monitoring_config.py monitoring/monitoring.example.json
```

The validator fails closed on non-HTTPS endpoints, duplicate monitor IDs,
missing stale-data monitoring, unsupported fields, invalid cadence or alert
definitions, and malformed contract/address entries. It does not prove that a
monitor is deployed or that an alert was delivered; those remain human gates.

## 4. Deployment checklist (human)

- [ ] Endpoint/API key provisioned (read-only).
- [ ] Addresses filled from the approved `website/deployment.json`.
- [ ] Alert routing (on-call) configured and tested with a synthetic alarm.
- [ ] Stale-data alarm proven (kill the fetcher, alert must fire).
- [ ] Runbook link added to every alert payload.
