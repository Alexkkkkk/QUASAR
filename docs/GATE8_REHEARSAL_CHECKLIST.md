# Чеклист гейта 8 — on-chain репетиция QUASAR

> Рабочий чеклист для подготовки и проверки Stage B. Он не заменяет governance approval, независимое ревью, on-chain evidence или подпись release pack и сам по себе не закрывает Gate 8.

Ниже — рабочий чеклист Stage B. Матрица, runbook и evidence-шаблон используют B5–B9 как фазы; обязательные scenario IDs, contract и category берутся из машинного валидатора. B10 — отдельная сверка baseline/diff, а не scenario ID. Эта документационная синхронизация не меняет on-chain статусы и не закрывает Gate 8.

1. Как гейт 8 определён в репозитории

| Источник | Формулировка |
|---|---|
| docs/RELEASE_GATES_STATUS.md (строка 8 таблицы) | Статус OPEN — HUMAN; B1–B4 deployment facts recorded; B5–B9 require 16 scenario IDs, and B10 requires a separate pre-run snapshot/reconciliation |
| docs/RELEASE_GATES_STATUS.md (раздел Consequences) | Gate 8 remains OPEN until the on-chain scenarios B5–B9 and the B10 reconciliation are complete; repository-side gate 9 does not close the rehearsal gate |
| docs/TESTNET_REHEARSAL_RUNBOOK.md (Stage B, Acceptance) | All 16 B5–B9 scenario IDs and a separate B10 reconciliation report remain outstanding; gate 8 remains open |
| docs/TESTNET_REHEARSAL_EVIDENCE.md | Evidence включает полный 40-символьный commit, адреса + code/StateInit hashes для Master/Wallet/DeFi/Timelock, 5 различных ролей, все 16 scenario IDs с PASS + tx hash + trace + временем наблюдения, отдельный B10 diff и 3 подтверждения |
| scripts/testnet_rehearsal_check.ts | Машинный валидатор: 16 обязательных scenario IDs, fail-closed при PENDING/BLOCKED/отсутствии tx hash |

Ключевое правило закрытия (из RELEASE_GATES_STATUS.md, раздел Reading rules): «A checkbox in the two checklists is signed by humans only; this file never ticks them». То есть валидатор со статусом GO не закрывает гейт 8 — он лишь подтверждает структурную полноту evidence.

2. Согласованный scenario ID и фазовый план

| Фаза | Scenario IDs из валидатора |
|---|---|
| B5 — Master/Wallet happy paths | `master-mint`, `master-transfer`, `master-burn`, `wallet-transfer` |
| B6 — DeFi happy paths | `defi-liquidity`, `defi-swap`, `defi-farming` |
| B7 — Timelock | `timelock-execute-after-delay`, `timelock-execute-too-early`, `timelock-invalid-target` |
| B8 — другие rejection cases | `master-unauthorized-admin`, `wallet-insufficient-balance`, `all-invalid-message` |
| B9 — bounce cases | `wallet-bounce-accounting`, `defi-bounce`, `all-underfunded-bounce` |
| B10 — reconciliation | Отдельный baseline/diff отчёт; scenario ID в валидаторе отсутствует |

`docs/RELEASE_EVIDENCE_TEMPLATE.md` содержит отдельную строку на каждый из 16
обязательных ID с contract/category из валидатора. Для `all-invalid-message`
evidence-ссылка должна включать hash и trace каждой проверяемой цели; поле
`txHash` содержит основной hash сценария.

3. Human blocker: master-* сценарии против неразвёрнутого контракта

Валидатор требует contract: "QuasarMaster" для master-mint/master-transfer/master-burn, а docs/TESTNET_DEPLOY_CHECKLIST.md прямо говорит: «The separate QuasarMaster, staking, vesting and referral targets are not confirmed on testnet». При этом contracts.master в evidence-документе указывает на адрес QuasarMasterCore (kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei), у которого в ABI всего 3 сообщения (docs/abi/quasar-master-core.json, 3 msgs) против 56 у QuasarMaster.

- [ ] Решение governance: master- сценарии выполняются на QuasarMasterCore (тогда зафиксировать это в evidence полем targetContract и признать, что полный QuasarMaster гейтом 8 не покрыт) *либо** сначала деплоится QuasarMaster, что расширяет scope гейта 8 и требует отдельного deploy-решения.
- [ ] Записать выбранный вариант в evidence — иначе валидатор примет пак, а содержательно гейт останется недоказанным.

