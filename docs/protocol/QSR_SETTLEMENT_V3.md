# QSR Settlement v3 — протокольное решение по T-34

Дата: 2026-11-29  
Статус: принято, реализуется в ветке `fix/issue-300-settlement-v3`  
Область: `QuasarDeFi`, `QuasarWallet`, `QuasarMaster`, `QuasarCommon`

## 1. Почему нужен новый протокол

`docs/ISSUE_300_AUDIT_2026-11-29.md` фиксирует незакрытый T-34: у
`pendingQsrSwap` нет deadline и нет согласованного между Master и DeFi
timeout/cancel перехода. Дополнительный разбор текущего кода выявил ещё три
дефекта того же класса, которые не были зафиксированы в аудите.

### F-1. Глобальный lock делает пул уязвимым к постоянному DoS

`requireNoPendingQsrSwap` блокирует `AddLiquidity`, `RemoveLiquidity`,
`SwapToTon`, `SwapToQsr` и исполнение buyback, пока `pendingQsrSwap.status != 0`.
Перевод QSR пользователю уходит из pool wallet в чужой jetton wallet. Если
callback (`TokenExcesses` или `PayoutFailed`) не пришёл, запись остаётся
`status = 1` навсегда, и пул перестаёт обслуживать reserve-mutating операции.
Стоимость атаки — один swap.

### F-2. Revert в обработчике buyback уничтожает QSR и навсегда блокирует buyback

`TokenNotification` с buyback-маркером сразу вызывает `executeBuybackSwap`,
который содержит `assert (qsrIn * 10000 <= qsrBefore * s.maxTradeBps) throw 1013`
и другие проверки. Если проверка не проходит (например, накопленный
`buybackPool` больше 1% резерва при `buybackBurnPercent < 100`), транзакция
DeFi откатывается целиком:

- jetton уже зачислен pool wallet (это отдельная транзакция кошелька), но в
  `qsrReserve` DeFi он не попал — QSR выпадает из учёта;
- `TokenNotification` уходит в bounce, но `QuasarWallet` не умеет обрабатывать
  bounce этого opcode (`BounceOpToHandle` = `InternalTransfer | FeeTransfer |
  BurnNotification`) и сам падает;
- Master никогда не получает терминального ответа, поэтому
  `buybackSwapPending` остаётся больше нуля навсегда и новые buyback
  запрещены.

Это достижимо одной легитимной командой `TriggerBuyback`, без атакующего.

### F-3. `CancelBuybackSwap` создаёт расхождение учёта Master/DeFi

`CancelBuybackSwap` очищает master-side `buybackSwapPending`, но не сообщает
DeFi ничего. Если после отмены DeFi всё же исполнит buyback и пришлёт
`BuybackTon`, Master отклонит сообщение; bounce вернёт TON в DeFi, а QSR
останется в резерве пула. Master теряет QSR, а отмена не является
согласованной.

### F-4. Единственный слот отложенного buyback — не очередь

`deferredBuyback` хранит ровно одно уведомление. Вторая buyback-notification
при занятом слоте отклоняется (`throw 1240`), а если слот «завис» из-за
F-1, buyback-путь блокируется навсегда.

## 2. Принципы

1. **Ни один кросс-контрактный перевод QSR не находится в неопределённом
   состоянии.** Пока QSR не передан получателю, он хранится на кошельке пула
   (escrow) и принадлежит beneficiary по учёту, а не «в полёте».
2. **Каждое уведомление имеет ровно один терминальный ответ.**
   Master→DeFi buyback: `BuybackTon` (исполнено) либо `BuybackHeld` (принято и
   удерживается). DeFi→wallet payout: `PayoutEscrowed` (принято) либо bounce
   (отклонено).
3. **Timeout не двигает стоимость.** Разрешающее сообщение по таймауту только
   читает состояние кошелька и закрывает запись; оно никогда не возвращает
   резерв, не выплачивает TON и не создаёт QSR.
4. **Никакого глобального lock.** Каждый swap учитывается отдельно по
   `swapId`; параллельные операции не блокируют друг друга.
5. **Обработчик входящего уведомления не делает revert на валидном
   сообщении.** Если операция невозможна, состояние удерживается и
   подтверждается отправителю.

## 3. Модель escrow

QSR-выплата пользователю становится **escrow-записью на кошельке пула**, а не
прямой отправкой в чужой кошелёк.

```
DeFi                      pool wallet                     beneficiary
 |  PoolPayout(id,amt,dest)   |                                 |
 |--------------------------->|                                 |
 |                            | escrow[id] = {amt, dest}        |
 |   PayoutEscrowed(id,amt)   |  (balance -= amt)               |
 |<---------------------------|                                 |
 |  swap settled              |                                 |
 |                            |      ClaimPoolPayout(id,dst)    |
 |                            |<--------------------------------|
 |                            |  InternalTransfer(marked id)    |
 |                            |-------------------------------->| destination wallet
 |                            |   TokenExcesses(marked id)      |
 |                            |<--------------------------------|
 |                            | escrow deleted                  |
 |                            |   PayoutDelivered(id,amt)       |
 |                            |-------------------------------->|
```

