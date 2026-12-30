# Changelog
## Unreleased

### Added

- Dedicated `QuasarMasterCore` Tolk suite (`tolk/tests/quasar-master-core.test.tolk`):
  deployment/initial storage, owner-only mint, supply cap, burn notification from
  the derived wallet, forged-burn rejection, TEP-89 discovery, `get_jetton_data`,
  `get_wallet_address` and the bounce path.
- `scripts/check_deployer_balance.py` plus `tests/test_deployer_balance.py`:
  fail-closed deployer balance guard for the testnet broadcast.
- `docs/CORE_VS_LEGACY_MIGRATION.md`: core vs legacy scope and the module-based
  migration decision.
- `website/deployment.json` publishing the TON testnet `QuasarMasterCore` address.

### Changed

- `scripts/build_manifest.ts` gained a fail-closed `--verify` mode: it recomputes
  `manifestSha256`, re-hashes every recorded artifact, refuses missing or modified
  entries and rejects secret-like paths; the shared checks workflow now generates,
  verifies and uploads `docs/release-manifest.json` for every successful build.

- `deploy-testnet.yml` now requires an explicit `owner_address`, restricts
  `broadcast=true` to an in-workflow branch allowlist, and verifies the deployer
  balance before opening the wallet.
- `check_deployment.ts` accepts a core-only testnet artifact (non-negative
  supply, `master` required, `defi`/`timelock` optional); mainnet rules unchanged.
- README / README.en / ABI docs describe the deployed core instead of the legacy
  Master, including the on-chain getter results.

## 2026-12-01 — test(tolk): закрытие приёмочных остатков issue #300 (T-23/T-25/T-26)
- T-23: добавлен regression AI signed-authority пути `AiToggleMinting` (включение через `AiSetOracle`, отказ exit 1001 при выключенном AI, cooldown exit 1005, отказ Mint, неизменность trading).
- T-25: boundary-матрица TEP-74 transfer — 70 mTON floor без excess, 80/90 mTON и above-band с точным residual `TokenExcesses`, отказ ниже floor (exit 115), пропуск excess при null response destination.
- T-26: TEP-89 external-address и masterchain owner возвращают `addr_none` с точной сериализацией `TakeWalletAddress` для include_address true/false.
- Только тесты: контракты, ABI и build hashes не изменяются; Acton suite на pinned 1.2.1 — 109/109 зелёные.
## 2026-11-29 — fix(defi): escrow-расчёты QSR и снятие глобального lock (#300, T-34)
- Аудит issue #300 нашёл четыре дефекта сверх исходного описания: `requireNoPendingQsrSwap` блокировал все операции с резервом из-за одного зависшего payout (постоянный DoS ценой одного swap), revert в buyback-уведомлении оставлял QSR вне учёта, `CancelBuybackSwap` очищал Master без ответа DeFi, а `deferredBuyback` был единственным слотом вместо очереди. Протокол зафиксирован в `docs/protocol/QSR_SETTLEMENT_V3.md`.
- Кошелёк пула переведён на escrow: `PoolPayout` списывает сумму в `pendingPoolPayouts` и атомарно отвечает `PayoutEscrowed`; `ClaimPoolPayout` доставляет выплату beneficiary (или permissionless на него), `TokenExcesses` подтверждает доставку, bounce сохраняет escrow и сбрасывает только маркер попытки. `QueryPoolPayout` отдаёт `PoolPayoutState`.
- DeFi хранит per-swap реестр `pendingQsrSwaps` (`status` 1/2, `createdAt`), принимает `PayoutEscrowed`/`PoolPayoutState`/`ResolveQsrSwap`, исполняет `heldBuybacks` через `ExecuteHeldBuyback` и находит swap по payout ID через `qsrSwapByPayout`. Глобальный lock и `deferredBuyback` удалены.
- Master: `CancelBuybackSwap` удалён, добавлен `BuybackHeld` с `EventBuybackHeld`; `BuybackTon` при `buybackSwapPending == 0` принимает proceeds исполненного held-buyback и отправляет их в treasury.
- Recovery-блок DeFi получил версию 3; decoder принимает v1/v2 и нормализует single-slot swap и активный deferred buyback в новые map. Layout кошелька расширен `pendingPoolPayoutClaims`, поэтому upgrade поверх live адреса запрещён — cutover только fresh StateInit.
- Acton: 100 тестов зелёные (было 93), включая legacy v1/v2 fixtures, параллельные payout'ы, `ResolveQsrSwap` до/после таймаута, подделки и дубликаты callback'ов, held buyback и Master-side `BuybackHeld`/unsolicited `BuybackTon`. `scripts/setup-toolchain.sh` теперь скачивает installer закреплённого тега, а не `latest`.
- Изменение кода меняет code hash и адреса производных контрактов; ABI snapshots и `docs/build-hashes.json` пересобраны. Deployment остаётся NO-GO до независимого аудита и testnet rehearsal.

