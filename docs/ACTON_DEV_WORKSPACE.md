# QUASAR — локальное рабочее пространство Acton

Документ описывает локальную разработку вокруг закреплённого Acton `1.3.0`:
редактор и language server, агентские skills, состояние на диске, а также две
команды Acton, которые по умолчанию **не** входят в автоматический pipeline —
`acton doctor` и `acton verify`.

Границы: этот документ не разрешает и не описывает deploy, broadcast, подпись
транзакций, публикацию адресов и любые on-chain действия. Такие действия
остаются вне автоматического workflow и требуют отдельного решения владельца
проекта (см. `AGENTS.md`, раздел 2).

## 1. Версия инструментов

Источник истины — `tolk/Acton.toml`:

```toml
[toolchain]
acton = "1.3.0"
```

`npm ci` не устанавливает Acton. `npm run acton:init` — stdlib-only: команда
обновляет только стандартную библиотеку и **не** переписывает pin в
`tolk/Acton.toml` и не подменяет CLI. Установка и проверка версии:

```sh
acton up 1.3.0
acton --version     # acton 1.3.0
```

Для локального bootstrap используется `scripts/setup-toolchain.sh`. До установки Acton скрипт проверяет Node.js (22 или 24), точную версию npm из `packageManager` в `package.json` и Python 3.11+. При несовпадении npm bootstrap устанавливает закреплённую версию и повторно проверяет её. Затем он читает pin из `tolk/Acton.toml` и завершается ошибкой при расхождении версии Acton. Установщик загружается только из release-tag `v<version>`; если официальный installer asset для закреплённого релиза недоступен, bootstrap завершается ошибкой и не переключается на движущийся канал `latest`. CI использует собственные pinned setup steps в workflow.

## 2. Редактор и language server

Поддержка Acton в VS Code и совместимых редакторах (Cursor, Windsurf, VSCodium)
идёт через расширение TON `ton-core.vscode-ton`, доступное с Acton 1.2. Оно
поднимает `acton ls` для Tolk, Fift, TASM, TL-B и `Acton.toml`, добавляет
code lenses для сборки контракта и запуска тестов, нативный test runner,
debugger с точками останова в Tolk-тестах, coverage в gutter и lint-диагностику
из Problems panel.

Практические требования:

- расширение требует VS Code 1.91 или совместимый редактор;
- для `Acton.toml` дополнительно ставится `tamasfe.even-better-toml`, иначе
  файл не подсвечивается как TOML;
- Studio (`acton studio`) запускается рядом с редактором как отдельный процесс
  и слушает только loopback `127.0.0.1:3015`.

Language server работает локально поверх `acton ls`. Никакие секреты, mnemonics
или ключи в него не передаются, а wallet-view расширения **не** используется в
этом репозитории: он оперирует реальными кошельками и faucet-запросами.

Правила для агентов и людей в этом репозитории:

- из редактора запускаются только offline-операции: build, `acton test`,
  `acton fmt --check`, `acton check`, генерация wrappers;
- команды с `--net`, `--fork-net` и `--tonconnect` не запускаются ни из
  редактора, ни из агентской сессии — они требуют кошелька и внешней сети;
- `.github/workflows/**` не изменяются без отдельного owner-scoped решения.

## 3. Агентские skills

Acton-документация публикует набор skills (`acton`, `tolk`, `func2tolk`,
`ton-blockchain`) по спецификации Agent Skills. Для проекта они ставятся
**project-scoped**, без флага `-g`:

```sh
npx skills add https://github.com/ton-blockchain/skills
```

Политика репозитория:

- skills — это подсказки агенту, они не заменяют локальную валидацию; после
  правки всё равно выполняются `acton fmt --check`, `acton build`,
  `acton test`, `acton check`;
- `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`, `docs/ai/**` и
  `.github/workflows/**` не переписываются агентом (см. `AGENTS.md`, раздел 3);
- skill не может расширять права агента: чтение секретов, изменение branch
  protection, merge, deploy и on-chain вызовы остаются запрещёнными.

## 4. Состояние на диске