4. Блокер №3: 72-часовое окно и зависимость адресов от STATEINIT_TIME

- get_min_delay() = 259200 секунд подтверждён он-чейн (docs/TESTNET_REHEARSAL_EVIDENCE.md), значит timelock-execute-after-delay физически требует ≥ 3 суток между queue и execute.
- Адреса DeFi/Timelock зависят от STATEINIT_TIME: при 1796515200 и 1800000000 они разные (обе пары адресов приведены в TESTNET_REHEARSAL_EVIDENCE.md).

- [ ] Спланировать календарь: queue ставится в первые часы прогона, execute — не раньше T+259200 с; весь гейт 8 не может быть закрыт за один день.
- [ ] Зафиксировать STATEINIT_TIME в evidence (поле stateInitTime), т.к. без него адреса не воспроизводимы.
- [ ] Убедиться, что timelock-execute-too-early выполняется до наступления срока — иначе нечего отклонять. Порядок: queue → too-early (ожидаем abort) → wait → execute-after-delay.

5. Фаза 0 — предусловия (все HUMAN)

- [ ] Governance-запись, одобряющая именно эту репетицию, scope = testnet only (docs/TESTNET_REHEARSAL_RUNBOOK.md, Stage B prerequisites).
- [ ] Выбран release commit — полный 40-символьный SHA; все прогоны только на нём.
- [ ] Disposable testnet-кошелёк, пополнен с крана; баланс ≥ min_deployer_balance_ton, проверка scripts/check_deployer_balance.py (fail-closed). Значение параметра — input воркфлоу (min_deployer_balance_ton, .github/workflows/deploy-modules-testnet.yml L42); в записанном прогоне использовалось 1 (RELEASE_GATES_STATUS.md, запись 48101525237).
- [ ] Мнемоника только в secret manager оператора / GitHub Environment secrets — не в репозитории, не в evidence, не в логах.
- [ ] Пять различных адресов ролей: owner, admin, guardian, treasury, oracle — валидатор отвергает совпадающие (roles must be distinct).
- [ ] TONCENTER_API_KEY для scripts/b10_reconciliation.py (без него — жёсткие rate-limit'ы).
- [ ] Убедиться, что docs/migration/release-evidence.json отсутствует или заполнен: migration:release-check намеренно SKIP/падает fail-closed, это не часть гейта 8, но ломает общий прогон.

6. Фаза 1 — Stage A (машинный dry-run, без broadcast)

- [ ] npm ci + ./scripts/setup-toolchain.sh (Acton 1.2.1) на чистом checkout.
- [ ] npm run deployment:preflight — PASS.
- [ ] npm run rehearsal:dry-run — все 9 исполняемых строк PASS (или задокументированный SKIP с причиной).
- [ ] npm run test:tolk, npm run lint:all, npm run typecheck, npm run pins:check — PASS.
- [ ] npm run deployment:modules:dry-run — вычисленные адреса совпадают с активными адресами из evidence.
- [ ] npm run testnet:smoke — read-only геттеры по задеплоенному ядру отвечают.
- [ ] Stage A повторён вторым оператором (это же нужно для гейта 3).
- [ ] Записать вывод Stage A в приложение к evidence-паку.

7. Фаза 2 — B10-baseline ДО первой функциональной транзакции

export MASTER_ADDRESS=kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei
export QSR_WALLET_ADDRESS=kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe
export DEFI_ADDRESS=kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY
export TIMELOCK_ADDRESS=kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae
export TONCENTER_API_KEY=...
python3 scripts/b10_reconciliation.py capture --out artifacts/b10-pre.json

- [ ] Обязательно задать все четыре env-переменные. Начиная со схемы `quasar-b10-reconciliation-v2` (scripts/b10_reconciliation.py) capture/compare fail-closed: без всех четырёх адресов и без schema v2 baseline команда завершается ошибкой вместо молчаливой сверки только master. Старые v1-snapshot'ы нужно переснять.
- [ ] Baseline снят после деплоя модулей, но до B5–B9 (иначе сверка покажет дельты от деплоя).
- [ ] Хранить рядом fingerprint'ы: state, code_hash, balance, last_transaction_lt по каждому из 4 адресов.
- [ ] Сверить TON cell representation hash локального code BOC с read-only account-code BOC через `scripts/ton_code_hash.mjs`; B10 `code_hash` (SHA-256 сериализованного BOC) использовать только для сравнения baseline/post-run fingerprint. См. `docs/BUILD_HASH_METHOD.md`.

8. Фаза 3 — B5–B9: 14 per-contract scenario IDs

Для каждого: сохранить tx hash, ссылку на trace и observedAt в ISO. Минимальный газ — отдельная строка в матрице (under-gas идёт в bounce).

| id (валидатор) | Контракт | Категория | Что доказывается | Evidence |
|---|---|---|---|---|
| master-mint | master | happy | Минт увеличивает supply; getter total_supply совпадает с прибавкой | tx hash + до/после getter |
| master-transfer | master | happy | Внутренний transfer по TEP-74 списывает/зачисляет ровно сумму | tx hash + балансы wallet |
| master-burn | master | happy | Burn уменьшает supply на сумму + fee-политика | tx hash + supply delta |
| master-unauthorized-admin | master | failure | Не-owner admin-операция отклоняется (ожидаемый exit code зафиксирован) | tx hash + exit code + trace |
| wallet-transfer | wallet | happy | Перевод токенов на jetton wallet (заодно закрывает слабое место B2: у Wallet нет своей tx 2026-12-09) | tx hash + код-хеш кошелька после |
| wallet-insufficient-balance | wallet | failure | Перевод больше баланса отклоняется, баланс не меняется | tx hash + exit code + баланс до/после |
| wallet-bounce-accounting | wallet | bounce | Bounce возвращает value, учёт не «съеден» | bounce tx hash + unchanged-accounting check |
| defi-liquidity | defi | happy | Add/Remove liquidity, LP-выпуск/сжигание | tx hashes + getters пула |
| defi-swap | defi | happy | SwapToTon / SwapToQsr уважают minOut и deadline | tx hash + фактические amounts |
| defi-farming | defi | happy | Начисление/клейм награды | tx hash + reward-state |
| defi-bounce | defi | bounce | Bounce от невалидного сообщения не ломает состояние | bounce tx hash + unchanged state |
| timelock-execute-after-delay | timelock | happy | Queue → execute после истечения 259200; проверка elapsed-delay | 2 tx hash + доказательство паузы |
| timelock-execute-too-early | timelock | failure | Execute до срока отклоняется | tx hash + exit code + queue-time |
| timelock-invalid-target | timelock | failure | Невалидная цель queue/execute отклоняется | tx hash + exit code |

Эти 14 per-contract сценариев не включают два сценария с `contract: "all"`,
которые перечислены отдельно ниже.

- [ ] Для failure/bounce сценариев status: "PASS" означает «ожидаемый отказ воспроизведён», а не «вызов прошёл». Валидатор проверяет только status === "PASS", семантику обеспечивает человек — поэтому в evidence строкой писать ожидаемый exit code.
- [ ] Задокументировать фактический exit code рядом с ожидаемым; расхождение = FAIL, а не «допустимое отличие».
- [ ] success: false в Toncenter ≠ провал сценария: abort-сценарии технически проходят как транзакция с кодом выхода. В evidence требовать именно exit code, не boolean.

9. Фаза 4 — два cross-contract сценария `all-*` (фазы B8 и B9)

| id | Что нужно | Evidence |
|---|---|---|
| all-invalid-message | Мусорный/неизвестный opcode в мастер, кошелёк и DeFi; каждый отвечает предсказуемым abort | Основной tx hash; evidence-ссылка на tx hash + exit code по каждой цели |
| all-underfunded-bounce | Сообщение с value ниже газа → bounce; балансы всех аккаунтов неизменны | bounce tx hash + state до/после |

- [ ] Проверить bounce на кросс-контрактном пути (DeFi → wallet), а не только внутри одного контракта.
- [ ] Зафиксировать, что bounce не создаёт «зависших» внутренних балансов (сверка с baseline).

10. Фаза 5 — B10 reconciliation

python3 scripts/b10_reconciliation.py compare --baseline artifacts/b10-pre.json

- [ ] Hard-поля state и code_hash (HARD_FIELDS) не изменились — любое изменение = замена/сброс модуля, прогон недействителен.
- [ ] Каждая дельта balance и last_transaction_lt объяснена построчно (какая tx её вызвала) — скрипт печатает все дельты и не пропускает их молча, но не объясняет.
- [ ] Ноль необъяснённых дельт — это и есть формулировка «zero unexplained deltas» из матрицы.
- [ ] Diff-отчёт приложен к evidence отдельным файлом.

11. Фаза 6 — evidence-пак и машинная проверка

Структура, которую реально примет scripts/testnet_rehearsal_check.ts (schemaVersion: 1):

{
  "schemaVersion": 1,
  "network": "testnet",
  "releaseCommit": "",
  "stateInitTime": 1796515200,
  "contracts": {
    "master":   { "address": "...", "codeHash": "", "stateInitHash": "" },
    "wallet":   { "address": "...", "codeHash": "", "stateInitHash": "" },
    "defi":     { "address": "...", "codeHash": "", "stateInitHash": "" },
    "timelock": { "address": "...", "codeHash": "", "stateInitHash": "" }
  },
  "roles": { "owner": "...", "admin": "...", "guardian": "...", "treasury": "...", "oracle": "..." },
  "scenarios": [
    { "id": "master-mint", "contract": "QuasarMaster", "category": "happy",
      "status": "PASS", "txHash": "", "evidence": "tonscan+getter", "observedAt": "2026-12-13T10:00:00Z" }
  ],
  "approvals": { "securityReview": true, "keysVerified": true, "independentRehearsal": true }
}

- [ ] Все 16 id присутствуют, уникальны, с правильной парой contract + category (иначе валидатор падает на «incorrect contract or category»).
- [ ] codeHash и stateInitHash — 64 hex; адреса валидные и не нулевые; 5 ролей различны.
- [ ] observedAt — парсибельная ISO-дата по каждому сценарию.
- [ ] Ни одного ключа, матчащего /(mnemonic|seed|private.?key|secret|token)/i — валидатор рекурсивно режет пак по этим именам; поэтому поле для API-ключа нельзя называть apiToken.
- [ ] npm run testnet:rehearsal:check -- artifacts/testnet-rehearsal.json → {"status":"GO","scenarios":16,"roles":5}.
- [ ] Три approval-флага выставлены людьми, не оператором-исполнителем: securityReview, keysVerified, independentRehearsal.

12. Критерии закрытия гейта 8 (и что закрытием не является)

- [ ] Валидатор вернул GO — необходимое, но недостаточное условие.
- [ ] Независимый reviewer (не исполнитель) сверил каждый tx hash с цепочкой через explorer/API, а не с логом прогона.
- [ ] Расхождение code_hash с локальным BOC — блокер, а не примечание.
- [ ] Разрешение по master-* (п. 3) зафиксировано и отражено в evidence.
- [ ] Только после этого два человека обновляют строку 8 в docs/RELEASE_GATES_STATUS.md с CLOSED и ссылкой на пак — правка делается человеком, файл сам себя не закрывает.
- [ ] website/deployment.json не меняется этим прогоном: по ранбуку он обновляется отдельным deploy-решением.

13. Что из этого уже в статусе «есть»

| Пункт | Состояние | Источник |
|---|---|---|
| B1 core deploy | RECORDED | docs/REHEARSAL_SCENARIO_MATRIX.md |
| B3 DeFi deploy, tx 3cd8ec59… | RECORDED, 2026-12-09 04:07:59 UTC | там же |
| B4 Timelock deploy, tx 6ed9aee6…, get_min_delay=259200 | RECORDED, 2026-12-09 04:08:31 UTC | там же |
| B2 Wallet | RECORDED с оговоркой: аккаунт старше транзакций 9 декабря, новой tx нет | там же + TESTNET_REHEARSAL_EVIDENCE.md |
| Скрипты сверки и валидатор | готовы | scripts/b10_reconciliation.py, scripts/testnet_rehearsal_check.ts |
| B5–B9 (16 scenario IDs) + B10 reconciliation | PENDING (все) | docs/REHEARSAL_SCENARIO_MATRIX.md |

14. Что я не делал и почему

- Эта документационная синхронизация не меняет статусы B5–B9/B10 и не меняет строку Gate 8 в `docs/RELEASE_GATES_STATUS.md`.
- Ни одного сценария не прогонял: нужны testnet-ключи, баланс и 72 часа реального времени. Выдуманных tx hash в чеклисте нет — все приведённые взяты из документов репозитория.
- Stage A должен быть воспроизведён на чистом checkout с Acton 1.2.1; успешный локальный dry-run не заменяет повтор второго оператора.

Итог: Gate 8 остаётся открытым до завершения 16 сценариев B5–B9, B10 reconciliation по четырём адресам, 72-часового окна timelock и human approvals. Также остаётся открытым governance-решение о целевом контракте для сценариев master-*.
