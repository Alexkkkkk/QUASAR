# Testnet rehearsal evidence gate

`npm run testnet:rehearsal:check -- <file>` проверяет release-evidence для полного QUASAR testnet rehearsal. Проверка намеренно завершается ошибкой, если хотя бы один обязательный сценарий имеет статус `PENDING`, `BLOCKED` или не содержит transaction hash и trace evidence.

Evidence обязан содержать:

- полный 40-символьный release commit;
- адреса и code/StateInit hashes для Master, Wallet, DeFi и AdminTimelock;
- публичные адреса owner, admin, guardian, treasury и oracle;
- все 16 сценариев из `REHEARSAL_SCENARIO_MATRIX.md` с `PASS`, transaction hash, ссылкой на trace и временем наблюдения;
- три подтверждения: security review, key verification и независимая репетиция.

Файл не должен содержать mnemonic, seed, private key, API token или иные секреты. Валидатор проверяет только структуру и согласованность предоставленного evidence. Он не подтверждает подписи, не заменяет независимый аудит, не получает данные из TON и не отправляет транзакции.

## Безопасный порядок запуска

1. На clean checkout зафиксировать release commit и выполнить `npm run deployment:preflight`, `npm run test:tolk`, `npm run lint:all`, `npm run typecheck` и `npm run pins:check`.
2. Сгенерировать dry-run StateInit для Master, Wallet, DeFi и Timelock. Независимо сверить адреса, code hashes, StateInit hashes и role manifest.
3. Проверить публичные адреса всех ролей с владельцами ключей. Секреты должны оставаться только в GitHub Environment secrets; этот репозиторий их не читает и не проверяет.
4. Отдельно выполнить testnet broadcast только через защищённый workflow. Workflow разворачивает Master, затем детерминированный Wallet, DeFi и Timelock; ветка, owner и баланс проходят fail-closed проверки.
5. Провести 16 сценариев из матрицы в disposable testnet. Для каждого сохранить transaction hash, trace и итоговые getter values.
6. Независимый reviewer сверяет evidence и только затем запускает validator. `GO` означает лишь структурно полный evidence; это не решение о mainnet.

## Роли ключей

Проверяемыми артефактами являются только публичные адреса и подписанные/утверждённые governance records. Адрес сам по себе не доказывает владение приватным ключом. Реальная проверка владения выполняется владельцами через безопасную подпись challenge или контролируемую testnet-операцию, не раскрывая секреты агенту, репозиторию или CI-логам.

## Миграция

Для свежего bootstrap без старого on-chain состояния migration snapshot не создаётся искусственно. Если обнаружатся старые активы или внешние обязательства, сначала фиксируются старый master, snapshot block, liabilities и reconciliation, затем запускаются `migration_snapshot.ts` и `migration_release_check.ts`. Успешный offline Merkle check не является доказательством полноты источника и не реализует claim registry.