Корневой `.gitignore` исключает локальное состояние Acton, чтобы оно не попало
в коммит, при этом сами Tolk-исходники остаются версионируемыми.

| Путь | Что это | В git |
| --- | --- | --- |
| `.studio/` | история workspace и управляемые окружения Acton Studio | игнорируется |
| `tolk/.acton-localnet/` | состояние локальной сети (Localnet) | игнорируется |
| `tolk/wallets.toml` | локальные кошельки проекта, могут содержать mnemonic | игнорируется |
| `tolk/global.wallets.toml` | симлинк на `~/.config/acton/wallets/global.wallets.toml` | игнорируется |
| `tolk/libraries.toml`, `tolk/global.libraries.toml` | overlay-библиотеки | игнорируется |
| `tolk/contracts/**`, `tolk/tests/**`, `tolk/Acton.toml` | исходники и манифест | отслеживаются |

`wallets.toml` может содержать mnemonic напрямую или ссылку на секрет, поэтому
даже при наличии `.gitignore` предпочтительны `mnemonic-keyring`,
`mnemonic-env` или `mnemonic-file`; один и тот же кошелёк не переиспользуется
для разных окружений.

## 5. `acton doctor` — только opt-in

`acton doctor` печатает локальный отчёт (версии, резолв путей, состояние
stdlib, overlay кошельков и библиотек, пути логов) и **дополнительно** проверяет
доступность внешних сервисов: TON Center v2/v3 для mainnet и testnet, TonHub v4,
DTON GraphQL и конфигурационный endpoint verifier.

Из этого следуют правила:

- команда не входит в `npm test`, в CI и в обязательные проверки PR;
- запуск выполняется вручную, когда нужен именно сетевой probe;
- перед вставкой вывода в issue или PR отчёт редактируется: из него удаляются
  абсолютные пути, значения `HOME`/`SHELL`, пути кошельков и любые локальные
  идентификаторы;
- для контролируемых окружений список целей можно заменить через
  `ACTON_DOCTOR_API_TARGETS_JSON`.

## 6. `acton verify` — отдельный release gate

`acton verify` публикует исходники: компилирует контракт, запрашивает
verification ticket, отправляет платёж в testnet и загружает source bundle в TON
verifier. Это единственная команда Acton, которая в рамках проекта выводит
информацию наружу и тратит testnet GRAM.

Поэтому она описывается только как отдельный, заранее одобренный release gate:

- не выполняется агентом, в CI, в pre-commit и в локальном smoke;
- требует настроенного кошелька и достаточного testnet balance;
- `--dry-run` готовит запрос, но не отправляет платёж и не загружает исходники,
  поэтому не подтверждает приём пакета backend'ом;
- проверка `--address` сверяет байткод, поэтому запускается из той же ревизии и
  той же версии компилятора, что и деплой;
- неуспешная независимая проверка не заменяется verifier-ссылкой и не
  объявляется аудитом.

## 7. Запрещено

- Читать, печатать и коммитить `WALLET_MNEMONIC`, `ORACLE_SIGNING_KEY`,
  `TONCENTER_API_KEY`, `XAI_API_KEY`, приватные ключи и сид-фразы.
- Запускать из агентской сессии `--net`, `--fork-net`, `--tonconnect`, deploy,
  mint, burn, переводы и публикацию адресов.
- Коммитить `.studio/`, `tolk/.acton-localnet/`, `wallets.toml`,
  `global.wallets.toml` и локальные overlay-библиотеки.
- Заявлять, что контракты проверены независимым аудитом или готовы к mainnet.

## 8. Источники

- [VS Code / IDE support](https://ton-blockchain.github.io/acton/docs/ide-support/vscode)
- [Agent skills](https://ton-blockchain.github.io/acton/docs/agent-skills/overview)
- [Wallets](https://ton-blockchain.github.io/acton/docs/wallets)
- [Studio](https://ton-blockchain.github.io/acton/docs/studio)
- [`acton doctor`](https://ton-blockchain.github.io/acton/docs/commands/doctor)
- [Source verification](https://ton-blockchain.github.io/acton/docs/verify)
- [`Acton.toml`](https://ton-blockchain.github.io/acton/docs/acton-toml)
