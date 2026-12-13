# QUASAR: read-only план оставшихся release gates

**Срез исходников:** `origin/main` `6a540a7cd101116b6801affb9e6a5ed1b2a2bf37`, 11 декабря 2026 года. Локальная рабочая ветка может отличаться; все проверки и handoff следует привязывать к полному SHA release candidate, а не к имени ветки. Этот документ не меняет репозиторий, не запускает workflow и не закрывает ни один гейт.

## Что остаётся до решения о выпуске

По таблице статусов проекта открыты HUMAN-required gates 3, 4, 6, 8, 11, 13, 16 и 17. Gate 18 — ручная публикация GitHub Pages — отслеживается отдельно и не считается блокером выпуска. Остальные строки статуса закрыты только на уровне подготовки репозитория, policy, шаблонов или workflow; они не доказывают факты в сети и не заменяют подписи людей. [1]

| Gate | Сейчас | Владелец | Следующий результат / доказательство | Можно закрыть только чтением? |
|---|---|---|---|---|
| 3. Независимое сравнение исходного snapshot | Открыт | Владелец проекта + второй оператор | Два полных совпадающих `manifestSha256`, точный commit, чистые независимые checkout, запись в evidence §0 | Да, после независимых вычислений и принятия человеком |
| 4. Независимое внутреннее ревью | Открыт | Рецензент, не являющийся автором | Подписанный `INTERNAL_REVIEW_CHECKLIST.md`, findings и remediation/re-review в evidence §2/§6 | Нет, решение и подпись человеческие; чтение исходников — только часть работы |
| 6. Исполнение signer/multisig policy | Открыт | Governance и владельцы ключей | Подтверждённые адреса и пороги multisig, отдельные custodians, testnet pause drill, `get_min_delay() ≥ 259200` | Нет, требует действий владельцев и on-chain подтверждений |
| 8. On-chain testnet rehearsal | Открыт | Deployer + governance + независимый проверяющий | Утверждённый crosswalk, B5–B10 evidence, валидатор `GO`, независимая сверка каждого trace и человеческая приёмка | Нет. Этот документ ограничивает rehearsal режимом без broadcast, поэтому Gate 8 останется открыт |
| 11. Развёрнутый мониторинг и alarm drill | Открыт | Operations | Конфигурация с утверждёнными адресами, alert routing, synthetic alert и доказательство stale-data alert | Нет, требует внешней настройки и тестового alarm |
| 13. Заполненный и подписанный evidence pack | Открыт | Governance и владельцы соответствующих решений | Release pack с результатами gates 3, 4, 6, 8, 11, 16 и пятью human approvals | Нет |
| 16. Независимый security audit | Открыт | Governance + квалифицированный независимый аудитор | Отчёт по точному release commit, remediations и повторная проверка критичных/высоких findings | Нет |
| 17. Решение о mainnet readiness | Открыт | Governance | Отдельное письменное решение после всех обязательных gates; отдельная авторизация deployment/signing/migration | Нет |
| 18. GitHub Pages | Открыт, не launch blocker | Web operations | Отдельный ручной release/publish record | Нет; не блокирует mainnet по текущей таблице |

Ни статус «CLOSED (repository-side)», ни успешный локальный тест, ни валидатор evidence сами по себе не закрывают человеческий гейт. Для mainnet readiness остаются обязательными gates 3, 4, 6, 8, 11, 13 и 16; Gate 17 — отдельное решение governance. Сетевой deployment, подпись и миграция требуют отдельных разрешений. [1] [2]

### Предварительные блокеры и решения

