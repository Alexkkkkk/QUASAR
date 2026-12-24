# Остаточный аудит QUASAR — 2026-12-24

> Read-only аудит исходников и release evidence. Это не независимый аудит безопасности, не подтверждение готовности к mainnet и не разрешение на on-chain операции. База исходников: `main` на `e810c17af72cc75e01240ce7e9867fae07cb953d`. Изменения этого отчёта документационные; код контрактов, ABI, storage layout, deployed addresses и deployment metadata не меняются.

## 1. Граница между deployed core и legacy master

Согласно `docs/TESTNET_REHEARSAL_EVIDENCE.md` и `docs/CORE_VS_LEGACY_MIGRATION.md`, testnet deployment использует `QuasarMasterCore` по адресу `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`. Его входная поверхность ограничена `Mint`, `BurnNotification` и `ProvideWalletAddress`; в нём нет legacy governance, AI, staking, vesting, referrals или buyback.

`tolk/contracts/QuasarMaster.tolk` — отдельная legacy implementation и не является контрактом по опубликованному адресу MasterCore. Поэтому findings ниже по legacy Master нельзя представлять как доказанные уязвимости текущего deployed core. И наоборот, прохождение тестов legacy Master не закрывает Gate 8 для deployed core.

## 2. Mint bounce accounting

### 2.1 Deployed `QuasarMasterCore`

В `tolk/contracts/QuasarMasterCore.tolk` обработчик `Mint` сначала увеличивает `totalSupply`, затем отправляет `InternalTransfer` в вычисленный wallet. Внутреннее сообщение использует фиксированный query ID `uint64.max`. `onBouncedMessage` намеренно ничего не меняет. Тест `test core bounce: a bounced mint transfer does not roll supply back` описывает этот сценарий и проверяет, что после успешного `Mint` supply остаётся увеличенным. Однако тест не делает отдельного assertion на bounced `InternalTransfer` в trace. Поэтому поведение обработчика (no-op) подтверждено исходником, а фактическая доставка bounce в этом конкретном тесте недостаточно явно проверена.

**Следствие:** если mint-transfer не приводит к зачислению в wallet, getter supply всё равно учитывает выпуск. Это accounting/design risk для сценария неуспешного wallet deployment или доставки, а не доказательство возможности внешнего произвольного уменьшения/увеличения supply. Нельзя утверждать, что supply равен сумме фактических wallet balances в таком сценарии без отдельной reconciliation-модели.

Core уже развёрнут и не имеет upgrade hook. Исправление внутри него потребовало бы нового поколения кода/адреса и согласованного плана перехода; текущий deployed state менять нельзя. Любой новый дизайн должен коррелировать каждый mint с уникальным ID, ожидаемым wallet и amount, а bounce учитывать одноразово. Это направление проектирования, не готовая миграция и не предложение менять текущий storage.

### 2.2 Legacy `QuasarMaster`

Legacy `sendMint` также использует общий `MINT_QUERY_ID = 18446744073709551615`. В `onBouncedMessage` ветка `InternalTransfer` уменьшает supply, если query ID совпадает и текущий supply не меньше amount. Для этой mint-ветки нет отдельной pending mint-записи, проверки ожидаемого wallet отправителя или tombstone одноразового погашения.

Тест `tolk/tests/master-mint-bounce.test.tolk` вручную строит bounce body с префиксом `0xffffffff` и вызывает Acton bounced dispatch. Существующий replay assertion выполняется после единственного mint, когда первый bounce уже обнулил supply; он не моделирует повтор при наличии оставшегося supply от другого mint. В комментарии helper прямо указано, что это проверка dispatch, а не сетевого происхождения bounce.

**Классификация:** synthetic-handler replay / defense-in-depth и неполное регрессионное покрытие. Внешне воспроизводимый replay настоящего TON bounce этим тестом не доказан. Отсутствие sender check само по себе не доказывает spoofability protocol-bounced message. До отдельного threat model и подтверждения поведения TON нельзя объявлять это live exploit.

**Безопасное следующее исследование:** отдельная модель двух последовательных mint, bounce первого, остатка supply и повторной подачи synthetic bounce; отдельно — документирование гарантий происхождения bounce на сетевом уровне. Не внедрять pending map или новые storage поля без migration review: `QuasarMaster` имеет versioned Tolk layout и комментарий о несовместимости с deployed Tact state.

## 3. Legacy AI heartbeat при выключенном AI

В `AiHeartbeat` проверяется `in.senderAddress == s.ai.aiOracle` (иначе exit 1182), затем вызывается `freshAiQuery` и обновляется только `lastHeartbeat`. Проверки `s.ai.aiEnabled` здесь нет. Большинство mutating legacy AI handlers используют `requireAi`, который требует одновременно совпадения oracle sender и `aiEnabled`.

