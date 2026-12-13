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

Классификация совпадений `multisig` / `threshold` / `signature` в `tolk/contracts/`:

| Класс | Совпадений | Что это |
|---|---|---|
| Порог набора подписантов | 0 | исполнение N-of-M внутри контракта |
| Экономический лимит | 9 | `buybackThreshold`, `cooldown`, `burnPercent` — лимиты buyback, не подписанты |
| Криптографическая подпись | 2 | поле `signature` кадра оракула, не набор ключей |

**F-6.1 (fact):** порогов набора подписантов в контрактах нет. Роль — один адрес, поэтому 3-of-5 / 2-of-3 / 1+ротация исполняются только кошельком-мультисигом снаружи контракта. Деплоем это не исправляется.

### 2.1 Исполнение мультисига: решение (a) / (b)

| Поле | Значение |
|---|---|
| Решение | `NOT_ENFORCED` — (b) политика не исполняется контрактами и помечена как таковая |
| Источник | `docs/gate6/signer-enforcement.json` |
| (a) `EXTERNAL_MULTISIG` | адрес роли = мультисиг-кошелёк; проверка требует `address`, `kind != EOA`, `code_hash` и уникальность адресов |
| (b) `NOT_ENFORCED` | `SIGNER_MULTISIG_POLICY.md` помечена как не исполняемая контрактами |
| Проверка адресов | NOT RUN — решение PENDING; при выборе (a) проверка падает fail-closed без адресов |

## 3. Сверка с политикой

Роли, найденные в таблице `docs/SIGNER_MULTISIG_POLICY.md`: AI oracle, emergency guardian, owner/admin, testnet deployer, treasury.

## 4. Результат машинной проверки

- structural check PASS (слоты и операции присутствуют) — **гейт 6 при этом остаётся OPEN — HUMAN**; PASS здесь не означает закрытие гейта.
- решение F-6.1: `NOT_ENFORCED`

## 5. Что остаётся человеку (Gate 6)

- [ ] Принять решение F-6.1: (a) внешний мультисиг или (b) политика не enforced — записать в `docs/gate6/signer-enforcement.json`.
- [ ] Развернуть мультисиги owner/admin 3-of-5, guardian 2-of-3, treasury 2-of-3.
- [ ] Подтвердить пороги чтением сети и записать адреса в evidence pack §4.
- [ ] Провести pause drill силами guardian на testnet.
- [ ] Зафиксировать `get_min_delay() >= 259200`.
- Ключи и мнемоники в репозиторий не попадают никогда (политика §2.1).