1. **Фиксация точного scope.** Governance письменно подтверждает fresh Tolk deployment и отсутствие старых активов или внешних обязательств. Если всплывают обязательства, bootstrap и релиз останавливаются до отдельного migration/claims plan и reconciliation. Репозиторный migration plan описывает fresh-deployment boundary, но не заменяет это решение. [2] [3]
2. **Разрешение master target.** Для текущего testnet release каноническим target зафиксирован `QuasarMasterCore`: он опубликован в `website/deployment.json` и является реально подтверждённым on-chain core. Валидатор Gate 8 теперь требует `QuasarMasterCore` и отклоняет legacy `QuasarMaster`; полный legacy scope (governance, staking, vesting, referrals, buyback и AI hooks) этим release не покрывается. До реального прогона всё равно не выполнять и не маркировать `master-mint`, `master-transfer` или `master-burn` как PASS. [4]
3. **Crosswalk сценариев.** До Stage B независимый reviewer подтверждает mapping между ручными B5–B10 и 16 granular IDs валидатора. В Gate 8 checklist этот crosswalk всё ещё помечен как незавершённый. Валидатор проверяет структуру, а не смысл scenario records. [4] [5]
4. **Точная версия отчёта Gate 16.** В status table Gate 16 назван аудитом «Tolk/Acton 3.0.0», тогда как reproducible toolchain и readiness checklist фиксируют Acton `1.2.1`. Governance и аудитор должны письменно уточнить, что означает `3.0.0` в формулировке Gate 16, и закрепить версию/предмет аудита до заказа. Не подменять одно значение другим молча. [1] [2]
5. **Текущая конфигурация сайта.** В `origin/main` `website/deployment.json` содержит `QuasarMasterCore`, `QuasarDeFi` и `QuasarAdminTimelock`. `QuasarWallet` активен, но намеренно не опубликован без подтверждённой activation-транзакции. Runbook утверждает, что в файле опубликован только MasterCore; эта фраза устарела. Исполнители используют `deployment.json` и матрицу из зафиксированного SHA, а не устаревшую строку runbook. В этом плане и rehearsal ничего в публичной конфигурации не меняется. [5] [6]

## Общие правила исполнения

- Владелец проекта фиксирует полный 40-символьный SHA release candidate. Каждый оператор, reviewer, аудитор и тестировщик записывает этот SHA в свой evidence. Любое несовпадение коммита останавливает работу.
- До разрешения governance используются только локальные проверки, расчёт адресов, read-only getters/account queries и подготовка evidence. Не запускать `deployment:run`, `deployment:modules:run`, mint, transfer, burn, DeFi-действия, timelock queue/execute, любые сетевые send-команды, `broadcast=true` или deploy workflows.
- Не помещать mnemonic, seed, private key, API key, bot token, webhook secret или секретные значения в чат, репозиторий, evidence, issue, workflow summary или лог. Любые секреты остаются у их владельцев в утверждённом secret manager.
- Read-only обращение к TON API может создать локальный ответ/артефакт, но не должно включать signing или message submission. Перед запуском команды проверить её `--help` и source на отсутствие dispatch/broadcast.
- Не считать `success=false` в API само по себе семантическим отказом контракта. Для failure-сценария нужны ожидаемый exit code, trace и неизменность соответствующих состояний.
- Не переводить чекбоксы в чеклистах и не менять `RELEASE_GATES_STATUS.md` по итогам этого плана. Это документ исполнения, а не приёмка.

## Gate 3: пакет второму оператору

Gate 3 требует независимого повторного построения `manifestSha256` на чистом checkout точного release commit и записи обоих полных хешей в evidence §0. [1] [5]

### Пакет, который передаёт владелец проекта

- Полный commit SHA и ссылка на него в GitHub.
- Тег/ID release candidate и список разрешённых входов: репозиторий, pinned Acton `1.2.1`, Node.js version, lockfile и команда генерации.
- SHA-256 текущего `docs/release-manifest.json` и текущие поля `commit`, `dirty`, `manifestSha256`; отдельно пометить, является ли manifest исходным или свежегенерированным для этого release SHA.
- Ссылка на evidence §0 с полем для имени оператора, времени UTC и **полного** 64-hex `manifestSha256`.
- Указание использовать отдельный clean checkout, не общий каталог с автором, не менять исходники и не присылать секреты.

### Шаги второго оператора

1. Самостоятельно получить репозиторий и проверить, что checkout указывает на переданный полный SHA. Зафиксировать `git rev-parse HEAD` и пустой `git status --short` до генерации.
2. Установить версии инструментов из репозитория. Использовать `npm ci` и `./scripts/setup-toolchain.sh`; подтвердить Acton `1.2.1`. Не использовать локальные незакоммиченные артефакты автора.
3. Проверить интерфейс генератора. `package.json` привязывает `npm run manifest:build` к `tsx scripts/build_manifest.ts --write`, то есть команда записывает `docs/release-manifest.json`. Запускать её только в собственном checkout; не коммитить результат и не отправлять его push.
4. Записать полное значение `manifestSha256`, число entries, commit, `dirty` и stderr/warnings. Приложить безопасный log без секретов.
5. Сравнить полный digest со значением независимого оператора A, вычисленным из **того же исходного commit**. Сверять 64 символа, не укороченный префикс/суффикс. Совпадение фиксируется только после проверки обеих записей.
6. Сохранить evidence отдельно от репозитория. Не использовать после записи тот же изменённый checkout как «повторный независимый запуск».

