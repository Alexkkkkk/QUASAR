# QUASAR — Матрица репетиционных сценариев testnet

Дата актуализации: 2026-12-09. Матрица разделяет локальную проверку контрактов и
реальный testnet-прогон. Наличие emulator PASS не является on-chain evidence.

Статусы: `IMPLEMENTED` — сценарий покрыт исходниками, emulator-скриптами или
проверками репозитория; `RECORDED` — факт уже подтверждён в опубликованном
on-chain состоянии; `PENDING` — нужен отдельный ручной testnet-прогон с
транзакцией или документированным abort/bounce результатом. Поле `target_contract`
обязательно для B5–B10. Для текущего testnet release выбран единственный target:
`QuasarMasterCore`; `QuasarMaster` является отдельным legacy source target и не
может использоваться как evidence этого прогона.

| # | Сценарий | target_contract | Локальная проверка | Testnet | Evidence |
|---|---|---|---|---|---|
| B1 | Deploy `QuasarMasterCore` с новым `StateInit` | `scripts/rehearsal_dryrun.sh`, deployment preflight | `RECORDED`: core active по адресу из `website/deployment.json` | deploy transaction и getter record в README/`TESTNET_SMOKE_RUNBOOK.md` |
| B2 | Record `QuasarWallet` account state for the owner/core pair | module dry-run и `deploy-wallet-testnet.tolk` | `RECORDED`: аккаунт active в snapshot от 2026-12-09; пакет не подтверждает, когда он впервые стал active, и не подтверждает новую Wallet-транзакцию этой даты | [адрес](https://testnet.tonscan.org/address/kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe), состояние аккаунта и code-hash сверка в [`TESTNET_REHEARSAL_EVIDENCE.md`](TESTNET_REHEARSAL_EVIDENCE.md) |
| B3 | Deploy `QuasarDeFi` с pinned `STATEINIT_TIME` | module dry-run и `deploy-defi-testnet.tolk` | `RECORDED`: active; транзакция подтверждена 2026-12-09 04:07:59 UTC | [адрес](https://testnet.tonscan.org/address/kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY), tx `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e` |
| B4 | Deploy `QuasarAdminTimelock` с delay не менее 72 часов | module dry-run и `deploy-admin-timelock-testnet.tolk` | `RECORDED`: active; транзакция подтверждена 2026-12-09 04:08:31 UTC; `get_min_delay() = 259200` секунд | [адрес](https://testnet.tonscan.org/address/kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae), tx `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f` |
| B5 | Happy path: mint, transfer, burn | `QuasarMasterCore` for master-*; `QuasarWallet` for wallet-transfer | Acton tests and emulator scenarios | `PENDING` | tx hashes and supply/wallet reconciliation |
| B6 | DeFi: liquidity, swap and farming paths | `QuasarDeFi` | Acton tests and emulator scenarios | `PENDING` | tx hashes, getter results and reward-state record |
| B7 | Timelock queue then execute after delay | `QuasarAdminTimelock` | timelock policy tests and emulator scenario | `PENDING` | queued/execute tx hashes and elapsed-delay proof |
| B8 | Reject unauthorized call, bad params or insufficient balance | `QuasarMasterCore` for master-*; wallet/timelock for remaining paths | negative-path tests and emulator scenarios | `PENDING` | abort/exit result and transaction trace |
| B9 | Bounce handling for malformed, under-gas and cross-contract messages | `QuasarWallet`, `QuasarDeFi`, `QuasarMasterCore` | bounce tests, B9 emulator script | `PENDING` | bounce tx hashes and unchanged-accounting check |
| B10 | Reconciliation against the pre-run snapshot | all four published contracts; exact scope follows the pre-run snapshot | `scripts/b10_reconciliation.py` and `migration:snapshot` tooling | `PENDING` | diff report with zero unexplained deltas |

## Execution order

Stage A is the no-key dry-run in
[`TESTNET_REHEARSAL_RUNBOOK.md`](TESTNET_REHEARSAL_RUNBOOK.md). It may calculate
addresses and run local tests, but it never broadcasts. Stage B records the
already confirmed deployments in B1–B4; do not broadcast them again as part of
this documentation update. The remaining on-chain scenarios are B5–B10.

`website/deployment.json` publishes `QuasarMasterCore`, `QuasarDeFi` and
`QuasarAdminTimelock` with their transaction hashes; `QuasarWallet` is not
published because its activation transaction is not recorded. B5–B10 remain `PENDING`; B2–B4 record account/deployment state
and do not imply that the full on-chain rehearsal or release gate 8 is complete.
