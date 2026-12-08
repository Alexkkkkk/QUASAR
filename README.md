# QUASAR

**Русский** · [English](README.en.md)

**Предзапусковой прототип Jetton и DeFi для TON.** Канонические smart contracts проекта написаны на **Tolk** и собираются закреплённым **Acton 1.2.1**. Версия пакета — `3.0.0`.

[![QUASAR CI](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml)
[![QUASAR Tests](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml)
[![QUASAR security depth](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml)
[![TON](https://img.shields.io/badge/blockchain-TON-0098EA)](https://ton.org/)
[![Tolk](https://img.shields.io/badge/contracts-Tolk-2F80ED)](https://docs.ton.org/tolk/overview)
[![Acton](https://img.shields.io/badge/toolchain-Acton%201.2.1-blue)](https://ton-blockchain.github.io/acton/docs/installation)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

> [!WARNING]
> **QUASAR не запущен в production и не имеет mainnet-адресов.** Не отправляйте реальные средства и не воспринимайте APY, rewards или другие расчётные показатели как обещание доходности. В TON **testnet** развёрнут только базовый core-контракт `QuasarMasterCore` (`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`); legacy-функциональность (`QuasarMaster`: governance, staking, vesting, referrals, buyback, DeFi) в него **не входит**. До production deployment обязательны testnet rehearsal и подписанное решение о выпуске.

> [!IMPORTANT]
> Активное поколение контрактов — только Tolk/Acton. Оно **не** является автоматически совместимым со старым Tact-поколением: отличаются код, storage schema, `StateInit`, адреса и ABI. Старые адреса и состояние нельзя считать совместимыми без отдельного migration plan.

## Содержание

- [О проекте](#о-проекте)
- [Статус и границы](#статус-и-границы)
- [Актуальный testnet status](#актуальный-testnet-status)
- [Архитектура](#архитектура)
- [Структура репозитория](#структура-репозитория)
- [Быстрый старт](#быстрый-старт)
- [Команды](#команды)
- [CI и security pipeline](#ci-и-security-pipeline)
- [ABI и совместимость](#abi-и-совместимость)
- [Deployment safety](#deployment-safety)
- [Операционный deployment reference](#операционный-deployment-reference)
- [Документация](#документация)
- [Вклад в проект](#вклад-в-проект)
- [Безопасность и лицензия](#безопасность-и-лицензия)
- [Поддержка проекта](#поддержка-проекта)

## О проекте

QUASAR — инженерный прототип токена QSR и связанных компонентов на TON. В репозитории находятся:

- **Jetton (TEP-74)** — master и wallet с bounce-safe accounting;
- **CPMM-пул** QSR/TON — swaps, liquidity, LP positions и deferred payouts;
- **staking, farming, vesting** и referral accounting;
- **административный timelock** — отложенные и отменяемые admin calls;
- **AI Oracle** — ограниченный интерфейс для подписанных Ed25519-решений (не автономный агент);
- **статический web UI** — TON Connect интеграция, собирается без backend;
- **инженерная обвязка** — воспроизводимая сборка, ABI snapshots, source-level security checks, fuzzing, coverage и mutation testing.

Возможности прототипа не означают готовность к production. Наличие AI Oracle-кода не значит, что автономный агент включён, безопасен или audited. Любые on-chain действия — отдельная security-critical поверхность.

## Статус и границы

| Область | Текущее состояние |
| --- | --- |
| Язык контрактов | Tolk (Acton 1.2.1) |
| Версия проекта | `3.0.0` (`package.json`, `tolk/Acton.toml`) |
| Toolchain | Acton `1.2.1`, закреплён в `tolk/Acton.toml` (`[toolchain]`) |
| Production (mainnet) deployment | Нет опубликованных адресов |
| Testnet deployment | Только `QuasarMasterCore` в TON testnet: [`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`](https://testnet.tonscan.org/address/kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei); отдельное on-chain deployment остальных контрактов не подтверждено |
| Deployment config | [`website/deployment.json`](website/deployment.json) публикует только testnet-адрес core |
| Legacy Tact sources | Удалены из активного репозитория |
| CI deployment / broadcast | Автоматически не выполняются; guarded broadcast доступен только вручную через testnet workflows |
| Website (GitHub Pages) | Публикуется только вручную (`workflow_dispatch`), статика без транзакций |
| Независимый аудит | Актуальная Tolk-версия 3.0.0 независимый аудит **не проходила** |
| Исторические аудиты | Архив отчётов 2026-09/10 в `docs/AUDIT_STATUS.md`; относится к прежнему поколению кода |

В TON testnet сейчас доступен только опубликованный `QuasarMasterCore`. `QuasarMaster`, `QuasarDeFi`, `QuasarAdminTimelock` и отдельный `QuasarWallet`
deployment не подтверждены on-chain. Исходники, ABI, wrappers и локальные Acton-тесты
не заменяют транзакционное доказательство deployment. Поэтому governance, staking,
vesting, referrals, buyback, AI hooks, CPMM, swaps, liquidity, LP/farming, deferred
payouts и delayed admin calls пока не являются доступными testnet-сценариями.

Сборка, тесты и deployment preflight **не** подписывают транзакции, не отправляют
сообщения в сеть и не выполняют migration активов.

## Актуальный testnet status

Состояние, опубликованное в репозитории, намеренно минимально:

- `QuasarMasterCore` — единственный подтверждённый testnet deployment;
- `website/deployment.json` содержит только его адрес и не является реестром расчётных адресов;
- `QuasarWallet`, `QuasarDeFi` и `QuasarAdminTimelock` имеют код, ABI, dry-run и guarded workflow, но не считаются deployed до транзакции и post-deploy verification;
- полная репетиция B1–B10 остаётся отдельным human gate и описана в [`docs/TESTNET_REHEARSAL_RUNBOOK.md`](docs/TESTNET_REHEARSAL_RUNBOOK.md).

Для read-only проверки core используйте `npm run testnet:smoke`. Для адресов модулей
используйте `npm run deployment:modules:dry-run`; эта команда ничего не отправляет в сеть.

## Архитектура

```mermaid
flowchart LR
    User["Пользовательский wallet"] --> Wallet["QuasarWallet<br/>Jetton wallet"]
    Wallet <--> Core["QuasarMasterCore<br/>deployed TEP-74 core"]
    Wallet <--> Master["QuasarMaster<br/>Jetton master и учёт"]
    Wallet <--> DeFi["QuasarDeFi<br/>CPMM, LP и farming"]
    Master <--> DeFi
    Timelock["QuasarAdminTimelock<br/>queued admin calls"] -. "разрешённые цели" .-> Master
    Timelock -. "разрешённые цели" .-> DeFi
    UI["website/<br/>TON Connect UI"] -. "deployment config" .-> User
```

### Контракты

| Контракт | Исходник | Назначение |
| --- | --- | --- |
| `QuasarMasterCore` | [`tolk/contracts/QuasarMasterCore.tolk`](tolk/contracts/QuasarMasterCore.tolk) | **Развёрнутый в testnet** компактный TEP-74/TEP-89 core: supply, owner-only mint, burn, wallet discovery, `get_max_supply`. |
| `QuasarMaster` | [`tolk/contracts/QuasarMaster.tolk`](tolk/contracts/QuasarMaster.tolk) | Legacy jetton master: supply, mint/burn, fees, staking, vesting, referrals, governance и AI hooks. В testnet не развёрнут. |
| `QuasarWallet` | [`tolk/contracts/QuasarWallet.tolk`](tolk/contracts/QuasarWallet.tolk) | Jetton wallet: TEP-74 transfer/burn/notification paths, bounce-safe accounting. Отдельное testnet deployment не подтверждено. |
| `QuasarDeFi` | [`tolk/contracts/QuasarDeFi.tolk`](tolk/contracts/QuasarDeFi.tolk) | CPMM, swaps, liquidity, LP positions, farming, deferred payouts. В testnet не развёрнут. |
| `QuasarAdminTimelock` | [`tolk/contracts/QuasarAdminTimelock.tolk`](tolk/contracts/QuasarAdminTimelock.tolk) | Delayed/cancellable admin calls с проверкой targets и storage. В testnet не развёрнут. |
| Shared records | [`QuasarCommon.tolk`](tolk/contracts/QuasarCommon.tolk), [`QuasarMasterRecords.tolk`](tolk/contracts/QuasarMasterRecords.tolk) | Общие сообщения, wire layouts и serializable records. |

Точные сообщения, opcodes, поля и getters определяются исходниками Tolk и compiler-derived ABI snapshots в [`docs/abi/`](docs/abi/). Описание функции не заменяет проверку фактического состояния, параметров и отказных/bounce-сценариев.

## Структура репозитория

```text
QUASAR/
├── tolk/                          # Канонический Acton-проект
│   ├── Acton.toml                 # Manifest: acton = "1.2.1", contracts, build-пути
│   ├── contracts/                 # QuasarWallet/Master/DeFi/AdminTimelock + shared records
│   ├── tests/                     # Acton emulator, regression и fuzz suites
│   ├── scripts/                   # local-smoke.tolk, storage-fee.tolk
│   └── build/                     # Генерируется `npm run build`, в git не попадает
├── scripts/                       # Сборка, проверки, off-chain инструменты
│   ├── sync_acton.py              # Build + атомарная публикация artifacts
│   ├── setup-toolchain.sh         # Установка закреплённого Acton
│   ├── security_check.ts          # Source-level security invariants
│   ├── acton_abi.py               # ABI snapshot verification
│   ├── check_dapp_abi.ts          # Website/ABI compatibility
│   ├── ai_oracle.ts               # Off-chain oracle: keygen, sign, smoke
│   ├── migration_snapshot.ts      # Fail-closed snapshot/reconciliation tooling
│   └── ai/, optimization/, autofix/  # Вспомогательные и research-модули
├── tests/                         # node:test (.ts) и unittest (.py)
├── docs/                          # ABI, proposals, TON-доки, AI-правила, migration
├── website/                       # Статический TON Connect UI и tracked deployment metadata
├── examples/                      # Учебные counter и ai-agent-wallet (вне сборки QUASAR)
├── integrations/minter-tasks/     # Отдельный Jetton minter web app
├── assets/                        # Логотип проекта
├── .github/workflows/             # CI, tests, dApp, security depth, Pages, release, testnet deploy
├── AGENTS.md / GROQ.md            # Обязательные правила для AI-агентов
├── WHITEPAPER.md                  # Техническое описание реализации
├── CHANGELOG.md                   # История изменений
└── SECURITY.md                    # Политика раскрытия уязвимостей
```

`docs/proposals/` не является источником активных контрактов. Draft-код из этого каталога нельзя подключать к Acton build без отдельного port, compilation, ABI review и regression suite. `examples/` — самостоятельные учебные проекты на Acton 1.2.1, они не входят в сборку, ABI и адреса QUASAR. `integrations/minter-tasks/` — отдельное приложение со своим `package.json` и lock-файлом.

### Примеры и интеграции

`examples/` и `integrations/` лежат в этом репозитории, но **не входят** в сборку QUASAR: это отдельные Acton/Node-проекты со своими тестами, не связанные с ABI, адресами и deployment QUASAR.

| Каталог | Что это | Стек и пины | Чем проверяется |
| --- | --- | --- | --- |
| `examples/counter/` | Минимальный учебный Counter: владелец, счётчик, границы `uint32`, отказные пути и неизвестные сообщения | Tolk, Acton `1.2.1` (`examples/counter/Acton.toml`), контракт `Counter` | `tests/test_counter_example.py`: `acton init --stdlib-only`, `fmt --check`, `build`, `wrapper`, `check`, `test` |
| `examples/ai-agent-wallet/` | Назначаемый владельцем агент-кошелёк: выдача, ротация и отзыв агента, строгий `seqno`, bounce policy `Only256BitsOfBody`, `SEND_MODE_PAY_FEES_SEPARATELY` | Tolk, Acton `1.2.1`, контракт `AgentWallet` | `tests/test_ai_agent_wallet_example.py` — тот же pipeline |
| `integrations/minter-tasks/` | Отдельный Jetton minter web app (React 18 + Vite + TON Connect) с локальным планировщиком задач на `/tasks` | Свой `package.json` (`web@0.1.1`), свой lock-файл, сборка в `build/` | `integrations/minter-tasks/scripts/vitest-compat.mjs`; CI кеширует его lock-файл |

Запуск примеров (нужен Acton):

```sh
cd examples/counter
acton init --stdlib-only
acton fmt --check
acton build
acton wrapper Counter --output-dir wrappers
acton check
acton test
```

```sh
cd integrations/minter-tasks
npm install
npm start          # Vite dev server
npm run build      # tsc --noEmit + vite build → build/
npm test           # scripts/vitest-compat.mjs
```

Границы: регрессии примеров помечены `skipUnless` и выполняются только там, где установлен Acton (job `contracts`); без Acton они пропускаются, а не падают. `integrations/minter-tasks/` — проект, производный от `ton-blockchain/minter`, со своей лицензией MIT, своим README и своим `TASKS.md`; он не подключён к QUASAR TON Connect manifest, не публикуется Pages-workflow этого репозитория и не связан с контрактами в `tolk/contracts/`.

## Быстрый старт

### Требования

| Компонент | Версия | Где закреплено |
| --- | --- | --- |
| Node.js | 22 или 24 | `package.json` → `engines`, `.nvmrc` |
| npm | 11 | `package.json` → `packageManager` (`npm@11.6.2`) |
| Python | 3.11+ | Нужен для `scripts/*.py`, `tomllib` |
| Ruff | 0.17.6 | `requirements.txt` для `lint:py` |
| Acton CLI | 1.2.1 | `tolk/Acton.toml` → `[toolchain]` |
| Git | любая актуальная | — |

### Установка

```sh
git clone https://github.com/Alexkkkkk/QUASAR.git
cd QUASAR
npm ci
python3 -m pip install -r requirements.txt
./scripts/setup-toolchain.sh
npm run build
```

Acton устанавливается отдельно — из [официальной инструкции](https://ton-blockchain.github.io/acton/docs/installation) или скриптом репозитория, который читает версию прямо из `tolk/Acton.toml`:

```sh
./scripts/setup-toolchain.sh          # установка + init stdlib
./scripts/setup-toolchain.sh --check  # только проверка версии
```

`npm ci` устанавливает JavaScript-зависимости, но не устанавливает Acton. `npm run acton:init` обновляет только стандартную библиотеку Acton. Версия CLI закреплена в `tolk/Acton.toml`; команда её не переписывает и не подменяет CLI.

### Первый запуск

```sh
npm run lint
npm test
```

## Команды

### Сборка и контракты

| Команда | Назначение |
| --- | --- |
| `npm run build` | Собрать Tolk-поколение, проверить его и атомарно синхронизировать artifacts. |
| `npm run lint` | `acton fmt --check`, `acton build`, генерация wrappers, `acton check`. |
| `npm run acton:init` | Обновить только стандартную библиотеку Acton. |
| `npm run wrappers:ts` | Алиас для `npm run build` (TypeScript wrappers генерируются в `tolk/build/synchronized/wrappers-ts`). |

### Тесты

| Команда | Назначение |
| --- | --- |
| `npm test` | Build, source security checks, Node.js (`node:test`) и Python (`unittest`) suites. |
| `npm run test:tolk` | Acton emulator tests. |
| `npm run test:tolk:fuzz` | Воспроизводимый fuzz suite с seed `20261024`. |
| `npm run test:tolk:coverage` | Coverage с текущим floor 50% (инженерный gate, не рейтинг качества). |
| `npm run test:tolk:mutation` | Critical mutation testing для `QuasarMaster`. |
| `npm run test:tolk:gas` / `test:tolk:gas:check` | Записать / сверить gas snapshot. |
| `npm run test:tolk:traces` | Сохранить test traces в `tolk/build/synchronized/traces`. |
| `npm run ai:agent:test` | Python unittest discover по всему `tests/`. |
| `npm run oracle:test` | Node.js тесты AI Oracle. |
| `npm run oracle:signals:test` | Тесты oracle signals. |
| `npm run migration:test` | Тесты migration snapshot tooling. |

### Security, ABI и deployment

| Команда | Назначение |
| --- | --- |
| `npm run security:check` | Source-level invariants wallet/master/DeFi/timelock и dApp safety. |
| `npm run abi:verify` | Сверить compiler-derived ABI со snapshots в `docs/abi/`. |
| `npm run abi:check` | Build + `abi:verify` одной командой. |
| `npm run abi:dapp` | Проверить opcode map и website integration против ABI. |
| `npm run abi:update` | Пересобрать и обновить ABI snapshots (осознанное изменение интерфейса). |
| `npm run deployment:check` | Проверить локальный deployment artifact, если он существует. |
| `npm run deployment:preflight` | Полный release preflight: build, security, ABI, hashes, deployment wrappers. |
| `npm run deployment:modules:dry-run` | Рассчитать адрес одного модуля без ключа, подписи и broadcast. |
| `npm run hashes:build` | Пересобрать и записать `docs/build-hashes.json`. |
| `npm run pins:check` | Сверить пины GitHub Actions с `scripts/action_pins.lock.json`. |
| `npx tsc --noEmit` | Проверить типы TypeScript scripts/tests. |

### Off-chain и обслуживание

| Команда | Назначение |
| --- | --- |
| `npm run website` | Запустить статический web UI локально (`npx serve website`). |
| `npm run tonconnect:smoke` | Live smoke TON Connect manifest/Pages. |
| `npm run oracle:keygen` / `oracle:sign` / `oracle:smoke` | Ed25519 ключ, подпись решения, smoke-проверка. |
| `npm run testnet:smoke` | Read-only getters опубликованного `QuasarMasterCore`. |
| `npm run testnet:dry-run:all` | Offline StateInit dry-run для core и модулей. |
| `npm run rehearsal:dry-run` | Stage A: полный no-key rehearsal без broadcast. |
| `npm run migration:snapshot` | Snapshot и reconciliation для state-перехода. |
| `npm run ton:docs:sync` / `ton:docs:check` | Синхронизация и проверка локальных копий TON Docs. |

### Рекомендуемый полный локальный gate

```sh
npm run lint
npm test
npm run test:tolk:fuzz
npm run test:tolk:coverage
npm run test:tolk:mutation
npx tsc --noEmit
npm run abi:verify
npm run abi:dapp
npm run pins:check
python3 scripts/sync_acton.py --check
```

`python3 scripts/sync_acton.py --check` работает read-only и проверяет целостность уже собранного поколения — запускайте его после `npm run build`. Coverage и mutation testing измеряют качество тестов; они не заменяют threat model, code review и formal review.

## CI и security pipeline

Каждый PR в `main` проходит независимые слои:

| Workflow / job | Что проверяет |
| --- | --- |
| `QUASAR CI / validate` | Formatting, build, artifacts, contracts, ABI, dApp map, TypeScript, dependency audit (reusable `_checks.yml`). |
| `QUASAR CI / review` | Tolk-only invariants: наличие `tolk/Acton.toml`, `tolk/contracts`, отсутствие legacy contract/parity surface. |
| `QUASAR Tests / Tests (contracts)` | Acton build, `security:check`, Node.js и Python suites. |
| `QUASAR Tests / Tests (dapp)` | dApp unit tests и production build. |
| `QUASAR Tests / Tests (python)` | Python test matrix. |
| `QUASAR dApp CI` | Отдельная dApp-проверка и secret-scan. |
| `CodeQL` | Static analysis для JavaScript/TypeScript и Python. |
| `QUASAR security depth` | Seeded fuzzing, coverage floor 50%, critical mutation testing Master, downloadable reports. |
| `Release` | По тегу `v*`: повторный прогон `npm test`, ABI/pins, публикация build hashes и артефактов. |
| `QUASAR Website Pages Deploy` | Только `workflow_dispatch`: публикация статики `website/` на GitHub Pages + smoke metadata/manifest. |

Workflow-файлы:

- [`ci.yml`](.github/workflows/ci.yml) — required `review` и `validate`;
- [`_checks.yml`](.github/workflows/_checks.yml) — shared validation job;
- [`tests.yml`](.github/workflows/tests.yml) — матрица `contracts` / `dapp` / `python`;
- [`dapp-ci.yml`](.github/workflows/dapp-ci.yml) — отдельная dApp-проверка;
- [`security-depth.yml`](.github/workflows/security-depth.yml) — углублённые security gates;
- [`pages-deploy.yml`](.github/workflows/pages-deploy.yml) — ручная публикация статики;
- [`deploy-testnet.yml`](.github/workflows/deploy-testnet.yml) — ручной core testnet deploy/preflight с guarded broadcast;
- [`deploy-modules-testnet.yml`](.github/workflows/deploy-modules-testnet.yml) — отдельный guarded broadcast только для `QuasarWallet`, `QuasarDeFi` и `QuasarAdminTimelock`; `QuasarMasterCore` не переотправляется;
- [`release.yml`](.github/workflows/release.yml) — проверка и публикация релиза;
- [`ton-docs-sync.yml`](.github/workflows/ton-docs-sync.yml) — синхронизация TON Docs.

Обычный CI не деплоит контракты, не подписывает транзакции и не выполняет on-chain операции. Guarded deployment workflows запускаются отдельно и только вручную. Pages workflow публикует только статические файлы.

## ABI и совместимость

ABI snapshots в [`docs/abi/`](docs/abi/) фиксируют внешний интерфейс: incoming messages, 32-битные opcodes, порядок и типы полей, аргументы и результаты getters, method IDs (schema 3). Build pipeline генерирует wrappers и artifacts только после успешной компиляции.

Успешный ABI check или совпадение build hashes **не доказывают**:

- storage compatibility;
- совпадение адресов и `StateInit`;
- поведенческую эквивалентность всех ветвей;
- корректность migration активов;
- mainnet readiness.

Любое изменение авторизации, token accounting, wire format, bounce path, storage или upgrade logic должно сопровождаться целевыми тестами и отдельным review риска.

## Deployment safety

Единственный опубликованный адрес — testnet-деплой `QuasarMasterCore`:

```text
Network: TON testnet
QuasarMasterCore:
kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei
Deployed (first on-chain tx): 2026-12-06T09:15:24Z
Deploy transaction: lt 114420482000003 / zcobwoKetLeDPadSJmsKxvv89+XKZ0Adoq5tDJUN+Yo=
State: active, balance 1.394 TON
totalSupply: 2000000000 (= 2 QSR, decimals 9), mintable = true
```

Mainnet-адресов нет. `website/deployment.json` содержит только этот testnet-core, поэтому web UI работает с testnet и **не** должен считаться подключённым к production contracts. On-chain проверка (выполнена для этого адреса через `testnet.toncenter.com`, `runGetMethod`):

| Getter | Результат |
| --- | --- |
| `get_jetton_data` | `mintable = true`, admin/wallet-owner `kQAycaOuouxkoQgi90xkU21ny7MJdBEt76C1CdxRpCtEy8sS` (`0:3271a3…44cb`), TEP-64 content URL, wallet code cell; `totalSupply = 2000000000` (= 2 QSR при `decimals = 9`) — это live state, `npm run testnet:smoke` проверяет его попадание в `0..get_max_supply` |
| `get_wallet_address(owner)` | детерминированный адрес `QuasarWallet` из `StateInit` |
| `get_max_supply` | `1000000000000000000` (= `QUASAR_MAX_SUPPLY`) |

Broadcast в TON testnet остаётся ручным: только `workflow_dispatch` в [`deploy-testnet.yml`](.github/workflows/deploy-testnet.yml) с `broadcast=true`, и только при одновременном выполнении условий:

1. обязательный GitHub Environment `testnet` с branch policy (`main`, `ai/testnet-broadcast`);
2. явный `owner_address` во входных параметрах;
3. ветка запуска входит в `BROADCAST_BRANCH_ALLOWLIST` внутри workflow;
4. deployer-баланс не меньше `min_deployer_balance_ton` (проверка `scripts/check_deployer_balance.py`, fail-closed);
5. `WALLET_MNEMONIC` берётся только из Environment secret и никогда не попадает в `wallets.toml`, логи или `.env`.

Перед любым testnet/mainnet deployment необходимы:

1. чистая воспроизводимая сборка конкретного release commit;
2. ABI, wrappers и code-hash review;
3. testnet rehearsal успешных, отказных и bounce-сценариев;
4. отдельный migration/state-transition plan ([`docs/CORE_VS_LEGACY_MIGRATION.md`](docs/CORE_VS_LEGACY_MIGRATION.md));
5. проверка admin, guardian, treasury и oracle keys;
6. подписанное решение о выпуске.

```sh
npm run deployment:preflight
```

Команда не подписывает и не отправляет транзакции. Не храните в репозитории seed-фразы, private keys, `.env`, реальные deployment state или пользовательские секреты — соответствующие пути перечислены в `.gitignore`.

## Операционный deployment reference

Репозиторий содержит воспроизводимый Docker-образ для сборки Tolk-контрактов
и прогона deployment-preflight. Образ **не подписывает транзакции** и не
содержит кошельковых ключей. Для полного порядка действий используйте
[`docs/testnet-deployment.md`](docs/testnet-deployment.md) и
[`docs/TESTNET_DEPLOY_CHECKLIST.md`](docs/TESTNET_DEPLOY_CHECKLIST.md).

Текущее состояние: `QuasarMasterCore` развёрнут в **TON testnet** по адресу
`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`. Core broadcast
запускается только вручную: Actions → `QUASAR Testnet Deployment Check` →
`broadcast=true`, ветка `ai/testnet-broadcast` или `main`, обязательный
`owner_address`. Workflow откажется работать без environment `testnet`,
без explicit owner, при балансе deployer ниже порога и при запуске с
`broadcast=true` из произвольной ветки.

Для трёх ещё не подтверждённых on-chain модулей используется отдельный
Actions workflow `QUASAR Testnet Module Deployment`:
[`deploy-modules-testnet.yml`](.github/workflows/deploy-modules-testnet.yml).
Он сначала рассчитывает адреса в dry-run, а при явном `broadcast=true` по
environment `testnet` последовательно разворачивает только `QuasarWallet`,
`QuasarDeFi` и `QuasarAdminTimelock`, затем проверяет их через
`scripts/report_module_deployment.py`. До успешной транзакции и этой проверки
адреса не добавляются в `website/deployment.json`.

### Локальная сборка

```bash
npm ci
./scripts/setup-toolchain.sh          # ставит Acton 1.2.1
npm run build                         # сборка Tolk-контрактов
npm run deployment:check              # проверка артефакта деплоя
```

### Docker

```bash
docker build -t quasar:local .
docker run --rm quasar:local          # запускает deployment:preflight
```

### CI (GitHub Actions)

Воркфлоу `.github/workflows/deploy-setup.yml`:
1. `preflight` — `npm ci`, установка Acton, `npm run build`,
   `npm run deployment:preflight`.
2. `docker` — сборка и публикация образа в GHCR
   (`ghcr.io/alexkkkkk/quasar:deploy-setup`) при push в ветку `deploy-setup`.

Обязательные секреты: не требуются — воркфлоу использует встроенный
`GITHUB_TOKEN`. Для этапов с внешними API (AI-оракул, Groq) установите
`XAI_API_KEY` / `GROQ_API_KEY` в настройках репозитория.

### Публикация сайта

Статический TON Connect UI (`website/`) публикуется на GitHub Pages вручную
воркфлоу `pages-deploy.yml` (Run workflow → QUASAR Website Pages Deploy).
## Документация

**Основное**

- [`WHITEPAPER.md`](WHITEPAPER.md) — техническое описание реализации;
- [`CHANGELOG.md`](CHANGELOG.md) — история изменений;
- [`tolk/README.md`](tolk/README.md) — детали Acton/Tolk build pipeline;
- [`docs/abi/README.md`](docs/abi/README.md) — формат ABI snapshots.

**Release и эксплуатация**

- [`docs/MAINNET_READINESS_CHECKLIST.md`](docs/MAINNET_READINESS_CHECKLIST.md) — release/mainnet checklist;
- [`docs/TESTNET_DEPLOY_CHECKLIST.md`](docs/TESTNET_DEPLOY_CHECKLIST.md) — testnet rehearsal;
- [`docs/TESTNET_REHEARSAL_RUNBOOK.md`](docs/TESTNET_REHEARSAL_RUNBOOK.md) — Stage A/B и сценарии B1–B10;
- [`docs/RELEASE_GATES_STATUS.md`](docs/RELEASE_GATES_STATUS.md) — статус repository и human gates;
- [`docs/CORE_VS_LEGACY_MIGRATION.md`](docs/CORE_VS_LEGACY_MIGRATION.md) — core vs legacy Master: что уже развёрнуто и как мигрировать остальное;
- [`docs/TESTNET_SMOKE_RUNBOOK.md`](docs/TESTNET_SMOKE_RUNBOOK.md) — smoke runbook;
- [`docs/STATE_MIGRATION_PLAN.md`](docs/STATE_MIGRATION_PLAN.md) — snapshot, claim, reconciliation, rollback, go/no-go;
- [`docs/MIGRATION_SNAPSHOT_TOOL.md`](docs/MIGRATION_SNAPSHOT_TOOL.md) — fail-closed snapshot/Merkle tooling;
- [`docs/MULTISIG_HANDOFF_RUNBOOK.md`](docs/MULTISIG_HANDOFF_RUNBOOK.md) — multisig handoff;
- [`docs/STATIC_DAPP_RELEASE.md`](docs/STATIC_DAPP_RELEASE.md) — публикация статического dApp.

**Стандарты и соответствие**

- [`docs/TON_CONFORMANCE_MATRIX.md`](docs/TON_CONFORMANCE_MATRIX.md) — TON standards и conformance checks;
- [`docs/TON_DOCS_SYNC.md`](docs/TON_DOCS_SYNC.md) — механизм синхронизации TON Docs;
- [`docs/OFFCHAIN_INTEGRATIONS.md`](docs/OFFCHAIN_INTEGRATIONS.md) — off-chain адаптеры (Toncenter, TEP-64);
- [`docs/SECURITY_TECHNICAL_SPECIFICATION.md`](docs/SECURITY_TECHNICAL_SPECIFICATION.md) — техническая security-спецификация.

**Для AI-агентов и автоматизации**

- [`AGENTS.md`](AGENTS.md) — правила работы автоматизированных агентов (приоритет над issue);
- [`GROQ.md`](GROQ.md) — ограничения для coding agents;
- [`docs/ai/`](docs/ai/) — issue-агенты, правили, общая база знаний `docs/ai/knowledge/`;
- [`docs/AUTOFIX.md`](docs/AUTOFIX.md) — пайплайн автоисправлений.

**Архив**

- [`docs/AUDIT_STATUS.md`](docs/AUDIT_STATUS.md) — исторические аудиты периода Tact-реализации (не аудит версии 3.0.0);
- [`docs/proposals/`](docs/proposals/) — drafts и reference-материалы: [`README_SECURITY_REFERENCE_DRAFT.md`](docs/proposals/README_SECURITY_REFERENCE_DRAFT.md), [`QUASAR_MASTER_TOLK_1_4_SINGLE_FILE_DRAFT.tolk`](docs/proposals/QUASAR_MASTER_TOLK_1_4_SINGLE_FILE_DRAFT.tolk), [`QUASAR_MASTER_TOLK_1_4_ACTON_TEST_SYNTHESIS.md`](docs/proposals/QUASAR_MASTER_TOLK_1_4_ACTON_TEST_SYNTHESIS.md).

Материалы из `docs/proposals/` полезны для review идей и threat-model discussion, но не являются активным source generation. Упоминания Tolk 1.4, неподтверждённого `mutate` syntax или альтернативных Acton manifest settings не считаются поддержанными текущим toolchain без отдельной компиляции и migration review.

## Вклад в проект

Перед PR:

1. изменяйте канонические Tolk-исходники, а не generated artifacts;
2. добавляйте regression test для нового поведения и отказных путей;
3. запускайте полный локальный gate из этого README;
4. проверяйте ABI snapshots (`npm run abi:verify`) и dApp opcode map (`npm run abi:dapp`);
5. описывайте storage, authorization, bounce и deployment implications;
6. не добавляйте deployment, signing или broadcast automation без отдельного решения.

Подробнее: [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md). Настройка editor/LSP, локальное состояние Acton и machine-local файлы — в [`docs/ACTON_DEV_WORKSPACE.md`](docs/ACTON_DEV_WORKSPACE.md).

## Безопасность и лицензия

Проект распространяется по [MIT License](LICENSE) (© 2026 QUASAR).

Политика раскрытия уязвимостей — [`SECURITY.md`](SECURITY.md): приватный отчёт на `security@quasar-ton.dev` или приватный security-канал GitHub. Не публикуйте рабочий exploit, seed-фразы, private keys или иные секреты в открытых issues и pull requests.

## Поддержка проекта

Разработка, тестирование, документация и поддержка финансируются за счёт добровольных пожертвований в **TON**:

```text
UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv
```

- [Открыть в TON-кошельке](ton://transfer/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv?text=Project%20support)
- [Проверить адрес в TON Viewer](https://tonviewer.com/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv)

[![Поддержать проект](https://raw.githubusercontent.com/Alexkkkkk/mount-file/main/docs/assets/project-donation-ad.png)](https://github.com/Alexkkkkk/mount-file/blob/main/docs/donation-campaign.md)

Пожертвования добровольны и не дают прав на токены, доход или управление проектом. Перед отправкой проверьте адрес и сеть. Никогда не сообщайте seed-фразу, private key или код подтверждения.
