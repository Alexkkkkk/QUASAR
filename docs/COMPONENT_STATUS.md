# Статус компонентов QUASAR

> Сгенерировано `scripts/check_component_status.py --write` из
> `docs/component-status.json`. Это не аудит и не security sign-off.
> Всё, что не подтверждено файлом или on-chain evidence, помечено `UNKNOWN`.

Статусы: `source`, `built`, `tested`, `testnet-active`, `verified`.

| Компонент | source | built | tested | testnet-active | verified | Адрес (testnet) |
|---|---|---|---|---|---|---|
| `QuasarMasterCore` | CONFIRMED | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei` |
| `QuasarWallet` | CONFIRMED | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | `kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe` |
| `QuasarDeFi` | CONFIRMED | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | `kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY` |
| `QuasarAdminTimelock` | CONFIRMED | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | `kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae` |
| `QuasarMaster` | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | UNKNOWN | — |
| `QuasarStakingModule` | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | UNKNOWN | — |
| `QuasarVestingModule` | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | UNKNOWN | — |
| `QuasarReferralModule` | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | UNKNOWN | — |
| `QuasarAIOracle` | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | UNKNOWN | — |
| `QuasarHealthRegistry` | CONFIRMED | CONFIRMED | CONFIRMED | UNKNOWN | UNKNOWN | — |

## Подтверждённые testnet-записи

| Компонент | Сеть | Адрес | `Cell.hash()` | Транзакция | Наблюдение | Срок |
|---|---|---|---|---|---|---|
| `QuasarMasterCore` | testnet | `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei` | `7fc8b03643b5b9f4334cc3da5eb1a21502b8b0d3d0a0d3195272315f708c262c` | не записана | 2026-12-11 | 2027-03-31 |
| `QuasarWallet` | testnet | `kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe` | `bde5394992fb6e8ac9f4421d6e08c046d89ca0ed6cb0bffdd21c130c832de428` | не записана | 2026-12-11 | 2027-03-31 |
| `QuasarDeFi` | testnet | `kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY` | `052567918dc0228048a18756f5122b2764792f520955ee9836d424b2a177747b` | `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e` | 2026-12-09T04:07:59Z | 2027-03-31 |
| `QuasarAdminTimelock` | testnet | `kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae` | `3dd37598e69fe82b5d74e74cd5208bb3a3342a5a5980fde76441ee2befe17140` | `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f` | 2026-12-09T04:08:31Z | 2027-03-31 |

## Компоненты без on-chain подтверждения

- `QuasarMaster` — testnet-active `UNKNOWN`: Legacy master поколения Tact-совместимости; не является утверждённой целью деплоя.
- `QuasarStakingModule` — testnet-active `UNKNOWN`: Модуль staking вокруг неизменного Core; выключен до owner-конфигурации.
- `QuasarVestingModule` — testnet-active `UNKNOWN`: Модуль vesting вокруг неизменного Core.
- `QuasarReferralModule` — testnet-active `UNKNOWN`: Модуль одноуровневых реферальных начислений.
- `QuasarAIOracle` — testnet-active `UNKNOWN`: Изолированный on-chain AI attestation oracle (Ed25519-подписанные решения).
- `QuasarHealthRegistry` — testnet-active `UNKNOWN`: Реестр наблюдаемости здоровья протокола.

## Ограничения evidence

- `QuasarMasterCore`: Активационная транзакция не опубликована в deployment.json: адрес подтверждён account-state снимком, а не историей первого деплоя.
- `QuasarWallet`: Активность подтверждена только snapshot от 2026-12-11; транзакция активации не записана, поэтому адрес намеренно не публикуется в website/deployment.json.
- `QuasarAdminTimelock`: get_min_delay() = 259200 секунд наблюдался в snapshot; изменение задержки этим реестром не подтверждается.
- `QuasarMaster`: On-chain deployment не подтверждён; см. docs/CORE_VS_LEGACY_MIGRATION.md.
- `QuasarStakingModule`: Параметры (QSR master, lock duration, reward rate) не заданы; модуль выключен по умолчанию.
- `QuasarVestingModule`: Расписание создаётся только из ранее профинансированного sponsor balance.
- `QuasarReferralModule`: Требует trusted qualifier; выплаты ограничены отдельно профинансированным cap.
- `QuasarAIOracle`: AI не получает ключи и не может двигать средства: путь ограничен aiEnabled и ролью oracle в Core.

## Как обновлять

1. Изменить `docs/component-status.json` (статус, адрес, code hash, `observedAt`).
2. Запустить `python3 scripts/check_component_status.py --write`.
3. Закоммитить оба файла вместе: реестр и сгенерированный документ.

Проверка запускается без сети и без ключей; mainnet-записи запрещены,
пока mainnet остаётся NO-GO.