Heartbeat не меняет параметры экономики, pause, minting, oracle или governance; он обновляет liveness timestamp, который читается через `is_ai_alive()`. Поэтому это не подтверждённый обход авторизации на изменение состояния экономики.

**Нужна policy-решение:** означает ли выключение AI полный запрет любых сообщений oracle или только остановку AI actions при сохранении liveness telemetry? В первом случае heartbeat должен fail closed при выключенном AI; во втором текущее разделение разумно, но его надо явно описать и покрыть тестом. Без согласованной семантики контракт не менялся.

## 4. `ProposeWalletCode` — ABI есть, операция fail-closed

В legacy `QuasarMaster.tolk` ABI message `ProposeWalletCode` существует. Handler проверяет owner, затем всегда бросает exit 1172. Текстовая команда `Apply Wallet Code` также проверяет owner и бросает 1045. Поля `pendingWalletCode` и `walletCodeAt` присутствуют в storage serialization и getters; команда Cancel может очистить pending state, но активного proposal/apply пути нет.

**Классификация:** намеренно/фактически неподдерживаемая операция, а не открытая privilege escalation. ABI может создавать впечатление поддерживаемой функции, хотя handler fail-closed. Не реализовывать смену wallet code без анализа детерминированных wallet addresses, балансов существующих wallet, совместимости TEP-74, storage поколения и миграции; замена wallet code меняет derivation новых адресов и не переносит старые balances.

## 5. Gate 8 — конкретные незакрытые условия

По текущим `docs/REHEARSAL_SCENARIO_MATRIX.md`, `docs/GATE8_REHEARSAL_CHECKLIST.md` и `scripts/testnet_rehearsal_check.ts`:

- B5–B10 остаются `PENDING`; локальные Acton tests не являются on-chain evidence.
- Машинный валидатор требует 16 granular scenario IDs, тогда как матрица группирует проверки в B1–B10. Crosswalk уже существует в `docs/gate8/scenario-crosswalk.json`; её структура и покрытие проверяются `scripts/check_gate8_crosswalk.py` и `tests/test_gate8_crosswalk.py` (команда `npm run gates:check`). Это закрывает только соответствие ID, но не создаёт on-chain evidence и не переводит B5–B10 из `PENDING`.
- Для `master-*` target закреплён как deployed `QuasarMasterCore`, а не legacy `QuasarMaster`.
- `QuasarAdminTimelock.get_min_delay() = 259200` секунд: queue/too-early/execute должны быть разнесены по времени; успешный execute требует не менее 72 часов ожидания.
- DeFi/Timelock адреса зависят от `STATEINIT_TIME`; его надо зафиксировать в evidence.
- До первой функциональной транзакции требуется B10 baseline по всем четырём адресам (MasterCore, Wallet, DeFi, Timelock), затем zero-unexplained-deltas reconciliation.
- Evidence должен включать все 16 уникальных ID, transaction hashes, trace evidence, наблюдённые времена, code/StateInit hashes, пять различных публичных ролей и три человеческих подтверждения (security review, key verification, independent rehearsal).
- Структурный `GO` валидатора необходим, но недостаточен; Gate 8 закрывают люди после независимой сверки. Нельзя менять Gate 8 на CLOSED только по CI или emulator tests.

Никакой Gate 8 транзакции, baseline capture с API key или broadcast в рамках этого аудита не выполнялся. Не использовались и не запрашивались секреты.

## 6. Рекомендуемый порядок закрытия

1. Утвердить policy по heartbeat при выключенном AI и записать решение; только затем добавлять соответствующий тест/изменение.
2. Для legacy mint bounce завершить protocol-level threat model и тестовый gap analysis; не называть synthetic replay эксплойтом без доказательства внешней достижимости.
3. Для Core bounce принять явное accounting-решение для нового поколения; текущий deployed Core считать неизменяемым.
4. Оставить `ProposeWalletCode` fail-closed до отдельного wallet migration design; ABI/documentation должны ясно обозначать unsupported status.
5. Для Gate 8 повторно прогнать crosswalk validator и Stage A dry-run на выбранном release commit чистым checkout вторым оператором; затем только после отдельного governance approval планировать testnet rehearsal, 72-часовой timelock и evidence pack.

## 7. Изменения и ограничения этого отчёта

- Изменён только этот документ.
- Нет изменений `tolk/contracts/**`, ABI, storage layout, generated artifacts, addresses, `website/deployment.json` или secrets.
- Нет signing, deploy, mint, burn, transfer, broadcast, RPC rehearsal или иных on-chain действий.
- Этот отчёт не закрывает Issue #411, Gate 8 или mainnet readiness.
