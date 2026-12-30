# Offline bootstrap plan for a fresh disposable TON testnet

> Статус: **план для отдельного чистого disposable testnet**, не описание текущего testnet deployment. Документ не отправляет транзакции, не подписывает payloads, не публикует адреса и не разрешает mainnet.
>
> **Уточнение статуса:** в `docs/TESTNET_REHEARSAL_EVIDENCE.md` и `docs/CORE_VS_LEGACY_MIGRATION.md` уже зафиксированы активные Tolk testnet аккаунты `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi` и `QuasarAdminTimelock`. Поэтому утверждение, что у QUASAR ещё не было deployment, неверно для текущего состояния репозитория. Этот план применим только к новому disposable окружению с новым manifest/StateInit; он не отменяет и не заменяет существующие deployment evidence.

## 1. Область и отличие от state migration

Текущая опубликованная testnet-линейка — Tolk/Acton; её адреса и исторические наблюдения перечислены в `docs/TESTNET_REHEARSAL_EVIDENCE.md`. Старые Tact deployment-инструкции и артефакты из `legacy Tact artifacts` не являются источником адресов или конфигурации для нового окружения. Если нужен новый disposable запуск, он должен строиться как отдельный fresh bootstrap, не выдавая его за первый deployment QUASAR.

Если старого deployment и внешних подтверждённых обязательств нет, для bootstrap не нужны старый snapshot, migration root, claim registry или Merkle claims. Offline snapshot V3 из [`MIGRATION_SNAPSHOT_TOOL.md`](MIGRATION_SNAPSHOT_TOOL.md) и PR #401 остаётся инструментом для отдельной будущей миграции, если появится реальное исходное состояние или утверждённые внешние обязательства. Synthetic fixture не является snapshot реальной сети.

Если обнаружатся off-chain обещания, holders или иные обязательства, bootstrap приостанавливается: сначала governance определяет их судьбу и отдельный migration/claim plan.

## 2. Состав свежего deployment

| Компонент | Связи/параметры начального состояния | Примечание |
| --- | --- | --- |
| `QuasarMasterCore` | owner, TEP-64 content cell, скомпилированный `QuasarWallet` code | Использовать только актуальную Tolk/Acton core-линию; контракт и wallet code должны быть из одного зафиксированного release commit. |
| `QuasarDeFi` | owner, адрес `QuasarMasterCore` | Pool в начальном testnet состоянии остаётся без ликвидности, пока governance отдельно не одобрит тестовые значения. |
| `QuasarAdminTimelock` | admin, адреса MasterCore и DeFi, `minDelay` | Тесты используют `259200` секунд (3 суток); это reference из test fixture, а не утверждённая настройка проекта. |
| `QuasarWallet` | owner + Master + wallet code | Пользовательские wallet-адреса детерминированно выводятся из StateInit; не следует использовать старые Tact wallet addresses. |

Точные StateInit, адреса и message bodies должны формироваться reviewed adapter-ом на основе generated Acton wrappers. Нельзя копировать вручную значения из unit tests в сетевые транзакции: суммы `value`, встречающиеся в тестах, — test harness fixtures, не подтверждённые deployment budgets.

## 3. Конфигурация, которую нужно утвердить

Использовать [`testnet/bootstrap.example.json`](testnet/bootstrap.example.json) как заполненный manifest для конкретного run. До генерации payload должны быть известны и проверены:

- точный release commit, версия Acton и hashes ABI/BoC;
- публичный testnet owner/admin address и адреса guardian, treasury и oracle либо утверждённое распределение ролей;
- TEP-64 metadata URI;
- значение timelock delay;
- подтверждение, что initial mint и начальная ликвидность равны нулю;
- одноразовый testnet funding plan и контролируемый владельцем signer-процесс.

Private keys, mnemonic, API tokens и deploy secrets остаются вне чата, репозитория и evidence bundle. Адреса нельзя брать из исторических Tact артефактов.

## 4. Этапы подготовки и rehearsal

1. Зафиксировать release commit. На clean checkout выполнить проверки из [`TESTNET_DEPLOY_CHECKLIST.md`](TESTNET_DEPLOY_CHECKLIST.md), включая сборку, lint, security, тесты, ABI/dApp ABI, deployment preflight и hashes.
2. Заполнить manifest без секретов. Отдельный reviewer проверяет роли, metadata, отсутствие начального mint/liquidity и `minDelay`.
3. Подготовить offline-only adapter: разобрать manifest; собрать `StateInit` для Master, DeFi и Timelock из generated wrappers; вывести адреса и hashes; сформировать Deploy message bodies; декодировать ожидаемые getters. Adapter не должен иметь signer, API endpoint, broadcaster или чтение `.env`.
4. Добавить unit tests на адресную деривацию, связи Master↔DeFi↔Timelock, корректность init data, неверные/пустые адреса и отказ от неразрешённых параметров. Сравнить полученные BOC/hash с независимо воспроизводимым результатом.
5. До любого внешнего действия показать operator-у полный payload: сеть, release commit, contract, derived address, StateInit/code/data hashes, message body, testnet value и sender. Отдельное подтверждение требуется перед каждой отправкой.
6. Только после review и одобрения провести disposable-testnet rehearsal с disposable wallet. Сначала проверить Deploy/getters и нулевое начальное состояние; затем выполнить сценарии из runbook, включая negative authorization, TEP-74/89, bounce/retry и timelock queue/execute/cancel.
7. Сверить итоговые getter values, code hashes, адреса и transaction traces с manifest. Не публиковать website deployment metadata до отдельного решения владельца.

## 5. Обязательные остановки

Остановить rehearsal, если commit/hash расходится, StateInit или адрес не воспроизводится независимо, роль не совпадает с manifest, неизвестно происхождение metadata, payload содержит mint/transfer/liquidity без отдельного одобрения, или появляется любой mainnet endpoint/credential.

Успешный Deploy сам по себе не означает успешный rehearsal: должны пройти проверки связей, getter values, авторизации, bounce/retry и контрольных сумм.

## 6. Текущее состояние подготовки

В репозитории имеются `deployment:preflight`, `testnet:dry-run:all` и `testnet:smoke`. `deployment:preflight` проверяет локальные generated artifacts и hashes; `testnet:dry-run:all` воспроизводит offline StateInit/адресные расчёты; `testnet:smoke` выполняет read-only проверку доступных live getters и не отправляет сообщения. Ни одна из этих команд не является deployment sender и не подтверждает полный функциональный rehearsal. Полная on-chain rehearsal остаётся незакрытой: см. `docs/TESTNET_REHEARSAL_EVIDENCE.md` и Gate 8. Этот план и пример manifest не означают, что контракт готов к новому deployment или mainnet.
