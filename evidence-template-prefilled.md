# QUASAR Stage B — Evidence-шаблон (16 granular ID) — предзаполненная заготовка

Заполняется оператором по мере прогонов. Валидатор `scripts/testnet_rehearsal_check.ts`
требует каждый ID, tx hash и статус; семантику PASS для failure-сценариев
(«ожидаемый отказ воспроизведён») обеспечивает человек.

Общие поля:

| Поле | Значение |
|---|---|
| Release commit (40 симв.) | 15af814cba8e9933cd37ddbca6ad946c1f76c584 |
| Сеть | TON testnet |
| master (QuasarMasterCore) | kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei |
| wallet (QuasarWallet) | kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe |
| defi (QuasarDeFi) | kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY |
| timelock (QuasarAdminTimelock) | kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae |
| get_min_delay() | 259200 c (72 ч) — подтверждён ранее |
| StateInitTime | _заполнить_ |
| targetContract (master-сценарии) | QuasarMasterCore _или_ QuasarMaster — governance-решение |
| Deployer-кошелёк | disposable; mnemonic ТОЛЬКО в secret manager |
| b10-pre.json | путь + sha256 (после прогона run_b10_snapshot.sh) |
| Дата прогона | _заполнить_ |
| TONCENTER_API_KEY | используется из окружения; значение НЕ записывать. Ключ из скриншота засвечен в переписке — нажать Rotate в боте toncenter и использовать новый |

## Сценарии

| id | Контракт | Категория | Статус | tx hash | Exit code (ожид./факт.) | Trace link | observedAt (ISO) | Примечание |
|---|---|---|---|---|---|---|---|---|
| master-mint | master | happy | PENDING | | — | | | total_supply до/после |
| master-transfer | master | happy | PENDING | | — | | | балансы wallet до/после |
| master-burn | master | happy | PENDING | | — | | | supply delta |
| master-unauthorized-admin | master | failure | PENDING | | / | | | |
| wallet-transfer | wallet | happy | PENDING | | — | | | закрывает пробел B2 |
| wallet-insufficient-balance | wallet | failure | PENDING | | / | | | баланс не изменился |
| wallet-bounce-accounting | wallet | bounce | PENDING | | bounce | | | unchanged accounting |
| defi-liquidity | defi | happy | PENDING | | — | | | LP mint/burn, геттеры пула |
| defi-swap | defi | happy | PENDING | | — | | | minOut/deadline respected |
| defi-farming | defi | happy | PENDING | | — | | | farmInfo был = 0: сначала активация фермы |
| defi-bounce | defi | bounce | PENDING | | bounce | | | state unchanged |
| timelock-execute-after-delay | timelock | happy | PENDING | | — | | | elapsed ≥ 259200 c, queue-id |
| timelock-execute-too-early | timelock | failure | PENDING | | / | | | сделать ДО ожидания |
| timelock-invalid-target | timelock | failure | PENDING | | / | | | |
| all-invalid-message | master+wallet+defi | failure | PENDING | | // | | | по каждому адресу |
| all-underfunded-bounce | master+wallet+defi | bounce | PENDING | | — | | | балансы неизменны |

## B10 reconciliation

| Поле | Значение |
|---|---|
| Baseline (b10-pre.json) | _после capture_ |
| Diff-отчёт | _после compare_ |
| state / code_hash hard-check | _unchanged / изменилось (прогон недействителен)_ |
| Необъяснённые дельты | _0 / перечислить_ |

## Приложения

- [ ] Stage A dry-run запись (PASS / документированный SKIP)
- [ ] Second-operator Stage A повтор (заготовка гейта 3)
- [ ] Governance-запись об одобрении репетиции (scope: testnet only)
- [ ] Доказательство ротации секретов (даты revoke/new, БЕЗ самих значений)
- [ ] stateInitTime + targetContract
- [ ] Валидатор `scripts/testnet_rehearsal_check.ts`: вывод (GO/FAIL)

## Остаются открытыми (люди, не код)

Гейт 3 (второй оператор), 4 (ревью Tolk, ревьюер ≠ автор), 6 (multisig on-chain),
11 (мониторинг), 13 (5 approvals после 3/4/6/8), 16 (аудит), 17 (mainnet decision),
18 (GitHub Pages, не блокер).