### Gate 3: замечание к текущему manifest

В `origin/main` текущий `docs/release-manifest.json` сообщает `commit=33dd975f258713ee8d832db561f232f3ac312bde`, `dirty=true`, 345 entries и `manifestSha256=03364febf0ebc6353b48dafbd464e9c6ae5085eabd02ec81d19c5cd28ff12f0e`. Это историческое значение, не свежая отметка для `6a540a7…`. Кроме того, текущий генератор включает `docs/release-manifest.json` среди хешируемых entries; команда `--write` меняет вход следующего запуска. Поэтому оба оператора должны стартовать из отдельных нетронутых checkout одного и того же SHA, а владелец должен сохранить новый полный digest в evidence. Повторный запуск в уже изменённом checkout не является корректным независимым сравнением. Если governance требует хешировать только исходники без предыдущего manifest, это поведение генератора сначала должен отдельно рассмотреть maintainer; этот план не меняет код. [7] [8] [9]

### Поля handoff-записи

```text
Release candidate:
Exact commit SHA:
Operator A / role / date UTC:
Operator A starting tree clean: yes/no
Operator A Acton version:
Operator A manifestSha256 (full 64 hex):
Operator B / role / date UTC:
Operator B starting tree clean: yes/no
Operator B Acton version:
Operator B manifestSha256 (full 64 hex):
Hashes identical: yes/no
Evidence/log location:
Exceptions or stop reason:
```

`Hashes identical: yes` нельзя выставить автору вместо второго оператора. Любое несовпадение, грязное исходное дерево, неполный digest или другой commit блокирует Gate 3.

## Gate 4: пакет независимому reviewer

Рецензент должен быть не автором и подписать каждую применимую строку `INTERNAL_REVIEW_CHECKLIST.md` инициалами и датой. Gate 4 не закрывается CI. Ревью ведётся по exact commit, а не по текущему `main`, если он изменился. [10]

### Передача рецензенту

- Полный release commit, toolchain и manifest/evidence Gate 3.
- Tolk source по четырём контрактам: `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi`, `QuasarAdminTimelock`; явно приложить перечень контрактов и ABI/BOC, относящийся к этому release.
- Скомпилированные BOC, ABI snapshots, wrapper output, `docs/build-hashes.json`, записи StateInit/address derivation и ссылки на CI checks для точного коммита.
- Доступ к тестам/trace и заявленной migration scope. Reviewer получает материалы read-only; секреты и закрытые ключи не передаются.
- Пустую копию reviewer checklist и отдельный раздел evidence §6 для findings, критичности, remediation commit, повторной проверки и ограничений.

### Обязательные области ревью

- **A1–A10 — исходники:** lazy parse/mutation, nullable, union dispatch, bounce idempotency, replay/query-id, gas reserves, авторизация/timelock, supply cap/mint authority, withdrawal/fees и pause/guardian.
- **B1–B6 — артефакты:** StateInit layout и code references; независимые hashes; минимум пять getter decoders; mint/transfer/timelock send encoders; адресная деривация; `security:check` и `deployment:preflight` на exact commit.
- **C1–C3 — state transition:** применить, если есть миграция или обязательства. Если это fresh deployment, reviewer письменно фиксирует zero migration scope и основания; при обнаружении обязательств — остановка и отдельный plan.
- **D1–D3 — подпись:** reviewer подтверждает завершение применимых строк; critical/high findings закрыты и перепроверены; запись/ссылка добавлена в evidence.

Результат handoff: подписанная независимым reviewer копия checklist, полный findings register, ссылки на исправления и повторную проверку, reviewer name/date и exact SHA. Незаполненные строки, неразрешённые critical/high findings или ревью другого коммита оставляют Gate 4 открытым. Это internal review; оно не заменяет отдельный Gate 16 security audit. [1] [10]

## Telegram и Cloudflare: безопасный план восстановления

