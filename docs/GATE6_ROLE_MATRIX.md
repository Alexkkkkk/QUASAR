# Gate 6 — матрица ролей: политика против кода

> Файл сгенерирован `scripts/check_signer_policy_roles.py --write`.
> Он фиксирует наличие ролей и операций в исходниках и **не** подтверждает
> развёрнутый мультисиг, пороги on-chain или владение ключами. Gate 6
> остаётся `OPEN — HUMAN`.

## 1. Роли и операции

| Роль | Контракт | Слот | Операция | Требование политики | Примечание |
|---|---|---|---|---|---|
| owner/admin | `QuasarMaster.tolk` | `owner` (L452) | `AcceptOwner` (L29) | 3-of-5, вызовы только через timelock, delay >= 259200 c | смена владельца идёт через двухшаговую передачу ProposeOwner -> AcceptOwner |
| owner/admin | `QuasarAdminTimelock.tolk` | `admin` (L46) | `QueueAdminCall` (L12) | 3-of-5, вызовы только через timelock, delay >= 259200 c | привилегированный вызов ставится в очередь timelock |
| emergency guardian | `QuasarMaster.tolk` | `guardian` (L206) | `GuardianPause` (L159) | 2-of-3, отдельный набор ключей, пауза/отмена без mint и вывода | guardian может ставить паузу отдельной операцией |
| treasury | `QuasarMaster.tolk` | `treasury` (L120) | `treasuryPayout` (L3226) | 2-of-3, только приём, без админ-вызовов | казна получает выплаты, админ-вызовов не подписывает |
| AI oracle | `QuasarMaster.tolk` | `oracleAddress` (L115) | `AiAnomalyAlert` (L38) | 1 подписант, ротация <= 90 дней, лимиты в контракте | оракул подаёт сигналы, админ-прав нет |
| AI oracle (отзыв) | `QuasarMaster.tolk` | `OwnerOverride` (L163) | `OwnerOverride` (L163) | — | подписанные действия оракула обратимы владельцем |

## 2. Где исполняются пороги

Совпадения по `multisig` / `threshold` / `signature` в `tolk/contracts/`: QuasarMaster.tolk:102:threshold, QuasarMaster.tolk:196:threshold, QuasarMaster.tolk:374:threshold, QuasarMaster.tolk:2566:threshold, QuasarMaster.tolk:2571:threshold, QuasarMaster.tolk:2578:threshold.

**F-6.1 (изменено):** найдены совпадения в контрактах — проверить вручную, относятся ли они к порогам подписантов или к экономическим лимитам (buyback / veto).

## 3. Сверка с политикой

Роли, найденные в таблице `docs/SIGNER_MULTISIG_POLICY.md`: AI oracle, emergency guardian, owner/admin, testnet deployer, treasury.

## 4. Результат машинной проверки

- PASS: все ожидаемые слоты и операции присутствуют.

## 5. Что остаётся человеку (Gate 6)

- [ ] Развернуть мультисиги owner/admin 3-of-5, guardian 2-of-3, treasury 2-of-3.
- [ ] Подтвердить пороги чтением сети и записать адреса в evidence pack §4.
- [ ] Провести pause drill силами guardian на testnet.
- [ ] Зафиксировать `get_min_delay() >= 259200`.
- Ключи и мнемоники в репозиторий не попадают никогда (политика §2.1).