Свойства:

- QSR не покидает кошелёк пула до явного claim. Пока escrow активен,
  beneficiary может получить его в любой момент; средства не могут быть
  потеряны из-за недоступного получателя.
- Повторный claim запрещён, пока предыдущая попытка в полёте
  (`pendingPoolPayoutClaims[id]`).
- Bounce попытки **не двигает баланс**: сумма уже списана в escrow, поэтому
  повторное зачисление было бы двойным учётом. Сбрасывается только маркер
  попытки (`pendingPoolPayoutClaims`), а escrow сохраняется — claim можно
  повторить на другой адрес.
- `PayoutDelivered`/`PayoutFailed` — best-effort уведомления beneficiary; они не
  двигают стоимость и отправляются с `IGNORE_ERRORS`.
- `PayoutEscrowed` — value-critical подтверждение, отправляется атомарно: если
  его нельзя отправить, транзакция кошелька откатывается, а `PoolPayout`
  приходит в DeFi как bounce.

## 4. Состояния swap

| status | Значение | Терминальность |
| --- | --- | --- |
| 1 | `PoolPayout` отправлен, escrow ещё не подтверждён | нет; закрывается `PayoutEscrowed` или bounce |
| 2 | QSR-нога отклонена, TON можно вернуть или повторить | да для QSR; TON закрывается `ClaimSwapTonRefund` или `RetrySwapQsr` |

Запись `pendingQsrSwaps[swapId]` содержит `beneficiary`, `destination`,
`tonIn`, `qsrOut`, `feeQsr`, `status`, `createdAt`. Она **не блокирует** другие
операции.

`ResolveQsrSwap{swapId}` (permissionless после `QSR_SWAP_TIMEOUT`) отправляет
`QueryPoolPayout` на кошелёк пула и закрывает запись только при подтверждённом
escrow (`state = 1`) или при `state = 0` (escrow уже доставлен и удалён). При
`state = 2` (claim в полёте) запись сохраняется. Probe требует минимум 0.05 TON
от вызывающего и проверяет, что входящий value покрывает 0.02 TON query envelope,
fee reserve, storage reserve, `tonReserve` и `tonClaimsHeld`. Недофинансированный
вызов завершается до отправки сообщения. Pool assets не оплачивают permissionless
probe; сам probe не меняет QSR/TON reserve accounting.

## 5. Buyback

- `TokenNotification` с маркером от pool wallet никогда не приводит к revert.
- Если buyback исполним — `BuybackTon` (как раньше).
- Если нет (нарушение `maxTradeBps`, пустой `tonReserve`, нулевой выход) —
  QSR зачисляется в `qsrReserve`, записывается `heldBuybacks[queryId]`, Master
  получает `BuybackHeld{queryId, amount}` и очищает `buybackSwapPending`.
- `ExecuteHeldBuyback{queryId}` (permissionless) исполняет удержанный buyback,
  когда условия позволяют.
- Отдельный возврат удержанного QSR (`RefundHeldBuyback`) **не реализован**:
  сумма уже зачислена в `qsrReserve`, а второй value-moving leg (возврат в
  Master) потребовал бы ещё одного терминального подтверждения и создал бы
  ровно ту проблему расхождения учёта, из-за которой удалён
  `CancelBuybackSwap`. Удержанный buyback исполняется позже через
  `ExecuteHeldBuyback`, когда пул снова способен его поглотить.
- `CancelBuybackSwap` удаляется: терминальный ответ (`BuybackTon` либо
  `BuybackHeld`) делает отдельную отмену ненужной и опасной (F-3).

## 6. Совместимость и storage

- Версия recovery-блока DeFi повышается до `3`. Decoder принимает `1` и `2`
  (single-slot `pendingQsrSwap` + `deferredBuyback`) и переносит незавершённый
  swap в новую map-структуру, а активный `deferredBuyback` — в `heldBuybacks`.
- Layout `QuasarWalletStorage` расширяется: `pendingPoolPayoutClaims` и
  `poolPayoutSeq` в payout-tail. Это **несовместимо** с уже развёрнутыми
  кошельками; проект не имеет production-деплоя, cutover выполняется fresh
  StateInit.
- Любое изменение кода меняет code hash и адреса производных контрактов.
  Deployment остаётся NO-GO до независимого аудита и testnet rehearsal.

## 7. Статус реализации

Реализовано в ветке `fix/issue-300-settlement-v3`:

- `QuasarWallet`: escrow в `PoolPayout`, `ClaimPoolPayout`, `QueryPoolPayout`,
  bounce без двойного зачисления, `PayoutDelivered`/`PayoutFailed` как
  best-effort уведомления.
- `QuasarDeFi`: storage v3 (`pendingQsrSwaps` map, `lastQsrSwapId`,
  `heldBuybacks`), `PayoutEscrowed`/`PoolPayoutState`/`ResolveQsrSwap`,
  `ExecuteHeldBuyback`, `qsrSwapByPayout` для обратного поиска
  payout → swap, удалён глобальный lock.
