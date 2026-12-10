# QUASAR Tolk testnet readiness checklist

> A guarded deployment workflow exists for the active Tolk generation. The
> ordinary CI path is read-only, and `npm run testnet:smoke` only calls getters.
> Broadcast is manual, testnet-only, environment-gated and must never reuse a
> legacy Tact deployment record, wallet address, mnemonic or deployment script.

This checklist records only the prerequisites for a separately approved testnet
rehearsal. It neither authorizes a transaction nor supplies signing material.

## Current on-chain scope

The following four contract accounts are active on TON testnet:

| Contract | Address | Deployment/state evidence |
|---|---|---|
| `QuasarMasterCore` | [`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`](https://testnet.tonscan.org/address/kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei) | Existing testnet core; see [`website/deployment.json`](../website/deployment.json) |
| `QuasarWallet` | [`kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe`](https://testnet.tonscan.org/address/kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe) | Active account; it predates the December 9 module transactions. A new Wallet transaction on that date is not confirmed. |
| `QuasarDeFi` | [`kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY`](https://testnet.tonscan.org/address/kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY) | Active; tx `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e` |
| `QuasarAdminTimelock` | [`kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae`](https://testnet.tonscan.org/address/kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae) | Active; tx `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f`; `get_min_delay() = 259200` seconds |

The historical rehearsal record reports that on-chain code hashes for Wallet,
DeFi and Timelock match the locally pinned BOC artifacts. It does not include
the raw account-code BOCs or per-contract hash outputs needed to reproduce that
comparison; use [`BUILD_HASH_METHOD.md`](BUILD_HASH_METHOD.md) and attach fresh
outputs before independent sign-off. The separate `QuasarMaster`, staking,
vesting and referral targets are not confirmed on testnet. Deployment evidence
does not complete the functional scenarios for governance, CPMM, swaps,
liquidity, LP/farming, deferred payouts or delayed admin calls.

## Reproducible contract generation

- [ ] A clean checkout has Node dependencies installed with `npm ci`.
- [ ] Acton `1.2.1` is installed and `npm run acton:init` succeeds; it only refreshes the standard library and preserves `tolk/Acton.toml`.
- [ ] `npm run deployment:preflight` succeeds on the exact release commit; it verifies the Tolk build, ABI, dApp ABI, reviewed hashes and generated wrappers without signing or broadcasting.
- [ ] `npm run lint` succeeds.
- [ ] `npm test` succeeds, including Acton emulation tests.
- [ ] `npm run abi:verify` and `npm run abi:dapp` succeed.
- [ ] `npm run testnet:smoke` succeeds against the documented deployed core.
- [ ] `python3 scripts/sync_acton.py --check` verifies the published generation.
- [ ] `npm run hashes:build` produces reviewed Tolk ABI/BoC hashes.
- [ ] `npm run migration:test` passes for the offline V3 snapshot/export and release-evidence gates documented in [`docs/MIGRATION_SNAPSHOT_TOOL.md`](MIGRATION_SNAPSHOT_TOOL.md).
- [ ] At least two independent parties reproduce and compare the full source snapshot; exported Merkle proofs do not replace source completeness or entitlement review.
- [ ] The exact Tolk sources have been reviewed for lazy parsing/mutation, nullable
  values, union dispatch, bounce idempotency, replay/query-id separation and gas
  reserves; `npm run deployment:preflight` rejects active `ton()` and `@pure` patterns.

## Контекст запуска

### Первый deployment без старого состояния (текущий scope)

По текущему сообщению владельца проекта, прежних deployment QUASAR не было. Используйте процедуру свежего bootstrap из [`TESTNET_BOOTSTRAP_PLAN.md`](TESTNET_BOOTSTRAP_PLAN.md); не придумывайте legacy-адреса или source snapshot.

- [ ] Governance подтверждает, что это новый Tolk deployment, и фиксирует scope «только testnet».
- [ ] Независимый внутренний reviewer проверил точный Tolk commit, generated BOC и deployment adapter.
- [ ] Адреса owner/admin, guardian, treasury и oracle, metadata URI и timelock delay указаны в несекретном bootstrap manifest.
- [ ] Initial mint и ликвидность отдельно одобрены; предлагаемый безопасный default для обоих — ноль.
- [ ] StateInit constructors, code hashes, getter decoders, send encoders и вывод адресов независимо проверены.
- [ ] Используются disposable testnet wallet и тестовые средства; ключи signer остаются вне репозитория.
- [ ] Getter checks, отказы авторизации, bounce/retry и timelock queue/execute/cancel пройдены и сверены.

Для пустого первого deployment не нужны snapshot, Merkle root, claim registry или карта старых адресов, если только governance не выявит внешние/off-chain обязательства, которые необходимо исполнить.

### Миграция существующего состояния (условно; только если есть старое состояние или обязательства)

- [ ] An internal-review has reviewed the exact Tolk commit and generated BOCs.
- [ ] The governance decision explicitly states that this is a new deployment,
  not an in-place Tact upgrade.
- [ ] A state-transition plan reconciles supply, balances, liabilities, LP/farm
  positions, stakes, vesting, pending payouts and bounce ledgers.
- [ ] The plan maps every legacy master/DeFi/wallet address to a new destination
  and includes replay protection, a claims window and independent reconciliation.
- [ ] Testnet StateInit constructors, code hashes, getter decoders, send encoders
  and address derivation have been reviewed.
- [ ] AI/oracle authority, owner transfer, emergency guardian and timelock paths
  have an explicit governance decision; autonomy is not enabled by default.
- [ ] A disposable testnet wallet and no real-fund credentials are used.
- [ ] Admin, emergency guardian, treasury and AI-oracle keys have been generated and
  verified: every on-chain control address matches its documented custodian, key
  custody is recorded off-repository, and rotation/revocation paths have been
  rehearsed. No private key material is committed or referenced in the repository.

## Before adding an address to the public website configuration

- [ ] Complete a full disposable testnet rehearsal, including failure and bounce
  paths.
- [ ] Publish the reviewed code hashes, Tolk ABI snapshots and migration scope.
- [ ] Update `website/deployment.json` only after the governance gates
  approve the exact network and addresses.

The website configuration remains limited to the published core testnet address;
these rehearsal records do not change `website/deployment.json`. This is not a
mainnet release claim. A real mint rehearsal additionally requires a disposable
testnet wallet, a transaction hash, and a post-mint getter/wallet reconciliation
record.

Historical Tact deploy and smoke procedures are preserved only as review evidence
under `legacy Tact artifacts`; they must not be executed.
