# Testnet rehearsal evidence gate

`npm run testnet:rehearsal:check -- <file>` проверяет release-evidence для полного QUASAR testnet rehearsal. Проверка намеренно завершается ошибкой, если хотя бы один обязательный сценарий имеет статус `PENDING`, `BLOCKED` или не содержит transaction hash и trace evidence.

Evidence обязан содержать:

- полный 40-символьный release commit;
- адреса и code/StateInit hashes для Master, Wallet, DeFi и AdminTimelock;
- публичные адреса owner, admin, guardian, treasury и oracle;
- все 16 сценариев из `REHEARSAL_SCENARIO_MATRIX.md` с `PASS`, transaction hash, ссылкой на trace и временем наблюдения;
- три подтверждения: security review, key verification и независимая репетиция.

Файл не должен содержать mnemonic, seed, private key, API token или иные секреты. Валидатор проверяет только структуру и согласованность предоставленного evidence. Он не подтверждает подписи, не заменяет независимый аудит, не получает данные из TON и не отправляет транзакции.

## Канонический offline bootstrap dry-run

Для текущего testnet bootstrap зафиксированы следующие входы: `network=testnet`,
`owner=kQAycaOuouxkoQgi90xkU21ny7MJdBEt76C1CdxRpCtEy8sS`,
`STATEINIT_TIME=1796515200` и `MIN_DELAY=259200`. При этих входах команда
`npm run testnet:dry-run:all` воспроизводит:

| Компонент | Адрес | Статус |
| --- | --- | --- |
| `QuasarMasterCore` | `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei` | уже существует в TON testnet |
| `QuasarWallet` | `kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe` | StateInit рассчитан; on-chain code/state отдельно не подтверждены |
| `QuasarDeFi` | `kQBpwpr6AjnteuRtDoiq3Ynehfmi8R4F-0eUrDDI-aJifFhU` | рассчитан; deployment не подтверждён |
| `QuasarAdminTimelock` | `kQAOlDk8TOae-IVc5ENfluuacCjGYIOM3OoFnK4vPIRfTuA4` | рассчитан; deployment не подтверждён |

Публичный TON Center snapshot для Master при подготовке PR показал ненулевой
баланс `1394067367` nanoTON и `last_transaction.lt=114420482000007`; поэтому
Master нельзя описывать как «только рассчитанный адрес». Это наблюдение не
подтверждает готовность остальных компонентов и должно быть обновлено перед
финальным evidence. DeFi и Timelock зависят от `STATEINIT_TIME`: при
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
6. Провести 16 сценариев из матрицы в disposable testnet. Для каждого сохранить transaction hash, trace и итоговые getter values.
7. Независимый reviewer сверяет evidence и только затем запускает validator. `GO` означает лишь структурно полный evidence; это не решение о mainnet.

## Роли ключей

Проверяемыми артефактами являются только публичные адреса и подписанные/утверждённые governance records. Адрес сам по себе не доказывает владение приватным ключом. Реальная проверка владения выполняется владельцами через безопасную подпись challenge или контролируемую testnet-операцию, не раскрывая секреты агенту, репозиторию или CI-логам.

## Миграция

Для свежего bootstrap без старого on-chain состояния migration snapshot не создаётся искусственно. Если обнаружатся старые активы или внешние обязательства, сначала фиксируются старый master, snapshot block, liabilities и reconciliation, затем запускаются `migration_snapshot.ts` и `migration_release_check.ts`. Успешный offline Merkle check не является доказательством полноты источника и не реализует claim registry.
