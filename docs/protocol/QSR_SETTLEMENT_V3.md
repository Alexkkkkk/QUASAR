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
`state = 2` (claim в полёте) запись сохраняется. Стоимость не двигается.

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