Этот раздел задаёт порядок для владельца аккаунтов. Он не получает, не запрашивает и не хранит секреты. Из исходных материалов известны отозванный Telegram bot token и Cloudflare Managed Challenge; детали Cloudflare zone/rule и текущая доступность аккаунта нужно подтвердить владельцу в панели.

### 1. Заморозить автоматические изменения

- Пока владелец не проверил окружение, не запускать `.github/workflows/worker-deploy.yml`, `worker/ci-deploy.sh` или `worker/configure-telegram.sh`.
- Workflow запускается вручную и автоматически при push изменений в `worker/**` на `main`. Он может развернуть Worker, записать Worker secrets, включить workers.dev subdomain, поставить Telegram webhook и обновить команды. `setWebhook` передаёт `drop_pending_updates=true`, что удаляет ожидающие Telegram updates. Это не безопасный read-only smoke test. [11] [12]
- Не менять firewall/WAF глобально ради диагностики. Сначала сохранить существующие настройки и собрать событие/время ошибки.

### 2. Установить, где именно появляется Managed Challenge

- Владелец Cloudflare проверяет Security Events/WAF logs, Worker logs и URL, фактически зарегистрированный в Telegram webhook. Фиксирует точное время, hostname/path, action/rule ID и request ID, не копируя токены или заголовки.
- Сопоставить URL с Worker config: `ci-deploy.sh` формирует webhook вида `https://<worker>.<subdomain>.workers.dev`. Проверить, действительно ли challenge относится к этому endpoint, или к custom domain/другой зоне. Не предполагать, что изменение настройки сайта исправит webhook.
- Проверить account, worker name, route, workers.dev subdomain, TLS/HTTPS и используемую KV binding. Если challenge блокирует веб-трафик, рассмотреть только точечное изменение для подтверждённого webhook route с сохранением остальных правил; Cloudflare account owner утверждает его.

### 3. Сверить Worker target и KV до деплоя

`worker/README.md` дублировал KV namespace ID `942b459ec7744660a78dedbd648207d9`, а `worker/wrangler.toml` в том же `origin/main` задаёт `aecc9cbc0089401b8625f58a5a2bd8ef` для binding `CACHE`. Копия ID из README удалена: единственный источник истины — `worker/wrangler.toml`, совпадение проверяет `tests/worker_kv_binding.test.mjs`. Остаётся решение владельца, какой namespace содержит рабочие данные: выбирать его по документации нельзя. Владелец подтверждает Cloudflare account, namespace и наличие данных. Не создавать новый namespace и не менять binding до решения о сохранении существующего KV. [13] [14]

### 4. Ротировать секреты у владельцев

- Владелец бота отзывает недействительный token и выпускает новый непосредственно в BotFather. Старый token не использовать и не пересылать.
- Владелец Cloudflare выдаёт отдельный least-privilege API token, ограниченный нужным аккаунтом и правами Worker deploy/secret management. `CLOUDFLARE_ACCOUNT_ID` задаётся только при необходимости workflow.
- Владелец создаёт новый случайный `WEBHOOK_SECRET` в своём approved secret manager. Один и тот же новый value связывается между Telegram webhook и Worker secret. Ни значение, ни export-команда с value не входят в evidence.
- `BOT_TOKEN`, `WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN` и при использовании `TONCENTER_API_KEY` вводятся владельцем в утверждённый секретный канал. Никогда не печатать их, включать в shell history, issue, чат или build log.

### 5. Проверить и только затем планировать изменение

- До любого deploy владелец проверяет exact commit, diff `worker/**`, binding `CACHE`, account/worker target, workflow inputs, права GitHub Environment и что workflow не выберет неправильный namespace.
- Решение о запуске workflow отдельно утверждает владелец. Сначала определить судьбу pending updates: действующий скрипт задаёт `drop_pending_updates=true`. Если updates должны сохраниться, запуск текущей процедуры блокируется до отдельного согласованного решения и безопасного варианта конфигурации.
- После отдельного разрешения владелец проверяет `/getWebhookInfo` (результат очищается от чувствительных полей), webhook health и Worker logs. Тестирует `/start`, `/help`, `/contracts`, `/pool`, `/farm`; последние команды должны остаться read-only запросами к testnet getters. Не тестировать `/broadcast`, массовые сообщения или реальную покупку Stars в production.
- Локальные тесты `node --check worker/bot-worker.js` и `node --test tests/worker-bot.test.mjs` используют mocks и не требуют Telegram/TON secrets. Они подходят до внешнего изменения.

