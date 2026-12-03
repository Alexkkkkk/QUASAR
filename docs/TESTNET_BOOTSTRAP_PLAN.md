# Первый QUASAR Tolk deployment в disposable TON testnet

> Статус: **offline-подготовка**. Этот план не отправляет транзакции, не публикует адреса и не разрешает mainnet.
>
> Исходная предпосылка по сообщению владельца проекта: предыдущих deployment QUASAR не было. Поэтому первый testnet запуск — это свежий bootstrap, а не перенос старого on-chain состояния.

## 1. Область и отличие от state migration

Активные контракты проекта уже переведены на Tolk/Acton. Первый запуск создаёт новый набор Tolk-контрактов в testnet; исторические Tact deployment-инструкции из `legacy Tact artifacts` не используются.

Если старого deployment и внешних подтверждённых обязательств нет, для bootstrap не нужны старый snapshot, migration root, claim registry или Merkle claims. Offline snapshot V2 из [`MIGRATION_SNAPSHOT_TOOL.md`](MIGRATION_SNAPSHOT_TOOL.md) и PR #401 остаётся инструментом для отдельной будущей миграции, если появится реальное исходное состояние или утверждённые внешние обязательства. Synthetic fixture не является snapshot реальной сети.

Если обнаружатся off-chain обещания, holders или иные обязательства, bootstrap приостанавливается: сначала governance определяет их судьбу и отдельный migration/claim plan.

## 2. Состав свежего deployment

| Компонент | Связи/параметры начального состояния | Примечание |
| --- | --- | --- |
| `QuasarMaster` | owner, TEP-64 content cell, скомпилированный `QuasarWallet` code | Контракт и wallet code должны быть из одного зафиксированного release commit. |
| `QuasarDeFi` | owner, адрес `QuasarMaster` | Pool в начальном testnet состоянии остаётся без ликвидности, пока governance отдельно не одобрит тестовые значения. |
| `QuasarAdminTimelock` | admin, адреса Master и DeFi, `minDelay` | Тесты используют `259200` секунд (3 суток); это reference из test fixture, а не утверждённая настройка проекта. |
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

В репозитории имеется `deployment:preflight`, который проверяет локальные generated artifacts и hashes; он не подписывает и не отправляет сообщения. По текущему runbook сетевого deployment/smoke command и reviewed StateInit/message/getter adapter пока нет. Следующий инженерный этап — реализовать и проверить только offline adapter, после чего собрать точные payloads для отдельного одобрения. Этот документ и пример manifest не означают, что контракт готов к deployment.
