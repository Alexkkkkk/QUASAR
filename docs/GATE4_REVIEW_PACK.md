# Gate 4 — пакет для независимого reviewer (подготовка)

Назначение: довести `docs/INTERNAL_REVIEW_CHECKLIST.md` до состояния, в котором
reviewer только читает, проверяет и подписывает. Этот файл **не закрывает Gate 4**:
строки чек-листа подписывает человек, не являющийся автором, а CI и агенты не
могут закрыть гейт (`docs/RELEASE_GATES_STATUS.md`, строка 4).

## 1. Что reviewer получает

| Вход | Путь | Состояние |
|---|---|---|
| Чек-лист для подписи | `docs/INTERNAL_REVIEW_CHECKLIST.md` | 42 строки, A1–A10, B1–B6, C1–C3, D1–D3 |
| Политика подписантов | `docs/SIGNER_MULTISIG_POLICY.md` | принята в репозитории |
| Матрица ролей и расхождений | `docs/GATE6_ROLE_MATRIX.md` | генерируется `python3 scripts/check_signer_policy_roles.py --write` |
| Хэши артефактов | `docs/build-hashes.json` | воспроизводимы на чистом checkout |
| Audit-ready индекс | `docs/GATE16_AUDIT_PACK.md` | генерируется `python3 scripts/build_audit_pack.py --write` |
| Сценарии репетиции | `docs/REHEARSAL_SCENARIO_MATRIX.md`, `docs/gate8/scenario-crosswalk.json` | B5–B10 остаются `PENDING` |

## 2. Поля подписи (заполняет reviewer)

| Поле | Значение |
|---|---|
| Reviewer (имя, не автор) | `<name>` |
| Проверенный commit (полный SHA) | `<40-hex>` |
| Дата | `<YYYY-MM-DD>` |
| Режим | source-level review без исполнения сети / с прогоном тестов |
| Итог | `<ACCEPT / ACCEPT WITH FINDINGS / REJECT>` |

## 3. Findings register (пустая форма)

Каждая находка — одна строка. Severity: `critical` / `high` / `medium` / `low`.
`critical` и `high` блокируют Gate 4 до исправления и повторного ревью (D2).

| ID | Файл:строка | Severity | Описание | Решение | Статус |
|---|---|---|---|---|---|
| F-<n> | `<path:line>` | `<severity>` | `<описание>` | `<fix / accept-risk с обоснованием>` | `open` |

## 4. Порядок действий reviewer

1. Зафиксировать commit: `git rev-parse HEAD` и записать полный SHA в п.2.
2. Прочитать `docs/GATE6_ROLE_MATRIX.md` — это машинная сверка ролей, не замена ревью источника.
3. Пройти A1–A10 по каждому из четырёх контрактов (`tolk/contracts/QuasarMasterCore.tolk`,
   `QuasarMaster.tolk`, `QuasarWallet.tolk`, `QuasarDeFi.tolk`, `QuasarAdminTimelock.tolk`).
4. Пройти B1–B6 по сгенерированным артефактам, B2 — пересобрать на чистом checkout.
5. Пройти C1–C3 или зафиксировать `N/A — fresh deployment`.
6. Внести findings в §3, подписать D1–D3 инициалами и датой.
7. Приложить подписанный файл к evidence pack §2 и §6.

## 5. Границы

- Чек-лист нельзя подписать «за автора» и нельзя заполнить скриптом.
- Наличие зелёного CI не является подписью и не закрывает строки.
- Этот пакет не меняет `docs/RELEASE_GATES_STATUS.md`; статус Gate 4 остаётся
  `OPEN — HUMAN` до подписанного экземпляра.

## 6. Что branch protection реально требует (проверено через API)

Снято с ruleset `QUASAR main protection` (target `branch`, enforcement `active`):

| Параметр | Значение | Следствие |
|---|---|---|
| `required_approving_review_count` | `0` | merge PR #470 технически не требует approve — `mergeable_state` станет `clean` после зелёных checks |
| `required_status_checks` | 6 контекстов, `strict_required_status_checks_policy=true` | `blocked` снимется зелёными checks, а не «сам по себе» |
| `required_review_thread_resolution` | `false` | открытый комментарий ревью не блокирует merge |
| `non_fast_forward`, `deletion`, `creation` | запрещены | прямой push в `main` и force-push невозможны |

Фактический вывод: **заявление «blocked снимется само, когда дождутся checks» верно
только в части checks** — approve не требуется вообще, поэтому второй человек
для merge не нужен. Это следует читать как разрыв: Gate 4 требует независимого
reviewer'а, а технически merge проходит без ревью. Техническая защита здесь —
только зелёные checks и `enforce_admins`, поэтому Gate 4 остаётся человеческим
обязательством, а не техническим ограничением; при желании закрыть разрыв нужно
поднять `required_approving_review_count` до 1 отдельным изменением настроек.
