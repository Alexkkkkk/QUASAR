# QUASAR Tolk mainnet-readiness checklist

This is a release gate, not a claim that QUASAR is production-safe or
ready for mainnet. Every unchecked item blocks a public launch.

## 1. Reproducible Tolk build

- [ ] A clean checkout passes `npm ci`, stdlib-only `npm run acton:init`, `npm run lint` and
  `npm test` with Acton `1.3.0`.
- [ ] `npm run abi:verify`, `npm run abi:dapp`, `npm run hashes:build` and
  `python3 scripts/sync_acton.py --check` pass for the exact release commit.
- [ ] Reviewed ABI snapshots, BOCs, code hashes and TypeScript wrapper output
  are archived with the release evidence.
- [ ] The website's manual serializers and getter calls are checked against the
  compiler-derived Tolk ABI.

## 2. New-deployment and migration boundary

- [ ] Governance explicitly approves a **new** Tolk deployment rather than an
  in-place upgrade of a Tact contract.
- [ ] A separate reviewed state-transition or claims plan reconciles supply,
  balances, custody, LP/farm positions, stakes, vesting, referral liabilities,
  pending payouts and bounce ledgers.
- [ ] The plan provides old-to-new address mapping, replay protection, a claim
  window and independent reconciliation.
- [ ] StateInit/data builders, getter decoders, send encoders and derived wallet
  address logic have been reviewed.

## 3. Testnet and internal-review

- [ ] A disposable testnet rehearsal exercises deploy reserves, TEP-74/TEP-89,
  ownership, timelock, liquidity, farm, all relevant reject paths and bounces.
- [ ] Generated testnet addresses and code hashes match the reviewed release
  artifacts.
- [ ] A qualified internal security review covers the final source, generated
  BOCs, action traces and state-transition plan. This internal review remains
  mandatory even though the owner has permanently waived an external
  independent audit as a release prerequisite. No independent audit has been
  performed or is planned; the waiver is not evidence of security.
- [ ] All critical/high findings are remediated and re-reviewed with the same
  reproducibility gates.

Owner policy: an external independent security audit is not planned and is not
required for release. This does not reduce the internal-review, testnet,
multisig, monitoring, or explicit release-decision requirements.
- [ ] Admin, guardian, treasury and AI-oracle keys are verified against their
  documented custodians, multisig thresholds are confirmed on-chain, and the
  deployed `get_min_delay()` is at least 259200 seconds (72 hours).

## 4. Operations and public launch

- [ ] Owner/admin, emergency, treasury and oracle roles use documented,
  independently controlled signer policies.
- [ ] Monitoring covers supply, reserves, custody, pool balances, bounces and
  administrative messages.
- [ ] The final release note records exact commit, Acton version, code hashes,
  new addresses and all migration limitations.
- [ ] Public documentation states that no yield is guaranteed and describes
  administration, risks, fees and emergency behavior.

Network deployment, signing and asset migration must be approved separately;
they are not automated by this repository.
