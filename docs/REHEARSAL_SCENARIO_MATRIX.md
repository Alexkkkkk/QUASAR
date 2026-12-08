# QUASAR — Матрица репетиционных сценариев testnet

Дата актуализации: 2026-12-08. Матрица разделяет локальную проверку контрактов и
реальный testnet-прогон. Наличие emulator PASS не является on-chain evidence.

Статусы: `IMPLEMENTED` — сценарий покрыт исходниками, emulator-скриптами или
проверками репозитория; `RECORDED` — факт уже подтверждён в опубликованном
on-chain состоянии; `PENDING` — нужен отдельный ручной testnet-прогон с
транзакцией или документированным abort/bounce результатом.

| # | Сценарий | Локальная проверка | Testnet | Evidence |
|---|---|---|---|---|
| B1 | Deploy `QuasarMasterCore` с новым `StateInit` | `scripts/rehearsal_dryrun.sh`, deployment preflight | `RECORDED`: core active по адресу из `website/deployment.json` | deploy transaction и getter record в README/`TESTNET_SMOKE_RUNBOOK.md` |
| B2 | Deploy `QuasarWallet` для owner/core pair | module dry-run и `deploy-wallet-testnet.tolk` | `PENDING` | tx hash, derived address, account state |
| B3 | Deploy `QuasarDeFi` с pinned `STATEINIT_TIME` | module dry-run и `deploy-defi-testnet.tolk` | `PENDING` | tx hash, address, constructor/getter record |
| B4 | Deploy `QuasarAdminTimelock` с delay не менее 72 часов | module dry-run и `deploy-admin-timelock-testnet.tolk` | `PENDING` | tx hash, address, `get_min_delay()` |
| B5 | Happy path: mint, transfer, burn | Acton tests and emulator scenarios | `PENDING` | tx hashes and supply/wallet reconciliation |
| B6 | DeFi: liquidity, swap and farming paths | Acton tests and emulator scenarios | `PENDING` | tx hashes, getter results and reward-state record |
| B7 | Timelock queue then execute after delay | timelock policy tests and emulator scenario | `PENDING` | queued/execute tx hashes and elapsed-delay proof |
| B8 | Reject unauthorized call, bad params or insufficient balance | negative-path tests and emulator scenarios | `PENDING` | abort/exit result and transaction trace |
| B9 | Bounce handling for malformed, under-gas and cross-contract messages | bounce tests, B9 emulator script | `PENDING` | bounce tx hashes and unchanged-accounting check |
| B10 | Reconciliation against the pre-run snapshot | `scripts/b10_reconciliation.py` and `migration:snapshot` tooling | `PENDING` | diff report with zero unexplained deltas |

## Execution order

Stage A is the no-key dry-run in
[`TESTNET_REHEARSAL_RUNBOOK.md`](TESTNET_REHEARSAL_RUNBOOK.md). It may calculate
addresses and run local tests, but it never broadcasts. Stage B uses the existing
core workflow for the core only and
[`deploy-modules-testnet.yml`](../.github/workflows/deploy-modules-testnet.yml)
for the three non-core modules. The module workflow refuses to redeploy the
already active core.

The current published deployment contains only `QuasarMasterCore`. Do not mark
B2–B10 `PASS` or add module addresses to `website/deployment.json` until the
corresponding transaction and independent post-run evidence exist.