## 2026-10-23 — fix(tolk): завершение адаптации ABI и build publication (#293)

- ABI snapshots переведены на schema 3: поля публичных getter-структур, вложенные `Cell<T>`/maps и `any_address` больше не теряются; новый неизвестный вид типа отклоняется. Добавлены offline-регрессии codec.
- Атомарная публикация Tolk-артефактов восстанавливает прежний реальный каталог при сбое первого symlink commit. Offline-тесты покрывают целостность, блокировку и отказ стадий сборки.
- Расширены Tolk-регрессии сообщений, авторизации и bounce; инструкции установки, активная память агента и Tolk-only policy приведены к Acton 1.2.1.
- Tolk-контракты, их storage schema и bytecode не изменяются этим исправлением. Историческое Tact evidence сохранено; deploy, merge и реальные on-chain операции не выполнялись. Внутренний security review нового поколения остаётся отдельным gate.
- Ветка перенесена на актуальный `main` с parity gate #292. Различие `any_address` разрешено только для двух существующих TEP-89 owner query fields; негативные тесты не допускают ослабления остальных address/optionality проверок.
- CodeQL path-check/read race в policy scanner устранена через Dirent и чтение того же открытого file descriptor с `O_NOFOLLOW`; добавлена регрессия отказа symlink. Security rule не отключалось.

## 2026-10-22 — fix(web): точные суммы и защита подписи в отдельной ветке

- Добавлен точный string → BigInt парсер сумм с ограничением TON Coins; transaction values больше не округляются через Number.
- Website проверяет testnet chain и текущий account, передаёт network/from, нормализует адрес назначения и блокирует параллельные запросы подписи с восстановлением controls.
- QSR deposit отвергается при смене account во время getter-запроса; штатный формат адресов deployment artifacts поддерживается.
- Tasks обновляет default Jetton master при смене URL, не затирая ручной ввод. Добавлены поведенческие регрессионные тесты website и Tasks.
- Согласована security-документация с текущим кодом. Полные ограничения и результаты проверки: `docs/COMPLETION_2026-10-22.md`.
- Изменения опубликованы в draft PR #272 из `ai/107-completion-hardening`; на head `bdb8703` GitHub CI завершился успешно (15 успешных проверок, 10 пропущено). Merge и deployment не выполнялись. Корневой `npm audit` чист; `npm audit` вложенного приложения остаётся красным: 50 high и 7 moderate advisories. Контракты не менялись. В diff ветки также есть правки двух reusable workflow и корневого lock-файла; эти защищённые пути требуют отдельного внимания при review по `AGENTS.md`.

## 2026-10-09 — ci(automation): единый контур QUASAR — оркестратор и reusable-модули (эпик #145)