### 6. Что положить в secret-free evidence

Записать exact commit, владельца/время, Worker deployment/version ID, обезличенный URL/route, подтверждение актуальности KV binding без содержимого KV, очищенный статус health/webhook, результаты команд smoke, alert/event ID и действия по pending updates. Не прикладывать токены, заголовки, URL с token path, raw secret JSON или полные необработанные логи.

## Gate 8: последовательность read-only подготовки B5–B10

На `origin/main` есть четыре testnet account address: `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi`, `QuasarAdminTimelock`. В `deployment.json` опубликованы три первых/модульных адреса за исключением Wallet; Worker `CONTRACTS` содержит четыре тестнет-адреса. Snapshot на 11 декабря документирует `last_transaction_lt`; B5–B9 не выполнялись. Это только исходное состояние, не доказательство functional rehearsal. [5] [6]

### Фаза 0. До любых тестов

1. Зафиксировать полный release SHA, владельцев и testnet-only scope. Использовать утверждённый `QuasarMasterCore` target и проверить scenario crosswalk; отдельное решение о deployment legacy `QuasarMaster` в этот release не входит.
2. Зафиксировать `STATEINIT_TIME`, owner/master/module addresses, версии ABI и хешей. DeFi и Timelock адреса зависят от StateInit time; не подменять действующие адреса историческим offline расчётом.
3. Сверить роли, но не публиковать и не проверять секреты: публичные адреса owner/admin/guardian/treasury/oracle должны быть различны в паке. Владельцы ключей подтверждают custody безопасным challenge или своим отдельным процессом.
4. Подготовить Stage A dry-run. На чистом checkout выполнить `npm ci`, `./scripts/setup-toolchain.sh`, `npm run deployment:preflight`, `npm run rehearsal:dry-run`, `npm run test:tolk`, `npm run lint:all`, `npm run typecheck`, `npm run pins:check`, `npm run deployment:modules:dry-run` и `npm run testnet:smoke`. Проверить workflow/source: для dry-run должны оставаться `BROADCAST=0`, `DRY_RUN=1`, без открытия wallet, signing или send. Второй оператор повторяет Stage A на exact SHA. Сохранить PASS/FAIL/SKIP с причиной; SKIP human release-check не выдавать за PASS.
5. Передать crosswalk reviewer для проверки до создания machine-readable evidence. Рекомендуемый черновой mapping ниже не становится утверждённым без reviewer/governance.

| Группа | Granular IDs | Что потом должно доказать on-chain evidence |
|---|---|---|
| B5: mint/transfer/burn | `master-mint`, `master-transfer`, `master-burn`, `wallet-transfer` | Getter/supply и wallet balances до/после |
| B6: DeFi happy paths | `defi-liquidity`, `defi-swap`, `defi-farming` | Pool/reserve/LP changes, amounts и minOut/deadline, reward state |
| B7: Timelock happy path | `timelock-execute-after-delay` | Queue/execute traces и доказательство истечения delay |
| B8: reject / недостаточный баланс | `master-unauthorized-admin`, `wallet-insufficient-balance`, `timelock-execute-too-early`, `timelock-invalid-target` | Точные exit codes и неизменные balances/state |
| B9: malformed / bounce | `wallet-bounce-accounting`, `defi-bounce`, `all-invalid-message`, `all-underfunded-bounce` | Traces/exit codes по каждому затронутому контракту; возврат value и сохранение accounting, включая cross-contract путь DeFi → Wallet |
| B10: reconciliation | Не отдельный scenario ID из списка валидатора | Полный schema v2 pre/post snapshot по четырём адресам и построчное объяснение всех balance и `last_transaction_lt` дельт |

Crosswalk должен покрывать все 16 IDs ровно один раз, сохранять требуемые validator `contract` и `category`, а также явно связывать несколько tx/traces с одной записью, если scenario требует действий на нескольких аккаунтах. B10 остаётся отдельным reconciliation evidence, не нужно придумывать для него ID. [4] [5]

### Фаза 1. B10 baseline — read-only и до любой функциональной активности

