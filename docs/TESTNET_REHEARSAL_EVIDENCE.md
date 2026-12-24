# Testnet rehearsal evidence gate

`npm run testnet:rehearsal:check -- <file>` проверяет release-evidence для полного QUASAR testnet rehearsal. Проверка намеренно завершается ошибкой, если хотя бы один обязательный сценарий имеет статус `PENDING`, `BLOCKED` или не содержит transaction hash и trace evidence.

Evidence обязан содержать:

- полный 40-символьный release commit;
- адреса и code/StateInit hashes для Master, Wallet, DeFi и AdminTimelock;
- публичные адреса owner, admin, guardian, treasury и oracle;
- все 10 высокоуровневых сценариев из `REHEARSAL_SCENARIO_MATRIX.md` с `PASS`, transaction hash, ссылкой на trace и временем наблюдения; machine-readable evidence дополнительно должно содержать 16 granular IDs, требуемых `scripts/testnet_rehearsal_check.ts`. Соответствие групп B1–B10 этим IDs зафиксировано в `docs/gate8/scenario-crosswalk.json` и проверяется `scripts/check_gate8_crosswalk.py` (`npm run gates:check`); наличие crosswalk не заменяет on-chain evidence, а сценарии B5–B10 остаются PENDING до фактической репетиции.
- три подтверждения: security review, key verification и независимая репетиция.

Файл не должен содержать mnemonic, seed, private key, API token или иные секреты. Валидатор проверяет только структуру и согласованность предоставленного evidence. Он не подтверждает подписи, не заменяет независимый аудит, не получает данные из TON и не отправляет транзакции.

## Read-only on-chain snapshot от 2026-12-09

Toncenter account-state данные и Tonviewer-проверка подтверждают, что следующие
аккаунты активны. On-chain code hashes Wallet, DeFi и Timelock совпали с локально
закреплёнными BOC-артефактами.

