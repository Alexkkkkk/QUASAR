# Gate 11 — runbook мониторинга и alarm drill

Спек: `docs/MONITORING_SPEC.md`. Конфиг: `monitoring/monitoring.example.json`.
Проверка конфига: `python3 scripts/validate_monitoring_config.py monitoring/monitoring.example.json`
(уже зелёная). Сверка «каждый монитор -> раздел runbook»: `python3 scripts/monitoring_drill_readiness.py`.

Все мониторы read-only: только публичные геттеры и индексация транзакций, без ключей.

## 1. Заполнение адресов (оператор)

1. Взять адреса из согласованного `website/deployment.json`.
2. Подставить в `monitoring/monitoring.example.json`: `contracts.master`, `contracts.wallet`,
   `contracts.defi`, `contracts.adminTimelock`, `roleWallets.*`.
3. Оставить `null` в `roleWallets`, если мультисиг ещё не развёрнут — молчаливая
   подстановка чужого адреса запрещена.
4. Прогнать валидатор; он падает fail-closed на non-HTTPS, дублях id и битом cadence.

## 2. Мониторы: алерт -> первое действие

### jetton-supply
- Триггер: `supply_delta_unexplained_or_above_cap` (CRIT, 60 c).
- Первое действие: сверить `get_jetton_data().total_supply` с суммой mint/burn за окно.
- Эскалация: при необъяснимой дельте — guardian pause + инцидент в evidence pack §5.
- Доказательство drill: скриншот дельты и строка лога с обоими значениями.

### custody-outgoing
- Триггер: `any_outgoing_tx` из role-кошелька (CRIT, 5 мин).
- Первое действие: подтвердить, что транзакция не согласована, проверить подписантов.
- Эскалация: считать компрометацией ключа по политике `SIGNER_MULTISIG_POLICY.md` §4.
- Доказательство drill: tx hash и время обнаружения (лаг < 5 мин).

### timelock-delay
- Триггер: `get_min_delay` < 259200 c (CRIT, 60 c).
- Первое действие: остановить любые admin-вызовы до выяснения.
- Эскалация: инцидент; изменение delay возможно только через timelock.
- Доказательство drill: значение геттера до и после подмены конфига.

### timelock-early-execute
- Триггер: `execute_before_delay` (CRIT, 60 c).
- Первое действие: проверить, что контракт отклонил вызов (exit code в trace).
- Эскалация: если вызов прошёл — критический инцидент, pause, ревью кода.
- Доказательство drill: trace с abort-кодом.

### pool-reserve-drift
- Триггер: `invariant_drift` между двумя проверками (CRIT, 60 c).
- Первое действие: пересчитать инвариант CPMM по резервам пула.
- Эскалация: сопоставить с LP-операциями; при расхождении — pause DeFi-путей.
- Доказательство drill: два замера резервов с эпсилоном.

### pending-payout-growth
- Триггер: `unbacked_growth` (HIGH, 5 мин).
- Первое действие: сверить рост обязательств с депозитами в том же окне.
- Эскалация: заморозить новые payout-claim до сверки.
- Доказательство drill: таблица «обязательства / депозиты» за окно.

### bounce-rate
- Триггер: `threshold` > 10 bounce/час (HIGH, 60 c).
- Первое действие: разобрать bounce-флаги по контрактам.
- Эскалация: любой bounce на admin-сообщениях — CRIT.
- Доказательство drill: синтетический bounce на тестовом аккаунте.

### admin-direct-send
- Триггер: `privileged_op_bypassing_timelock` (CRIT, 60 c).
- Первое действие: подтвердить, что op не шёл через `QueueAdminCall`.
- Эскалация: трактовать как инцидент (политика §2.3), pause, разбор.
- Доказательство drill: разбор трассы, где admin-op идёт напрямую.

### oracle-frame-freshness
- Триггер: `stale_or_signer_mismatch` (HIGH, 5 мин).
- Первое действие: сверить интервал кадров и подписанта с ожидаемым ключом.
- Эскалация: при mismatch — отозвать ключ оракула через owner-путь.
- Доказательство drill: два кадра с разными подписантами.

### self-freshness
- Триггер: `fetch_failure_stale` после 2 циклов (HIGH, 60 c).
- Первое действие: проверить доступность API и rate limit.
- Эскалация: fail-visible обязателен — монитор не показывает последние значения молча.
- Доказательство drill: остановить fetcher, алерт обязан сработать.

## 3. Drill-прогон (оператор, testnet)

1. Синтетический алерт в маршрут on-call: доставка подтверждена.
2. Stale-data: убить fetcher на 3 цикла, зафиксировать срабатывание `self-freshness`.
3. Timelock-delay: подменить конфиг на 60 c, убедиться, что `timelock-delay` падает.
4. Custody: тестовая исходящая tx с disposable-кошелька, замер лага.
5. Записать в evidence pack §5: время, монитор, лаг, ссылка на алерт, runbook-якорь.

## 4. Границы

- Runbook не доказывает, что мониторинг развёрнут; это делает оператор.
- Ни один монитор не имеет права подписи и не хранит ключи.