- `ci(automation)`: добавлен оркестратор `.github/workflows/quasar.yml` — единственная
  точка входа для событий меток, pull request и расписаний; решение принимает чистый
  роутер `scripts/router.mjs`, покрытый `tests/router.test.mjs` (#147, #149).
- `ci(automation)`: логика пяти workflow'ов перенесена в reusable-модули
  `_ai-fix.yml`, `_ai-review.yml`, `_close-issues.yml`, `_hub-audit.yml`, `_stale.yml`;
  удалены их прежние event-файлы (`ai-fix-agent.yml`, `ai-review.yml`,
  `autopilot-issues.yml`, `hub-audit.yml`, `stale.yml`) — orphan-триггеров не осталось
  (#148, #149).
- `feat(ci)`: добавлены модули L3 и guardrails: `_ai-merge.yml` (merge по метке
  `ai-merge-ok` только для агентских веток при зелёных checks и человеческом approval),
  `_pr-polish.yml` (ограниченный 15 итерациями авторемонт с меткой `needs-human`),
  `_dms.yml` (dead man's switch) (#155, #156, #149).
- `security(ci)`: write-права вынесены с уровня workflow на уровень job
  (`pages.yml`, `ai-issue-discuss.yml`); секреты передаются модулям явно, без
  `secrets: inherit` (#150, #156).
- `ci(audit)`: `scripts/hub_audit.ts` расширен правилами иммунной системы — write на
  уровне workflow, `workflow_call`-only модули, orphan-триггеры, дубли расписаний,
  наличие точки входа контура (#150).
- `test`: `npm test` теперь прогоняет и `tests/router.test.mjs`; обновлены
  `tests/automation_hub.test.ts`,
  `tests/repository_page_safety.test.ts`, `tests/ai_review_workflow.test.ts`.
- `chore(setup)`: добавлены метки `ai-merge-ok` и `needs-human`.

## 2026-10-06 — review: TON Connect manifest source link and guard coverage

- docs(ton): отчёт `CONFORMANCE_FIX_2026-09-28` ссылался на руководство по манифесту TON Connect
  по пути `.../ton-connect/guidelines/creating-manifest`, который отдаёт HTTP 404;
  заменено на действующую страницу `applications/ton-connect/core-concepts`
  (таблица обязательных/опциональных полей манифеста и требования к хостингу) — F-45.
- test: `tests/ton_doc_links.test.ts` дополнен отозванным путём манифеста и
  положительной проверкой, что отчёты цитируют достижимую страницу.

## 2026-10-06 — review: TON Docs link conformance and the missing oracle keygen command

- docs(ton): три цитируемые ссылки на TON Docs отдавали HTTP 404
  (`.../jettons/get-jetton-wallet`, `.../blockchain-basics/languages/tact`,
  `.../contracts-specs/jetton-standard`); заменены на достижимые первоисточники
  (`.../jettons/find`, `/tolk/overview`, `.../jettons/overview`) — F-39, F-40, F-41.
- fix(scripts): документация и `.env.example` требовали `npm run oracle:keygen`,
  но скрипт не был определён в `package.json`; добавлен
  `"oracle:keygen": "tsx scripts/ai_oracle.ts keygen"` — F-42.
- test: добавлены `tests/docs_command_conformance.test.ts` (каждая команда из
  документации существует) и `tests/ton_doc_links.test.ts` (отозванные пути
  TON Docs не возвращаются) — F-43, F-44.
- docs: обновлён список проверок и открытых пунктов.

## 2026-10-03 — синхронизация гейтов ИИ-агента с CI (PR #103)

- Job проверки ИИ-агента запускает тот же набор гейтов, что и QUASAR CI: добавлен `npm run deployment:check`.
- Версия Node в job-е проверки читается из `.nvmrc` (единый источник истины тулчейна) вместо жёстко заданной `24`.
- Регрессионный тест проверяет синхронность гейтов и версии Node между `ci.yml` и `ai-fix-agent.yml`.
- Уточнён guard «workflow не должен деплоить»: отрицательный lookahead не даёт ему ложно срабатывать на read-only гейт `npm run deployment:check`.

## 2026-10-03 — ci: изолированный ИИ-агент для issue (#103)

- ci: удалён устаревший shell-capable `.github/workflows/ai-fix.yml`;
  единственный агент по метке `ai-fix` — изолированный
  `.github/workflows/ai-fix-agent.yml` (read-only генерация,
  отдельная валидация на чистом checkout, draft PR без write-доступа).
- ci: `docs/ai/AI_ISSUE_AGENT.md` добавлен в protected-path pattern,
  чтобы сгенерированный патч не мог изменить инструкцию агента.
## 2026-10-02 — review: off-chain hosting, toolchain, AI agent, multisig runbook

- fix(tep64): host off-chain jetton metadata on a JSON-capable origin
  (`website/metadata.json` -> GitHub Pages `application/json`; image ->
  `image/png`) and make the deploy preflight reject a non-JSON metadata
  content type (#77).
- ci: read the Node version from `.nvmrc` via `node-version-file` so CI and
  local runs share one toolchain, and add the `deployment:check` gate.
- ci: remove `.github/workflows/autopilot-automerge.yml`, which enabled
  auto-merge for every pull request without human review (#94).
- feat(ci): add `.github/workflows/ai-fix.yml` — a manual-`ai-fix`-label
  Groq API agent that works in an `ai/<issue>-*` branch and opens a draft PR
  only after `lint`, `security:check`, `test` and `tsc` pass; no merge, no
  deploy, no deploy secrets. Add `GROQ.md` rules and
  `docs/ai/AI_ISSUE_AGENT.md` (#94).
- docs: add `docs/MULTISIG_HANDOFF_RUNBOOK.md` for wiring external 2-of-N
  multisig ownership through the existing timelocked two-step (#86).
- test: add regression guards for gate sync.


All notable changes to this repository are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
`MAJOR.MINOR.PATCH` versions from `package.json`.

Nothing in this file is a claim of yield or production safety.

## [Unreleased]

### Added

- `tests/ton_doc_conformance_fix_2026_09_30.test.ts`: regression coverage for the 2026-09-30 documentation pass — TEP-64 off-chain content without a URI is rejected on-chain, TEP-89 answers `addr_none` for an unaddressable owner, and no zero-value send relies on base mode 0.

### Fixed

- `contracts/quasar.tact`: `ProposeContent` accepted a TEP-64 `0x01` content cell with no URI and now rejects a cell without a prefix byte as well ([TEP-64](https://github.com/ton-blockchain/TEPs/blob/master/text/0064-token-data-standard.md)).
- `contracts/quasar.tact`: `_workchainOf` mis-decoded every address that is not `addr_std$10`, so a `provide_wallet_address` query about an unaddressable owner returned a derived wallet address instead of `addr_none` ([TEP-89](https://github.com/ton-blockchain/TEPs/blob/master/text/0089-jetton-wallet-discovery.md)).
- `contracts/quasar.tact`: the `BurnConfirmed` leg used a zero value with base mode 0, which fails with exit code 37 and was swallowed by `SendIgnoreErrors`; it now pays its forward fee separately ([message modes](https://docs.ton.org/v3/documentation/smart-contracts/message-management/message-modes-cookbook)).

- `tests/property_invariants.test.ts`: deterministic invariant coverage for issue #63 (CPMM `k` monotonicity across a seeded swap path, LP quote/burn quote round-trips, and staking-accounting conservation).
- `scripts/build_hashes.ts`, `docs/build-hashes.json`, and the `hashes:build` script: reproducible SHA-256 publication for compiled `.code.boc` and `.abi` artifacts. CI now uploads the hash manifest as an artifact for issue #62.

### Changed

- `README.md` and `WHITEPAPER.md` now point readers to the repository issue tracker and mark the legacy veto fields as inactive compatibility state, not an active governance feature.

### Added

- TEP-64 managed jetton metadata (issue #58): `ProposeContent`,
  `"Cancel Content"` and `"Apply Content"` receivers plus `get_pending_content`
  and `get_content_at` getters. A metadata change is two-step and only applies
  after `ownerTransferDelay` (48h), mirroring the wallet-code migration, so a
  mistake in the metadata URI is no longer permanent.
- `scripts/lib/tep64.ts`: builds and preflights TEP-64 content cells
  (`0x01 ++ uri` off-chain and `0x00 ++ dictionary` on-chain layouts) before a
  proposal is broadcast, and decodes them for review.
- `tests/tep64_content.test.ts`: on-chain round trip, timelock, owner-only and
  prefix-validation coverage.
- `scripts/check_dapp_abi.ts` and the `abi:dapp` npm script: the dApp opcode map
  in `website/tonconnect.js` is now verified against the compiled ABI in CI
  (issue #61).

### Fixed

- TEP-89 (issue #60): the master now answers `provide_wallet_address` with
  `wallet_address = addr_none` when it cannot derive a wallet address for the
  requested owner (workchain mismatch), as the standard requires, instead of
  returning a computed address that belongs to another workchain.
- TEP-64 (issue #58): a staged content cell whose first byte is neither `0x00`
  nor `0x01` is rejected before it reaches the pending slot.
- TEP-89 (issue #60): `wallet-discovery` is accepted as a decodable TEP-64
  attribute in the off-chain helper.

### Changed

- `scripts/deploy_all.ts` builds the pool metadata cell through
  `scripts/lib/tep64.ts` instead of inline cell construction.
- `scripts/security_check.ts` asserts the metadata proposal path, the TEP-89
  workchain branch and the wallet-side discovery handler.
- `docs/abi/*.json` regenerated for the new message and getters.

### Security

- No secret, wallet material or deployment state is committed. The dApp reads
  addresses from `website/config.js`, which ships empty.
