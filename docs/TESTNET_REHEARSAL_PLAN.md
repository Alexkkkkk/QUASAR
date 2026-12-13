# QUASAR — Testnet Rehearsal Plan (Tolk generation)

Статус: multi-contract testnet-broadcast pipeline подготовлен; реальный запуск
остаётся ручным и выполняется через отдельные `workflow_dispatch` в
`.github/workflows/deploy-testnet.yml` для core и
`.github/workflows/deploy-modules-testnet.yml` для трёх модулей. Полный PASS требует evidence gate из
[`TESTNET_REHEARSAL_EVIDENCE.md`](TESTNET_REHEARSAL_EVIDENCE.md).
Дата: 2026-12-06.

## 1. Цель

Воспроизводимо развернуть в TON testnet активный core и связанные модули поколения Tolk
(`QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi`, `QuasarAdminTimelock`) и подтвердить
поведение в реальной сети через полную репетицию успешных, отказных и
bounce-сценариев. ABI-проверки и совпадение хешей сборки поведенческую
корректность НЕ доказывают — репетиция обязательна.

## 2. Два этапа

| Этап | Где | Что даёт | Статус |
|---|---|---|---|
| A. Локальная эмуляция (sandbox) | CI / локально | быстрый прогон happy/failure/bounce-сценариев | Tolk suite проходит после установки закреплённого Acton 1.2.1 |
| B. Реальный testnet | GitHub Actions `deploy-testnet.yml` (workflow_dispatch) | core deployment через `deploy-testnet.yml`, затем Wallet → DeFi → Timelock через `deploy-modules-testnet.yml`; реальные транзакции и traces | ожидает запуска пользователем (см. раздел 5) |

## 3. Обязательные условия запуска этапа B (из ТЗ, п.3)

1. `owner_address` передаётся во входных данных workflow.
2. Ветка запуска входит в `BROADCAST_BRANCH_ALLOWLIST` (например `main`, `ai/testnet-broadcast`).
3. Баланс деплоера ≥ `min_deployer_balance_ton`, проверка `scripts/check_deployer_balance.py` (fail-closed).
4. `WALLET_MNEMONIC` — только GitHub Environment secret; не в `wallets.toml`, логах и `.env`.
5. Обязательный GitHub Environment `testnet` с branch policy.
6. В dry-run режиме при заданных `owner_address` и `stateinit_time` workflow рассчитывает
   StateInit-адреса всех четырёх контрактов без открытия ключа и без network calls.
7. Чистая воспроизводимая сборка конкретного release-коммита.

## 4. Состав репетиции

Три категории сценариев для каждого контракта — полный перечень в
[REHEARSAL_SCENARIO_MATRIX.md](REHEARSAL_SCENARIO_MATRIX.md):
- **4.1 Happy path** — минт/перевод/сжигание (Master, Wallet); позиции ликвидности,
  свопы, фармин (DeFi); отложенное исполнение после задержки (AdminTimelock);
  сверка getters со сгенерированными wrappers.
- **4.2 Failure paths** — неавторизованный админ-вызов; перевод с недостаточным
  балансом; исполнение timelock до истечения задержки / с неверным target;
  срабатывание source-level security invariants.
- **4.3 Bounce** — неверный формат сообщения / недостаточная цена газа → bounce;
  bounce-safe accounting в QuasarWallet; поведение Master и DeFi при получении
  bounce от других контрактов.

## 5. Как запустить этап B

1. На clean checkout выполнить `npm ci`, `python3 -m pip install -r requirements.txt`,
   `./scripts/setup-toolchain.sh` и `npm run build`.
2. Без секретов выполнить `npm run testnet:dry-run:all`. Скрипт использует owner из
   `website/deployment.json` и pinned `STATEINIT_TIME=1796515200`; явные значения можно
   передать как `OWNER_ADDRESS=<address> STATEINIT_TIME=<unix> MIN_DELAY=259200`.
3. Независимо сверить четыре рассчитанных адреса и зафиксировать входы, code hashes,
   StateInit hashes и статус уже существующего Master в evidence.
4. Положить `WALLET_MNEMONIC` в Environment secret `testnet` (Settings → Environments → testnet).
5. Пополнить деплоер-кошелёк ≥ `min_deployer_balance_ton` с testnet-крана.
6. Actions → `deploy-testnet` → Run workflow только для core, если нужен новый core deployment. Для уже активного core использовать `deploy-modules-testnet` и не переотправлять core.
7. Для module workflow дождаться успешного прогона; адреса появятся в workflow summary/logs и должны быть перенесены в утверждённый deployment evidence.
8. Прогнать репетиционные сценарии по матрице; собрать traces транзакций.
9. Собрать evidence JSON и выполнить `npm run testnet:rehearsal:check -- <evidence.json>`.

## 6. Критерии готовности репетиции

- Все сценарии матрицы имеют статус `PASS` в testnet (не только в эмуляторе).
- Traces транзакций приложены к отчёту.
- Отклонения от emulator-результатов задокументированы и разобраны.
- Публичные адреса owner/admin/guardian/treasury/oracle сверены с manifest; private
  keys и mnemonic отсутствуют в evidence.
- Валидатор rehearsal evidence завершился статусом `GO`.
