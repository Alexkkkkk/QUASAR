# QUASAR — Release Note Template

> Шаблон финальной release-записи. Заполняется **только после** выполнения всех
> пунктов `docs/MAINNET_READINESS_CHECKLIST.md` и подписанного governance-решения.
> Заполнитель `<...>` обязателен к замене; пустые поля = релиз не публикуется.
> Этот файл — шаблон, а не релизная запись: deployment не выполнялся.

## 1. Идентификация релиза

| Поле | Значение |
| --- | --- |
| Версия пакета | `<3.x.x из package.json / tolk/Acton.toml>` |
| Точный release commit (SHA) | `<40-hex SHA в main>` |
| Acton toolchain | `<точная версия из tolk/Acton.toml [toolchain]>` |
| Дата сборки (UTC) | `<YYYY-MM-DDTHH:MM:SSZ>` |
| Кто собрал / кто сверил (2 лица) | `<имя/контакт>` / `<имя/контакт>` |

## 2. Хеши артефактов

Источник истины: `npm run hashes:build` → `docs/build-hashes.json` на release-коммите.

| Артефакт | SHA-256 |
| --- | --- |
| `QuasarMaster.code.boc` | `<hash>` |
| `QuasarWallet.code.boc` | `<hash>` |
| `QuasarDeFi.code.boc` | `<hash>` |
| `QuasarAdminTimelock.code.boc` | `<hash>` |
| ABI snapshots (`docs/abi/*.json`) | `<хеши или ссылка на commit-путь>` |

Хеши должны совпадать с `docs/build-hashes.json` и выводом `npm run abi:verify`
на том же коммите; любое расхождение блокирует релиз.

## 3. Адреса deployment

> Заполняется ТОЛЬКО после testnet rehearsal и подписанного governance-решения
> (`docs/MAINNET_READINESS_CHECKLIST.md`, пункт «Governance explicitly approves»).
> До этого момента официальных адресов не существует (README, таблица «Статус и границы»).

| Контракт | Mainnet address | Testnet (rehearsal) address |
| --- | --- | --- |
| QuasarMaster | `<EQ.../0:...>` | `<EQ.../0:...>` |
| QuasarDeFi | `<...>` | `<...>` |
| QuasarAdminTimelock | `<...>` | `<...>` |
| `website/deployment.json` | `<создан в этом же коммите, ref>` | `<...>` |

## 4. Миграция и совместимость

- Статус миграции с legacy-поколения: `<ссылка на исполненный план по docs/STATE_MIGRATION_PLAN.md>`;
  snapshot block/time: `<...>`; claim window: `<...>`.
- Address mapping old→new: `<ссылка на reconciliation report>`.
- Replay protection: `<механизм и где проверен>`.
- Инварианты, сверенные до открытия claim: supply / balances / custody / LP / farm /
  staking / vesting / referral / pending payouts — `<ссылка на отчёт сверки>`.

## 5. Безопасность

- Независимый аудит финального Tolk-кода: `<organisation, отчёт, дата>` — **обязателен**,
  исторические отчёты `docs/AUDIT_STATUS.md` не засчитываются.
- Remediation critical/high findings: `<список и re-review>` .
- Внутренний security review финального коммита и BOC: `<ссылка>`.

## 6. Ключи и роли

| Роль | Схема контроля | Подтверждение on-chain |
| --- | --- | --- |
| Owner / admin | `<multisig n-of-m, участники>` | `<tx/ссылка>` |
| Emergency guardian | `<...>` | `<...>` |
| Treasury | `<...>` | `<...>` |
| AI Oracle | `<Ed25519 key holder, revocation path>` | `<...>` |

Ключи сгенерированы и проверены по `docs/MAINNET_READINESS_CHECKLIST.md`
(раздел key ceremonies); testnet-ключи не переиспользовались: `<подтверждение>`.

## 7. Ограничения и дисклеймеры

- Гарантии доходности нет; APY/rewards — расчётные показатели, не обещание
  (README, «О проекте»).
- `TIMELOCK_MIN_DELAY >= 259200` (72 ч) активен: `<фактическое значение>`; контрактный guard `assert (storage.minDelay >= 259200) throw 45353` (`tolk/contracts/QuasarAdminTimelock.tolk`) не допускает меньшее значение.
- AI Oracle: включён/выключен на старте: `<...>`; автономные действия — отдельная
  security-critical поверхность.
- Известные ограничения релиза: `<список>`.

## 8. Чек-лист готовности (все пункты должны быть `[x]`)

- [ ] Все пункты `docs/MAINNET_READINESS_CHECKLIST.md` выполнены (17/17).
- [ ] `npm run deployment:preflight` зелёный на release-коммите.
- [ ] Независимый аудит завершён, critical/high закрыты и re-review.
- [ ] Testnet rehearsal выполнен, адреса/хеши совпали с reviewed build.
- [ ] Governance-решение подписано и приложено.
- [ ] Разделы 1–7 заполнены без `<...>`.