| Компонент | Адрес | Подтверждение |
|---|---|---|
| `QuasarMasterCore` | [`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`](https://testnet.tonscan.org/address/kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei) | Активен; баланс в наблюдённом snapshot — `1394067367` nanoTON. |
| `QuasarWallet` | [`kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe`](https://testnet.tonscan.org/address/kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe) | Активен в snapshot от 2026-12-09; пакет не содержит исторического подтверждения даты, когда аккаунт впервые стал активным. Новая транзакция Wallet от этой даты не подтверждена. |
| `QuasarDeFi` | [`kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY`](https://testnet.tonscan.org/address/kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY) | Активен; tx `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e`, подтверждена в 04:07:59 UTC. |
| `QuasarAdminTimelock` | [`kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae`](https://testnet.tonscan.org/address/kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae) | Активен; tx `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f`, подтверждена в 04:08:31 UTC; `get_min_delay() = 259200` секунд. |

Метод проверки code hash задокументирован в [`BUILD_HASH_METHOD.md`](BUILD_HASH_METHOD.md). Историческая запись выше не содержит сырые BOC-ответы или хеш-выводы по каждому контракту, поэтому для независимого воспроизведения сверку нужно повторить и приложить результаты. B10 `code_hash` — это SHA-256 сериализованного BOC для сравнения снимков, а не TON cell representation hash.

Эти записи подтверждают активность аккаунтов и deployment-состояние, но не
покрывают функциональные on-chain-сценарии B5–B10. Gate 8 остаётся открытым.

## Повторная сверка code hash от 2026-12-11

Сверка выполнена по методу из [`BUILD_HASH_METHOD.md`](BUILD_HASH_METHOD.md):
хешируется representation hash корневой ячейки кода (`Cell.hash()`), а не
SHA-256 файла BOC. Локальные артефакты — сборка `npm run build` с Acton `1.2.1`
на чистом checkout. Источник on-chain кода — `testnet.toncenter.com/api/v3/
addressInformation`, поле `result.code`.

| Контракт | Локальный `Cell.hash()` | On-chain `Cell.hash()` | Совпадение |
|---|---|---|---|
| `QuasarMasterCore` | `7fc8b03643b5b9f4334cc3da5eb1a21502b8b0d3d0a0d3195272315f708c262c` | то же | ✅ |
| `QuasarWallet` | `bde5394992fb6e8ac9f4421d6e08c046d89ca0ed6cb0bffdd21c130c832de428` | то же | ✅ |
| `QuasarDeFi` | `052567918dc0228048a18756f5122b2764792f520955ee9836d424b2a177747b` | то же | ✅ |
| `QuasarAdminTimelock` | `3dd37598e69fe82b5d74e74cd5208bb3a3342a5a5980fde76441ee2befe17140` | то же | ✅ |

Воспроизведение: `node scripts/ton_code_hash.mjs tolk/build/synchronized/boc/<Contract>.boc`
для локальной стороны и `--toncenter-json <сохранённый ответ>` для on-chain стороны.

Почему `sha256(BOC)` не совпадал: одинаковое дерево ячеек можно сериализовать в
BOC по-разному (порядок обхода, выравнивание, дедупликация), поэтому SHA-256
байтов расходится при идентичном коде. Для DeFi локальный BOC = 38 602 байта,
on-chain BOC = 38 602 байта, но SHA-256 различается
(`ade963e6bca1c629b655c89f20dc03dbaddf51c253732fa1d335c99b9a09de8f` против
`ff3a99569ee1999dc052cd7815f4daed59d61291952fd3ac40b5b94b9efcd134`), тогда
как representation hash совпадает. Сравнивать нужно именно его.

## Состояние аккаунтов на 2026-12-11

| Компонент | Баланс, nanoTON | `last_transaction_lt` | Транзакций в истории |
|---|---|---|---|
| `QuasarMasterCore` | `1394067367` | `114420482000007` | 6 (2026-12-05 → 2026-12-06) |
| `QuasarWallet` | `0` | `114420482000005` | 2 (2026-12-05 → 2026-12-06) |
| `QuasarDeFi` | `49995358` | `115036807000003` | 3 (2026-12-09) |
| `QuasarAdminTimelock` | `49999665` | `115037040000003` | 3 (2026-12-09) |

Уточнение по Wallet: последняя транзакция аккаунта — `2026-12-06T09:15:24Z`,
`lt=114420482000005`, это тот же момент, что и `deployedAt` в
`deployment.json`. Активация Wallet отдельной транзакцией 2026-12-09 не
подтверждена и в `deployment.json` не публикуется.

## B5–B9 не выполнялись: явное подтверждение

Ни один функциональный сценарий не запускался. Доказательства отсутствия
активности, а не отсутствия данных:

- `get_last_queued_call_id()` на `QuasarAdminTimelock` = `0` — ни один вызов не
  был поставлен в очередь, поэтому ветки queue/execute/reject из B7 не
  исполнялись.
- `farmInfo()` на `QuasarDeFi` = `staked 0`, `accRewardPerShare 0` — стейкинг
  не выполнялся; `poolInfo()` = `0/0/0` — ликвидность не добавлялась, свопов не
  было (B6).
- `get_jetton_data().total_supply` = `2000000000`, `mintable = -1`: предложение
  не менялось после деплоя, mint/transfer/burn из B5 не выполнялись.
- В истории DeFi и Timelock ровно по три транзакции: деплой
  (`op=0x946a98b6`, `nonexist → active`) и две входящих с `op=0x00000000`,
  `exit_code=130` (aborted: недостаточно газа на внешний перевод). Никаких
  бизнес-опкодов в истории нет. Эти два aborted-перевода **не** являются
  evidence для B8: B8 требует авторизованный отказ с ожидаемым exit-кодом
  контракта, а не отказ TVM по газу.

146 эмуляторных тестов Acton, покрывающих те же сценарии, — это локальная
проверка контрактов, а не ончейн-репетиция. Их PASS не заменяет B5–B9.

## Синхронизация публичной конфигурации

`website/deployment.json` обновлён 2026-12-11: добавлены `QuasarDeFi` и
`QuasarAdminTimelock` с tx-хэшами и `minDelaySeconds`. Бот `@Quasar_2026_bot`
читает не `deployment.json`, а константу `CONTRACTS` в
`worker/bot-worker.js`; она уже содержит все четыре адреса, поэтому `/contracts`
и `/pool` показывают DeFi независимо от этого файла.

## Канонический offline bootstrap dry-run

Для текущего testnet bootstrap зафиксированы следующие входы: `network=testnet`,
`owner=kQAycaOuouxkoQgi90xkU21ny7MJdBEt76C1CdxRpCtEy8sS`,
`STATEINIT_TIME=1796515200` и `MIN_DELAY=259200`. При этих входах команда
`npm run testnet:dry-run:all` воспроизводит:

| Компонент | Адрес | Статус |
| --- | --- | --- |
| `QuasarMasterCore` | `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei` | уже существует в TON testnet |
| `QuasarWallet` | `kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe` | Адрес dry-run совпадает с active аккаунтом в snapshot выше; этот пакет не подтверждает, когда аккаунт впервые стал активным. |
| `QuasarDeFi` | `kQBpwpr6AjnteuRtDoiq3Ynehfmi8R4F-0eUrDDI-aJifFhU` | Исторический расчёт dry-run; не адрес активного аккаунта из snapshot выше. |
| `QuasarAdminTimelock` | `kQAOlDk8TOae-IVc5ENfluuacCjGYIOM3OoFnK4vPIRfTuA4` | Исторический расчёт dry-run; не адрес активного аккаунта из snapshot выше. |

Публичный TON Center snapshot показал для Master ненулевой баланс `1394067367`
nanoTON и `last_transaction.lt=114420482000007`. DeFi и Timelock зависят от
`STATEINIT_TIME`: при
`STATEINIT_TIME=1800000000` их адреса меняются на
`kQD0VvS477AGJ5UTa5P2wUYFmursfCy_ypF_znZ6xZQVSBAF` и
`kQCS7p0LbjG_sd1P3NyfIzE-lSPzm3wIybqVBbzf2TbVoJ4O`; поэтому время должно быть
частью каждого evidence-документа.

## Безопасный порядок запуска

1. На clean checkout выполнить `npm ci`, `python3 -m pip install -r requirements.txt`, `./scripts/setup-toolchain.sh`, затем `npm run build`.
2. Зафиксировать release commit и выполнить `npm run deployment:preflight`, `npm run test:tolk`, `npm run lint:all`, `npm run typecheck` и `npm run pins:check`.
3. Сгенерировать dry-run StateInit для Master, Wallet, DeFi и Timelock. Независимо сверить адреса, code hashes, StateInit hashes и role manifest.
4. Проверить публичные адреса всех ролей с владельцами ключей. Секреты должны оставаться только в GitHub Environment secrets; этот репозиторий их не читает и не проверяет.
5. Отдельно выполнить testnet broadcast только через защищённый workflow. Workflow разворачивает Master, затем детерминированный Wallet, DeFi и Timelock; ветка, owner и баланс проходят fail-closed проверки.
6. Провести 10 сценариев из матрицы в disposable testnet. Для каждого сохранить transaction hash, trace и итоговые getter values.
7. Независимый reviewer сверяет evidence и только затем запускает validator. `GO` означает лишь структурно полный evidence; это не решение о mainnet.

## Роли ключей

Проверяемыми артефактами являются только публичные адреса и подписанные/утверждённые governance records. Адрес сам по себе не доказывает владение приватным ключом. Реальная проверка владения выполняется владельцами через безопасную подпись challenge или контролируемую testnet-операцию, не раскрывая секреты агенту, репозиторию или CI-логам.

## Миграция

Для свежего bootstrap без старого on-chain состояния migration snapshot не создаётся искусственно. Если обнаружатся старые активы или внешние обязательства, сначала фиксируются старый master, snapshot block, liabilities и reconciliation, затем запускаются `migration_snapshot.ts` и `migration_release_check.ts`. Успешный offline Merkle check не является доказательством полноты источника и не реализует claim registry.
