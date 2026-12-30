# Gate 13 и Gate 17 — шаблон решения и блокирующие зависимости

Один файл на релиз-кандидат. Заполняется governance, не CI и не агентом.
Ни одна строка здесь не может быть закрыта программно: `docs/RELEASE_GATES_STATUS.md`
помечает 13 и 17 как `OPEN — HUMAN`.

## 1. Граф зависимостей

```
Gate 3  (второй оператор: manifestSha256)
   |
Gate 4  (независимый reviewer, подписанный чек-лист)
   |
Gate 6  (мультисиги развёрнуты, пороги и delay подтверждены)
   |
Gate 8  (B5–B10 on-chain rehearsal + reconciliation)
   |
Gate 11 (мониторинг развёрнут, alarm drill проведён)
   |
   +--> Gate 13 (evidence pack заполнен и подписан 5 ролями)
            |
            +--> Gate 17 (решение о mainnet readiness)
```

Правило: Gate 13 не открывается, пока 3, 4, 6, 8 и 11 не подписаны.
Gate 16 permanently waived by owner и не является зависимостью Gate 13 или Gate 17.
Gate 17 не рассматривается, пока не закрыт Gate 13. Gate 18 (GitHub Pages)
идёт отдельно и блокером выпуска не является.

## 2. Блокирующие зависимости Gate 13

| Зависимость | Что должно быть подписано | Владелец | Статус |
|---|---|---|---|
| Gate 3 | Второй оператор воспроизвёл `npm run manifest:build`, совпал `manifestSha256` | project owner + reviewer | `open` |
| Gate 4 | `docs/INTERNAL_REVIEW_CHECKLIST.md` A/B/C/D, findings закрыты | независимый reviewer | `open` |
| Gate 6 | Адреса и пороги мультисигов, `get_min_delay() >= 259200`, pause drill | governance | `open` |
| Gate 8 | B5–B10: tx hashes, getter-записи, bounce-трассы, reconciliation с нулевой дельтой | deployer + governance | `open` |
| Gate 11 | Мониторинг развёрнут, алерты доставлены, stale-data drill | operations | `open` |
| Gate 16 | Независимый внешний аудит | governance | `WAIVED — OWNER POLICY` |

## 3. Пять подтверждений для `migration:release-check`

Файл `docs/migration/release-evidence.json` (пока отсутствует) должен содержать
`approvals` со всеми пятью ключами, иначе проверка падает fail-closed:

| Ключ | Кто подтверждает | Что означает |
|---|---|---|
| `governance` | governance | решение о выпуске принято |
| `independentSnapshot` | второй оператор | снапшот воспроизведён независимо |
| `securityReview` | внутренний квалифицированный reviewer (не автор) | внутреннее security review завершено; это не внешний аудит |
| `testnetRehearsal` | deployer | B5–B10 записаны и сверены |
| `multisigGo` | владельцы ключей | пороги и роли подтверждены |

## 4. Форма решения Gate 17

| Поле | Значение |
|---|---|
| Release candidate | `<tag / RC-id>` |
| Exact commit | `<40-hex>` |
| Manifest SHA-256 | `<hex>` |
| Gate 13 закрыт (дата, подписи) | `<date, names>` |
| Решение | `<GO / NO-GO / GO WITH CONDITIONS>` |
| Условия (если есть) | `<...>` |
| Отдельные разрешения: deployment | `<approved by, date>` |
| Отдельные разрешения: подпись / broadcast | `<approved by, date>` |
| Отдельные разрешения: миграция | `<approved by, date>` |
| Отдельные разрешения: изменение `website/deployment.json` | `<approved by, date>` |
| Отдельные разрешения: публикация | `<approved by, date>` |

Подписи: governance — `<names>`, дата `<YYYY-MM-DD>`.

## 5. Границы

- Deployment, подпись, broadcast, миграция, правка `website/deployment.json` и
  публикация — каждое отдельное разрешение. Решение Gate 17 их не выдаёт.
- Заполненный шаблон без подписей остаётся черновиком и гейт не закрывает.
- Никакие значения из сети здесь не подставляются автоматически.
