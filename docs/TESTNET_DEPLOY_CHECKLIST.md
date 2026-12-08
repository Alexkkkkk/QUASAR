# QUASAR Tolk testnet readiness checklist

> A guarded deployment workflow exists for the active Tolk generation. The
> ordinary CI path is read-only, and `npm run testnet:smoke` only calls getters.
> Broadcast is manual, testnet-only, environment-gated and must never reuse a
> legacy Tact deployment record, wallet address, mnemonic or deployment script.

This checklist records only the prerequisites for a separately approved testnet
rehearsal. It neither authorizes a transaction nor supplies signing material.

## Current on-chain scope

Only the published `QuasarMasterCore` address is confirmed in TON testnet. The
repository does not confirm separate testnet deployments for `QuasarMaster`,
`QuasarDeFi`, `QuasarAdminTimelock`, or `QuasarWallet`. Their source files,
ABI snapshots, generated wrappers, and emulator tests are not deployment
evidence; governance, staking, vesting, referrals, buyback, AI hooks, CPMM,
swaps, liquidity, LP/farming, deferred payouts, and delayed admin calls remain
outside the currently available on-chain testnet scope.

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

## Before publishing any address

- [ ] Complete a full disposable testnet rehearsal, including failure and bounce
  paths.
- [ ] Publish the reviewed code hashes, Tolk ABI snapshots and migration scope.
- [ ] Update `website/deployment.json` only after the governance gates
  approve the exact network and addresses.

The currently published address is a testnet address recorded in
`website/deployment.json`; it is not a mainnet release claim. A real mint
rehearsal additionally requires a disposable testnet wallet, a transaction hash,
and a post-mint getter/wallet reconciliation record.

Historical Tact deploy and smoke procedures are preserved only as review evidence
under `legacy Tact artifacts`; they must not be executed.