- `QuasarMaster`: `CancelBuybackSwap` удалён, добавлен `BuybackHeld`
  (+`EventBuybackHeld`), `BuybackTon` принимает proceeds исполненного
  удержанного buyback при `buybackSwapPending == 0`.

Проверено тестами (Acton, 100 тестов): escrow accept/bounce, claim
success/bounce/retry, авторизация claim, дубликаты и подделки callback'ов,
`ResolveQsrSwap` до/после таймаута, параллельные payout'ы, held buyback,
legacy v1/v2 fixtures, `BuybackHeld` и unsolicited `BuybackTon` на Master.

## 8. Приёмка

- Acton traces: escrow accept/bounce, claim success/bounce/replay, параллельные
  payout'ы, `ResolveQsrSwap` до/после таймаута, buyback executed/held, legacy
  cell fixtures v1/v2, stale/duplicate callbacks.
- Инварианты: `qsrReserve + escrow + claims` не создаёт QSR; `tonReserve`
  покрывает `tonClaimsHeld`; `buybackSwapPending` всегда терминально
  очищается.
- ABI snapshots, build hashes, `docs/TASKS.md`, `docs/TON_CONFORMANCE_MATRIX.md`
  обновлены; полный CI-гейт зелёный.

Не входит в эту работу и остаётся открытым: независимый внешний аудит,
testnet rehearsal, page-by-page классификация документации (DOC-01/DOC-02),
экономическая политика T-33 (design-only). Deployment остаётся NO-GO.

## 9. Дополнение: integration gaps, закрытые перед testnet rehearsal

Сверка `main` (`9f17edb`) после PR #386 выявила четыре пути, которые не были
покрыты принятой моделью. Все четыре закрыты без изменения базовой модели
escrow/held buyback.

### F-5. Settlement не принимал перенаправленный claim

`RetrySwapQsr` переписывает `destination` и выдаёт новый `payoutId`, после чего
кошелёк пула escrow'ит сумму для **нового** адреса. `settleQsrEscrow` требовал
`swap.beneficiary == beneficiary`, то есть принимал только исходный адрес:
подтверждение `PayoutEscrowed` для перенаправленного claim отклонялось
(`throw 1258`), запись оставалась `status = 1`, а `ResolveQsrSwap` просил у
кошелька `QueryPoolPayout` по `swapId` вместо фактического `payoutId`.

Исправление: подтверждение и probe принимают либо `beneficiary`, либо
`destination`; проверка эскроу идёт по `swap.payoutId`, а `PoolPayoutState`
находит запись по swap id **или** по payout id и удаляет её по `swap.swapId`.

### F-6. Двухслотовый tombstone buyback терял TON

`executeBuybackSwap` дебетовал `tonReserve` и запоминал только `pending` и
`prev`. Третий принятый buyback вытеснял первый, поэтому его поздний bounce
попадал в ветку `emitUnknownBuybackBounce`: уже списанный TON не возвращался в
`tonReserve`, а `feeAccumulatedTon` оставался завышенным. Это достижимо легально
через `ExecuteHeldBuyback` параллельно с новым buyback.

Исправление: `buybackTombstones: map<queryId, {tonOut, fee, qsrIn}>` в recovery
v4. Bounce закрывает запись по собственному tombstone; слоты `pending`/`prev`
сохранены только как совместимость с recovery v1–v3.

### F-7. Custody escrow Master не подтверждался

Кошелёк Master escrow'ит `PoolPayout` и отправляет `PayoutEscrowed`, но
`QuasarMaster` не принимал этот opcode. Запись в `pendingMasterPayouts`
оставалась навсегда: `custodyBalance` уже списан, payout не settled и не
восстанавливаем, поэтому поздний bounce классифицировался как неизвестный.
Баланс оказывался размазан между двумя учётами.

Исправление: `PayoutEscrowed` в `AllowedMessageToQuasarMaster`. Обработчик
принимает только собственный кошелёк Master, сверяет сумму и удаляет запись:
escrow становится claim'ом бенефициара, обязательство Master закрыто.
Дубликаты и чужие подтверждения инертны.

### F-8. `ResolveQsrSwap` не проверял владельца записи

Timeout-переход закрывал swap без сверки того, что кошелёк действительно держит
эскроу по текущему payout id. Теперь probe адресуется `swap.payoutId`, а
`state = 2` (claim в полёте) по-прежнему сохраняет запись, не двигая стоимость.

### Приёмка

`acton test`: **112 passed in 8 files** (было 109). Новые regressions:
перенаправленный claim после `RetrySwapQsr` (settle + claim + доставка на новый
адрес), три последовательных buyback с bounce первого и replay, custody
`PayoutEscrowed` на Master (подделка отклоняется, валидное подтверждение без
записи инертно). ABI snapshot `QuasarMaster` и `docs/build-hashes.json`
перегенерированы; `sync_acton.py --check`, `acton fmt --check`, `acton check`,
`abi:dapp` зелёные.

Deployment остаётся **NO-GO**: testnet rehearsal и независимый внешний аудит
не проводились.
