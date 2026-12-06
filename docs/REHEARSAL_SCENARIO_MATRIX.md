# QUASAR — Матрица репетиционных сценариев testnet

Дата: 2026-12-06. Статусы:
`PASS` — пройден; `FAIL` — провален; `BLOCKED` — заблокирован в среде;
`PENDING` — ожидает testnet-прогона (workflow_dispatch).

Состояние на сегодня: сборка Tolk требует CLI `acton`, отсутствующий в среде,
поэтому эмуляторные прогоны контрактов заблокированы на этапе сборки;
выполнены только тесты миграционных скриптов, не зависящие от Tolk-сборки.
Testnet-статусы появятся после ручного запуска `deploy-testnet.yml`.

| # | Контракт | Категория | Сценарий | Эмулятор | Testnet |
|---|---|---|---|---|---|
| 1 | QuasarMaster | happy | минт | BLOCKED (acton) | PENDING |
| 2 | QuasarMaster | happy | перевод | BLOCKED (acton) | PENDING |
| 3 | QuasarMaster | happy | сжигание | BLOCKED (acton) | PENDING |
| 4 | QuasarMaster | failure | неавторизованный админ-вызов | BLOCKED (acton) | PENDING |
| 5 | QuasarWallet | happy | перевод | BLOCKED (acton) | PENDING |
| 6 | QuasarWallet | failure | перевод при недостаточном балансе | BLOCKED (acton) | PENDING |
| 7 | QuasarWallet | bounce | bounce-safe accounting при возврате сообщения | BLOCKED (acton) | PENDING |
| 8 | QuasarDeFi | happy | создание позиции ликвидности | BLOCKED (acton) | PENDING |
| 9 | QuasarDeFi | happy | своп | BLOCKED (acton) | PENDING |
| 10 | QuasarDeFi | happy | фармин | BLOCKED (acton) | PENDING |
| 11 | QuasarDeFi | bounce | обработка bounce от другого контракта | BLOCKED (acton) | PENDING |
| 12 | QuasarAdminTimelock | happy | исполнение после истечения задержки | BLOCKED (acton) | PENDING |
| 13 | QuasarAdminTimelock | failure | исполнение до истечения задержки | BLOCKED (acton) | PENDING |
| 14 | QuasarAdminTimelock | failure | исполнение с неверным target | BLOCKED (acton) | PENDING |
| 15 | все | failure | неверный формат сообщения → отклонение/инвариант | BLOCKED (acton) | PENDING |
| 16 | все | bounce | сообщение с недостаточной ценой газа → bounce учтён | BLOCKED (acton) | PENDING |

## Отдельно выполненное (эмуляция, @ton/sandbox)

Вне состава QUASAR-контрактов, как smoke-проверка инфраструктуры деплоя:
мини-контракт-счётчик (Tact) — деплой-сообщение, инкремент, чтение геттера —
2/2 теста PASS. Это проверяет цепочку «кошелёк v4 → testnet broadcast → чтение
состояния», но не заменяет репетицию контрактов QUASAR.
