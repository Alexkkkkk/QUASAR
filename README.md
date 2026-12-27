# QUASAR

**Русский** · [English](README.en.md)

**Предзапусковой прототип Jetton и DeFi для TON.** Основные контракты написаны на Tolk и собираются закреплённым Acton `1.2.1`. Версия проекта — `3.0.0`.

[![QUASAR CI](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml)
[![QUASAR Tests](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml)
[![QUASAR security depth](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml)
[![TON](https://img.shields.io/badge/blockchain-TON-0098EA)](https://ton.org/)
[![Tolk](https://img.shields.io/badge/contracts-Tolk-2F80ED)](https://docs.ton.org/tolk/overview)
[![Acton](https://img.shields.io/badge/toolchain-Acton%201.2.1-blue)](https://ton-blockchain.github.io/acton/docs/installation)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

> [!WARNING]
> QUASAR не запущен в production и не имеет mainnet-адресов. Не отправляйте реальные средства и не воспринимайте расчётную доходность как обещание прибыли. В TON testnet активны `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi` и `QuasarAdminTimelock`; остальные модули не подтверждены on-chain. Текущий Tolk-релиз не проходил независимый аудит.

> [!IMPORTANT]
> Tolk/Acton и прежняя Tact-реализация несовместимы автоматически: у поколений различаются код, схема storage, `StateInit`, адреса и ABI. Любой переход требует отдельного плана миграции.


> [!TIP]
> **Проверить Telegram Mini App онлайн:** [quasar-mini-app.pages.dev](https://quasar-mini-app.pages.dev) — публичный view-only клиент для TON testnet: живые метрики протокола, TON Connect по желанию, без приватных ключей и подписи транзакций.
## Содержание

- [О проекте](#о-проекте)
- [Статус](#статус)
- [Архитектура](#архитектура)
- [Структура репозитория](#структура-репозитория)
- [Быстрый старт](#быстрый-старт)
- [Команды](#команды)
- [Проверки и CI](#проверки-и-ci)
- [Деплой и безопасность](#деплой-и-безопасность)
- [Документация](#документация)
- [Вклад в проект](#вклад-в-проект)
- [Поддержка и лицензия](#поддержка-и-лицензия)

## О проекте

QUASAR — набор контрактов и инструментов для экспериментального Jetton QSR и DeFi-сценариев на TON. Репозиторий включает Tolk-контракты, статический TON Connect UI, off-chain инструменты, тесты и документацию.

Исходники описывают Jetton master и wallet, CPMM, staking, vesting, referrals и административный timelock. Наличие реализации или тестов не означает, что соответствующий модуль развёрнут или доступен в сети. AI Oracle — отдельный off-chain инструмент для подписанных Ed25519-решений, а не автономный агент.

## Статус

| Область | Состояние |
| --- | --- |
| Активный язык контрактов | Tolk, сборка через Acton `1.2.1` |
| Версия проекта | `3.0.0` |
| TON mainnet | Адресов нет; production-запуск не состоялся |
| TON testnet | Активны `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi` и `QuasarAdminTimelock`; адреса и транзакции — в [доказательствах rehearsal](docs/TESTNET_REHEARSAL_EVIDENCE.md) |
| Публичная конфигурация сайта | [`website/deployment.json`](website/deployment.json) содержит testnet-адреса `QuasarMasterCore`, `QuasarDeFi` и `QuasarAdminTimelock` с tx-хэшами; `QuasarWallet` не публикуется до фиксации tx активации |
| Прочие Tolk targets | On-chain-развёртывание не подтверждено |
| Генерация wrappers с `customPackUnpack` | Исправлена в `scripts/acton_custom_packunpack.mjs`; поддержаны ABI-схемы `declarations` и `types`, добавлены fail-closed регрессии |
| Общий opcode `SweepTon` | Исправлен: единая декларация `0x871208ba` в `tolk/contracts/QuasarCommon.tolk`, проверяется для Master и DeFi |
| GitHub Pages | Статический сайт публикуется вручную; публикация не развёртывает контракты |
| Независимый аудит Tolk-релиза | Не проводился; исторические отчёты относятся к прежнему поколению кода |

Сборка, тесты и `deployment:preflight` не подписывают транзакции и не отправляют сообщения в TON. Статус release gates и подтверждения по testnet ведутся в [`docs/RELEASE_GATES_STATUS.md`](docs/RELEASE_GATES_STATUS.md).

Технические исправления генератора wrappers и общего opcode зафиксированы в [`docs/RELEASE_GATES_STATUS.md`](docs/RELEASE_GATES_STATUS.md) и покрыты тестами `tests/acton_custom_packunpack.test.mjs` и `tests/shared_opcode_registry.test.mjs`. Эти проверки закрывают только repository-side дефекты и не заменяют on-chain rehearsal или независимый аудит.

## Архитектура

```mermaid
flowchart LR
    Site["Статический TON Connect UI"] -. "читает сеть и адрес из deployment.json" .-> Wallet["Пользовательский wallet"]
    Wallet <--> Core["QuasarMasterCore<br/>подтверждён в testnet"]
    Core --> JettonWallet["QuasarWallet<br/>active"]
    Core --> DeFi["QuasarDeFi<br/>active"]
    Core --> Timelock["QuasarAdminTimelock<br/>active"]
    subgraph Sources["Другие Tolk targets: deployment не подтверждён"]
        Master["QuasarMaster"]
        Modules["Staking / Vesting / Referral modules"]
    end
```

`QuasarMasterCore` — компактный TEP-74/TEP-89 core с выпуском, сжиганием, поиском wallet и getter `get_max_supply`. Остальные контракты перечислены как отдельные сборочные targets; их исходники и ABI не подтверждают deployment.

| Контракт | Исходник | Назначение и on-chain-статус |
| --- | --- | --- |
| `QuasarMasterCore` | [`QuasarMasterCore.tolk`](tolk/contracts/QuasarMasterCore.tolk) | Компактный Jetton core; активен в testnet. |
| `QuasarMaster` | [`QuasarMaster.tolk`](tolk/contracts/QuasarMaster.tolk) | Расширенный master с учётом комиссий, staking, vesting, referrals, governance и AI hooks; не подтверждён в testnet. |
| `QuasarWallet` | [`QuasarWallet.tolk`](tolk/contracts/QuasarWallet.tolk) | Jetton wallet и wallet-code; активен в testnet по ранее существовавшему аккаунту. Новая транзакция Wallet от 9 декабря не подтверждена. |
| `QuasarDeFi` | [`QuasarDeFi.tolk`](tolk/contracts/QuasarDeFi.tolk) | CPMM, swaps, liquidity, LP positions и farming; активен в testnet. Deploy tx: `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e`. |
| `QuasarAdminTimelock` | [`QuasarAdminTimelock.tolk`](tolk/contracts/QuasarAdminTimelock.tolk) | Отложенные и отменяемые admin calls; активен в testnet, `get_min_delay()` возвращает `259200` секунд. Deploy tx: `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f`. |
| `QuasarStakingModule` | [`QuasarStakingModule.tolk`](tolk/contracts/QuasarStakingModule.tolk) | Отдельный staking target; deployment не подтверждён. |
| `QuasarVestingModule` | [`QuasarVestingModule.tolk`](tolk/contracts/QuasarVestingModule.tolk) | Отдельный vesting target; deployment не подтверждён. |
| `QuasarReferralModule` | [`QuasarReferralModule.tolk`](tolk/contracts/QuasarReferralModule.tolk) | Отдельный referral target; deployment не подтверждён. |

Точные сообщения, opcodes, поля и getters задают Tolk-исходники и compiler-derived ABI snapshots в [`docs/abi/`](docs/abi/). ABI-совпадение само по себе не доказывает совместимость storage, адресов или поведения.

## Структура репозитория

| Путь | Назначение |
| --- | --- |
| [`tolk/`](tolk/) | Канонический Acton-проект: восемь контрактных targets, тесты и локальные скрипты. |
| [`scripts/`](scripts/) | Сборка, синхронизация артефактов, проверки ABI, deployment и off-chain инструменты. |
| [`tests/`](tests/) | Node.js и Python-тесты репозитория. |
| [`docs/`](docs/) | ABI, эксплуатационные runbook, спецификации и исторические материалы. |
| [`website/`](website/) | Статический TON Connect UI и отслеживаемый Git deployment config; опубликован только testnet core. |
| [`examples/`](examples/) | Самостоятельные учебные Acton-проекты; не входят в сборку QUASAR. |
| [`integrations/minter-tasks/`](integrations/minter-tasks/) | Отдельное web-приложение со своим `package.json`, lock-файлом и лицензией. |
| [`.github/workflows/`](.github/workflows/) | CI, тесты, security checks, Pages и вручную запускаемые deployment workflows. |

`docs/proposals/` содержит материалы для обсуждения, а не активные исходники. Примеры и `integrations/minter-tasks/` имеют собственные тестовые команды и не относятся к ABI или адресам QUASAR.

## Быстрый старт

### Требования

| Инструмент | Версия |
| --- | --- |
| Node.js | 22 или 24 |
| npm | `11.6.2` |
| Python | 3.11 или новее |
| Acton CLI | `1.2.1` |
| Git | Актуальная версия |

Пины Node.js/npm находятся в [`.nvmrc`](.nvmrc) и [`package.json`](package.json); версия Acton закреплена в [`tolk/Acton.toml`](tolk/Acton.toml).

### Установка и первая проверка

```sh
git clone https://github.com/Alexkkkkk/QUASAR.git
cd QUASAR
npm ci
python3 -m pip install -r requirements.txt
./scripts/setup-toolchain.sh
npm test
```

`setup-toolchain.sh` устанавливает закреплённый Acton и инициализирует его стандартную библиотеку. Команда `npm run acton:init` обновляет только стандартную библиотеку Acton. Версия CLI закреплена в `tolk/Acton.toml`; команда её не переписывает и не подменяет CLI. `npm test` включает сборку Tolk (вместе с Acton tests), source-level security checks, Node.js и Python suites. Для отдельного прямого запуска эмуляторных тестов используйте `npm run test:tolk`.

После `setup-toolchain.sh` добавьте CLI в `PATH` текущей оболочки: `source $HOME/.acton/bin/env`. Без этого шага `npm test` на чистом checkout завершается ошибкой `acton: command not found` — установщик не правит `PATH` и не перезапускает оболочку. CI добавляет этот путь отдельным шагом, поэтому локальный прогон нужно повторить вручную.

## Команды

### Сборка и тесты

| Команда | Назначение |
| --- | --- |
| `npm run build` | Собрать Tolk targets, проверить ABI и wrappers, выполнить Acton checks/tests и атомарно опубликовать локальные артефакты. |
| `npm run lint` | Проверить формат Tolk и выполнить Acton build, wrapper и check. |
| `npm run lint:all` | Python, TypeScript и website lint плюс TypeScript typecheck. |
| `npm test` | Сборка, source security checks, Node.js tests и Python unittest suite. |
| `npm run test:tolk` | Запустить Acton emulator tests напрямую. |
| `npm run test:tolk:fuzz` | Fuzz suite с закреплённым seed `20261024`. |
| `npm run test:tolk:coverage` | Coverage run с установленным минимумом 50%. |
| `npm run test:tolk:mutation` | Critical mutation run для `QuasarMaster`; минимальный процент пойманных мутаций установлен на `10%`; отчёт должен быть непустым и пройти этот ненулевой порог. |
| `npm run test:tolk:gas` / `npm run test:tolk:gas:check` | Записать / сверить gas snapshot. |

### ABI, безопасность и release checks

| Команда | Назначение |
| --- | --- |
| `npm run security:check` | Source-level проверки контрактов и dApp safety invariants. |
| `npm run abi:verify` | Сверить compiler-derived ABI со snapshots в `docs/abi/`. |
| `npm run abi:dapp` | Проверить opcode map и интеграцию website с ABI. |
| `npm run abi:update` | Пересобрать ABI snapshots после осознанного изменения интерфейса. |
| `npm run deployment:check` | Проверить локальный deployment artifact, если он создан. |
| `npm run deployment:preflight` | Собрать и проверить release-артефакты; не подписывает и не отправляет транзакции. |
| `npm run pins:check` | Сверить pins GitHub Actions с lock-файлом. |
| `npx tsc --noEmit` | Проверить типы TypeScript-кода и тестов. |
| `npm audit --audit-level=high` | Проверить npm-зависимости на high/critical advisories. |

Дополнительные команды, включая Oracle, migration, gas и TON Docs, перечислены в [`package.json`](package.json). Для `--check` у `scripts/sync_acton.py` требуется предварительно собранное поколение.

## Проверки и CI

Pull request проходит проверки сборки и Acton tests, source security, ABI, Node.js/Python suites и отдельные dApp checks. Подробности находятся в [`ci.yml`](.github/workflows/ci.yml), [`tests.yml`](.github/workflows/tests.yml) и [`dapp-ci.yml`](.github/workflows/dapp-ci.yml).

[`security-depth.yml`](.github/workflows/security-depth.yml) запускает seeded fuzzing, coverage с порогом 50% и critical mutation testing. Для mutation-команды установлен ненулевой порог пойманных мутаций `10%`. Эти проверки полезны для регрессий, но не заменяют независимый аудит или проверку специалистом.

Dockerfile собирает verification image и выполняет deployment preflight. [`deploy-setup.yml`](.github/workflows/deploy-setup.yml) может публиковать этот образ в GHCR при соответствующем push; образ не содержит ключей и не отправляет транзакции.

## Деплой и безопасность

В зафиксированном testnet snapshot активны `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi` и `QuasarAdminTimelock`. Адреса и подтверждённые транзакции (там, где они зафиксированы) приведены в [`доказательствах rehearsal`](docs/TESTNET_REHEARSAL_EVIDENCE.md). [`website/deployment.json`](website/deployment.json) по-прежнему содержит только конфигурацию core; этот документ не меняет её. Mainnet-адресов нет.

В snapshot от 2026-12-09 `QuasarWallet`, `QuasarDeFi` и `QuasarAdminTimelock` отмечены активными. Пакет evidence не подтверждает историческую дату первой активности Wallet; новая Wallet-транзакция от 9 декабря не подтверждена. Staking, vesting и referral targets не подтверждены в testnet. Обычные PR checks не выполняют on-chain операций.

Любой релиз требует отдельного review кода и ABI, rehearsal отказных и bounce-сценариев, решения по состоянию и полномочиям, а также подписанного release decision. Запускайте `npm run deployment:preflight` только как локальную проверку: он не подписывает и не отправляет транзакции. Инструкции и актуальные gates: [`testnet checklist`](docs/TESTNET_DEPLOY_CHECKLIST.md), [`release gates`](docs/RELEASE_GATES_STATUS.md), [`mainnet readiness`](docs/MAINNET_READINESS_CHECKLIST.md).

Никогда не добавляйте в Git seed-фразы, приватные ключи, `.env` или реальные deployment state. Уязвимости сообщайте приватно по правилам [`SECURITY.md`](SECURITY.md), а не через публичный issue.

## Документация

- [`WHITEPAPER.md`](WHITEPAPER.md) — техническое описание проекта.
- [`CHANGELOG.md`](CHANGELOG.md) — история изменений.
- [`tolk/README.md`](tolk/README.md) — детали Acton/Tolk build pipeline.
- [`docs/abi/README.md`](docs/abi/README.md) — формат ABI snapshots.
- [`docs/CORE_VS_LEGACY_MIGRATION.md`](docs/CORE_VS_LEGACY_MIGRATION.md) — различия core и расширенного master, миграционные границы.
- [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) — вклад в проект и локальные проверки.
- [`docs/TON_CONFORMANCE_MATRIX.md`](docs/TON_CONFORMANCE_MATRIX.md) — TON standards и conformance checks.
- [`docs/SECURITY_TECHNICAL_SPECIFICATION.md`](docs/SECURITY_TECHNICAL_SPECIFICATION.md) — техническая security-спецификация.
- [`docs/AUDIT_STATUS.md`](docs/AUDIT_STATUS.md) — исторические аудиты; не аудит текущего Tolk-релиза.

## Вклад в проект

Перед pull request прочитайте [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md). Для изменения контрактов добавляйте regression tests для нового поведения и отказных путей, сверяйте ABI и описывайте последствия для storage, авторизации, bounce handling и deployment. Не включайте секреты и не запускайте deployment от имени пользователя.

## Поддержка и лицензия

Проект распространяется по [MIT License](LICENSE). Добровольные пожертвования в TON:

```text
UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv
```

[Открыть в TON-кошельке](ton://transfer/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv?text=Project%20support) · [Проверить адрес в TON Viewer](https://tonviewer.com/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv)

Пожертвование добровольно и не даёт прав на токены, доход или управление проектом. Перед отправкой проверьте адрес и сеть. Никогда не сообщайте seed-фразу, private key или код подтверждения.
