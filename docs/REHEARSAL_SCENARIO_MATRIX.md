# QUASAR — Матрица репетиционных сценариев testnet

Дата актуализации: 2026-12-10. Матрица разделяет локальную проверку контрактов и
реальный testnet-прогон. Наличие emulator PASS не является on-chain evidence.

Статусы: `IMPLEMENTED` — сценарий покрыт исходниками, emulator-скриптами или
проверками репозитория; `RECORDED` — факт уже подтверждён в опубликованном
on-chain состоянии; `PENDING` — нужен отдельный ручной testnet-прогон с
транзакцией или документированным abort/bounce результатом. B5–B9 — фазы
прогона. Их канонические scenario IDs, contract и category задаёт
`REQUIRED_SCENARIOS` в `scripts/testnet_rehearsal_check.ts`; evidence-шаблон
содержит отдельную строку для каждого из 16 ID. B10 — отдельный reconciliation
diff, а не scenario ID валидатора.

| # | Сценарий | Scenario IDs валидатора | Локальная проверка | Testnet | Evidence |
|---|---|---|---|---|---|
| B1 | Deploy `QuasarMasterCore` с новым `StateInit` | — | `scripts/rehearsal_dryrun.sh`, deployment preflight | `RECORDED`: core active по адресу из `website/deployment.json` | deploy transaction и getter record в README/`TESTNET_SMOKE_RUNBOOK.md` |
| B2 | Deploy `QuasarWallet` для owner/core pair | — | module dry-run и `deploy-wallet-testnet.tolk` | `RECORDED`: аккаунт active; он существовал до 2026-12-09, новая транзакция Wallet этой даты не подтверждена | [адрес](https://testnet.tonscan.org/address/kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe), состояние аккаунта и code-hash сверка в [`TESTNET_REHEARSAL_EVIDENCE.md`](TESTNET_REHEARSAL_EVIDENCE.md) |
| B3 | Deploy `QuasarDeFi` с pinned `STATEINIT_TIME` | — | module dry-run и `deploy-defi-testnet.tolk` | `RECORDED`: active; транзакция подтверждена 2026-12-09 04:07:59 UTC | [адрес](https://testnet.tonscan.org/address/kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY), tx `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e` |
| B4 | Deploy `QuasarAdminTimelock` с delay не менее 72 часов | — | module dry-run и `deploy-admin-timelock-testnet.tolk` | `RECORDED`: active; транзакция подтверждена 2026-12-09 04:08:31 UTC; `get_min_delay() = 259200` секунд | [адрес](https://testnet.tonscan.org/address/kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae), tx `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f` |
| B5 | Master and wallet happy paths: mint, transfer and burn | `master-mint`, `master-transfer`, `master-burn`, `wallet-transfer` | Acton tests and emulator scenarios | `PENDING` | Transaction hashes and supply/wallet reconciliation |
| B6 | DeFi happy paths: liquidity, swap and farming | `defi-liquidity`, `defi-swap`, `defi-farming` | Acton tests and emulator scenarios | `PENDING` | Transaction hashes, getter results and reward-state record |
| B7 | Timelock execution and rejection cases | `timelock-execute-after-delay`, `timelock-execute-too-early`, `timelock-invalid-target` | Timelock policy tests and emulator scenarios | `PENDING` | Queue/execute hashes, elapsed-delay proof and expected exit codes |
| B8 | Other rejection paths | `master-unauthorized-admin`, `wallet-insufficient-balance`, `all-invalid-message` | Negative-path tests and emulator scenarios | `PENDING` | Expected exit codes and transaction traces; `all-invalid-message` evidence links every affected contract trace |
| B9 | Bounce handling | `wallet-bounce-accounting`, `defi-bounce`, `all-underfunded-bounce` | Bounce tests and emulator scenarios | `PENDING` | Bounce hashes and unchanged-accounting checks; cross-contract traces where applicable |
| B10 | Reconciliation against the pre-run snapshot | Not a validator scenario ID | `scripts/b10_reconciliation.py` and `migration:snapshot` tooling | `PENDING` | Diff report with zero unexplained deltas |

## Execution order

Stage A is the no-key dry-run in
[`TESTNET_REHEARSAL_RUNBOOK.md`](TESTNET_REHEARSAL_RUNBOOK.md). It may calculate
addresses and run local tests, but it never broadcasts. Stage B records the
already confirmed deployments in B1–B4; do not broadcast them again as part of
this documentation update. The remaining on-chain scenario IDs are grouped in
B5–B9; B10 is the separate reconciliation step.

`website/deployment.json` still contains only the published `QuasarMasterCore`
configuration. B5–B10 remain `PENDING`; B2–B4 record account/deployment state
and do not imply that the full on-chain rehearsal or release gate 8 is complete.