Снять baseline после подтверждения адресов/текущих deployment, но до B5–B9. В `scripts/b10_reconciliation.py` схема v2 требует все четыре адреса и сохраняет `state`, `code_hash`, `balance`, `last_transaction_lt` для каждого. TON Center API key нужен скрипту, но значение остаётся в локальном окружении владельца и не попадает в JSON/evidence. Команда ниже только читает account information и записывает локальный файл. Адреса берутся из утверждённого evidence; пример здесь не подставляет секреты. [4] [15]

```bash
export MASTER_ADDRESS='<approved QuasarMasterCore address>'
export QSR_WALLET_ADDRESS='<approved QuasarWallet address>'
export DEFI_ADDRESS='<approved active QuasarDeFi address>'
export TIMELOCK_ADDRESS='<approved active QuasarAdminTimelock address>'
# TONCENTER_API_KEY задаёт только оператор из своего secret manager.
python3 scripts/b10_reconciliation.py capture --out artifacts/b10-pre.json
```

Проверить, что schema — v2 и присутствуют ровно четыре ожидаемых адреса. Для каждого адреса сопоставить local BOC с on-chain **TON `Cell.hash()`** по `BUILD_HASH_METHOD.md`. Не сравнивать B10 `code_hash` (SHA-256 декодированных BOC bytes) напрямую с `Cell.hash()`; это разные значения. Если `state` или code fingerprint отличаются, адрес иной/код сменился, либо source/ABI не совпадают — остановить rehearsal. Сохранить timestamp и источник account data без ключа API. [15] [16]

### Фаза 2. Подготовить B5–B9 без отправки

Для каждого сценария ниже разрешены локальный Acton emulation, source/ABI inspection, подготовка expected getters/exit codes и read-only account snapshots. Не строить здесь production send loop и не подписывать/отправлять prepared payload. Статус остаётся `PENDING` до отдельного governance-approved testnet run с транзакционным evidence.

- **B5 / master и wallet:** локально проверить happy-path планы mint → transfer → burn и wallet transfer, ожидаемые supply/balance deltas и ABI `QuasarMasterCore`. Не фиксировать адрес или PASS до отдельного testnet run с транзакционным evidence. Приложить pre/post getter design.
- **B6 / DeFi:** локально прогнать Acton/emulator happy paths liquidity, swap и farming; подготовить ожидаемые pool getters, amounts, minOut/deadline и LP/reward state. Не перечислять ликвидность и не вызывать методы контракта в сети.
- **B7 / Timelock:** офлайн проверить message encoding, target validation и ожидаемый rejection до срока. На активном аккаунте `get_min_delay() = 259200` секунд. Без on-chain queue transaction 72-часовые часы не запущены. После отдельно разрешённого testnet queue только владелец зафиксирует подтверждённое время; сначала сделать too-early attempt, затем ждать не менее 259200 секунд с queue, и лишь затем разрешённый execute. В текущем no-broadcast плане ни queue, ни ожидание, ни execute не выполняются и Gate 8 остаётся открытым.
- **B8 / отказ:** в emulator подтвердить unauthorized-admin, insufficient-balance, too-early execute и invalid-target ветки. Для будущего on-chain evidence ожидать transaction trace, конкретный exit code и неизменность затронутого state. Исторические gas aborts не являются доказательством business authorization failure.
- **B9 / bounce и malformed:** локально проверить wallet/DeFi bounce, неизвестный opcode и underfunded bounce по Master/Wallet/DeFi; отдельно включить cross-contract путь DeFi → Wallet. Подготовить перечень проверяемых балансов и ledger fields до/после. Без on-chain сообщения это только emulator result.

### Фаза 3. B10 compare после подготовки

Если никакие network messages не отправлялись, допустим только повторный read-only `capture/compare` для проверки отсутствия неожиданных сетевых изменений. Команда сравнения с baseline:

```bash
python3 scripts/b10_reconciliation.py compare --baseline artifacts/b10-pre.json
```

Любое изменение `state` или `code_hash` — hard failure. Для каждой `balance` и `last_transaction_lt` delta найти соответствующую chain transaction; `last_transaction_lt` сам по себе не объясняет причину. При неожиданной транзакции, изменении code/state, неполном ответе API или незаполненном объяснении остановить работу и повторно согласовать baseline/scope. Сохранить diff отдельным артефактом. Нулевой diff после локальных тестов подтверждает только отсутствие наблюдённых изменений между снимками; он не закрывает B5–B9 и не является Gate 8 PASS. [4] [15]

### Фаза 4. Evidence schema и критерий остановки

Будущий machine-readable rehearsal JSON должен содержать schemaVersion, testnet, releaseCommit, stateInitTime, четыре contract records с адресами/codeHash/stateInitHash, пять различных публичных role addresses, 16 уникальных granular IDs с правильной парой contract/category, статусами, tx hash, trace/evidence и ISO observedAt. Ключи не должны совпадать с шаблоном секретных имен, который режет validator; API key не включать ни под каким именем. Три approval (`securityReview`, `keysVerified`, `independentRehearsal`) выставляют соответствующие люди, не исполнитель. [4] [5]

В будущем отдельная команда `npm run testnet:rehearsal:check -- <evidence.json>` может подтвердить структуру (`GO`). Она не сверяет смысл tx сама по себе, не подтверждает человеческие подписи и не разрешает deployment. Независимый reviewer должен открыть каждый tx hash в explorer/API, сверить trace, getter values и ожидаемые exit codes. Любой code hash mismatch, missing ID, неправильный master target, необъяснённая B10 delta или незавершённый 72-часовой интервал блокирует приёмку. [4]

Поскольку текущий запрос запрещает broadcast, конечный результат B5–B10 по этому документу — пакет готовности и, при необходимости, read-only baseline/diff. Все on-chain scenario statuses остаются `PENDING`; в release status/evidence не добавляются вымышленные tx hashes и не ставятся `PASS`.

## Итоговый порядок принятия решения

1. Governance фиксирует fresh-deployment scope, migration boundary, master target и testnet-only разрешение для будущих транзакций.
2. Второй оператор независимо выполняет Gate 3 на exact commit; полный digest и clean-checkout evidence сверяются с владельцем проекта.
3. Независимый рецензент выполняет Gate 4 на том же commit, подписывает строки и передаёт findings для исправления/re-review.
4. Владельцы ключей и governance подтверждают Gate 6 по signer policy. Никакие секреты не передаются в репозиторий или агенту.
5. До любого on-chain rehearsal отдельно принимается решение о broadcast. При текущем запрете выполняется только Stage A, подготовка crosswalk, local/emulator проверки и read-only B10 capture/compare; Gate 8 остаётся открытым.
6. После отдельной авторизации и реального testnet rehearsal reviewer проверяет Gate 8; operations развёртывает мониторинг и проводит Gate 11 drills.
7. Governance заполняет и подписывает Gate 13 pack после Gate 3/4/6/8/11/16. Квалифицированный аудитор закрывает Gate 16 на exact release source.
8. Только затем governance отдельно принимает Gate 17 mainnet-readiness decision. Deployment, подпись, миграция, изменение `website/deployment.json` и публикация оформляются отдельными разрешениями.

## Источники в зафиксированном `origin/main`

[1]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/RELEASE_GATES_STATUS.md "Release gates status"
[2]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/MAINNET_READINESS_CHECKLIST.md "Mainnet readiness checklist"
[3]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/TESTNET_BOOTSTRAP_PLAN.md "Testnet bootstrap plan"
[4]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/GATE8_REHEARSAL_CHECKLIST.md "Gate 8 rehearsal checklist"
[5]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/RELEASE_EVIDENCE_TEMPLATE.md "Release evidence template"
[6]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/website/deployment.json "Published testnet deployment configuration"
[7]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/release-manifest.json "Release manifest at main snapshot"
[8]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/scripts/build_manifest.ts "Release manifest generator"
[9]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/package.json "Project scripts"
[10]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/INTERNAL_REVIEW_CHECKLIST.md "Internal review checklist"
[11]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/.github/workflows/worker-deploy.yml "Cloudflare Worker deployment workflow"
[12]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/worker/ci-deploy.sh "Worker and Telegram deployment script"
[13]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/worker/README.md "Worker operations guide"
[14]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/worker/wrangler.toml "Cloudflare Worker configuration"
[15]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/scripts/b10_reconciliation.py "B10 read-only reconciliation utility"
[16]: https://github.com/Alexkkkkk/QUASAR/blob/6a540a7cd101116b6801affb9e6a5ed1b2a2bf37/docs/BUILD_HASH_METHOD.md "TON code hash method"
