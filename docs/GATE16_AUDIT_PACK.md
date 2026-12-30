# Gate 16 — архивный пакет (внешний аудит снят владельцем)

> Сгенерировано `scripts/build_audit_pack.py --write`. Это архивный индекс,
> а не аудит и не активный release gate. Внешний независимый аудит
> permanently waived владельцем; Gate 4 internal security review остаётся обязательным.

## 1. Идентификация сборки

| Поле | Значение |
|---|---|
| Коммит (на момент генерации) | `2d377156cc5f9181b824ee595a8a1e25b6bd0e93` |
| Toolchain | Tolk / Acton `1.2.1` |
| Версия проекта | `3.0.0` (см. `package.json`) |
| Сеть | testnet; mainnet-адресов нет |
| Гейтов в таблице | 18, из них открыто | 8 |

## 2. Артефакты с хэшами

Всего файлов в `docs/build-hashes.json`: 20.

| Артефакт | SHA-256 |
|---|---|
| `tolk/build/synchronized/abi/QuasarAIOracle.json` | `e99995a3df5be375038dd65158eab6ce37364fe6ba906a576bc492267e3da70f` |
| `tolk/build/synchronized/abi/QuasarAdminTimelock.json` | `5ccb38b6b1732f9983427987dd2247238033ce4a9fa96eb098053e92832edd21` |
| `tolk/build/synchronized/abi/QuasarDeFi.json` | `97c8829d1b0529cd6449b88e229bd9b20e802b17fe772919d7754cbfc00e1f86` |
| `tolk/build/synchronized/abi/QuasarHealthRegistry.json` | `acc7c5b4c5e747e903fdb1438fe87180cd99da3f45f3371f9a3a6a0af0dadc05` |
| `tolk/build/synchronized/abi/QuasarMaster.json` | `5efd84fdccc9ff41fd247b2021149bfc81a0837d85e907019ace4731f4af36db` |
| `tolk/build/synchronized/abi/QuasarMasterCore.json` | `b7f4f3cf078681aa0e2e581636d697d419ff43e5b82dff13c1dc0018d592a4fa` |
| `tolk/build/synchronized/abi/QuasarReferralModule.json` | `c210ebda7f6fa1f9df3e1b7d6a0f36753e4785d226142ddc6e2fce005683d034` |
| `tolk/build/synchronized/abi/QuasarStakingModule.json` | `f21aab6fdcb16ac55feefa4e95e734f8d41877fa9b04acc9b0202c780a086c92` |
| `tolk/build/synchronized/abi/QuasarVestingModule.json` | `f5fd2210f55dc25bca09d72daac0b278771a2499f93a7eea8043bc2504539b1d` |
| `tolk/build/synchronized/abi/QuasarWallet.json` | `d73044113ef6144dcfcb750bcf3f5ad8d5b4035a7af426b91bcb46ad3ec91cc3` |
| `tolk/build/synchronized/boc/QuasarAIOracle.boc` | `57913c72da4fcb784827c5d1981a3424ca662cd1690dbff1a0c0593aafc76312` |
| `tolk/build/synchronized/boc/QuasarAdminTimelock.boc` | `a74bb1f742e20c0374c7c1c3c77e9d5eb15f4814545fcfe2cee22fa0a5003980` |
| `tolk/build/synchronized/boc/QuasarDeFi.boc` | `40bb0944911cce1c5198b96b15229551b8ce448f2be5f364a67fe2538d147a68` |
| `tolk/build/synchronized/boc/QuasarHealthRegistry.boc` | `77d266b37624d75c091f858ec071dde5e214d822f30bfccec9a876f864cdc57d` |
| `tolk/build/synchronized/boc/QuasarMaster.boc` | `5f1ae9a570f2cebbd84c482f2850ca012e215088c41f6eb997cf06138745bd38` |
| `tolk/build/synchronized/boc/QuasarMasterCore.boc` | `43be871a6832c6907a043943fcc9bac057cd66e4b66b6947bd6b419cdedb82f8` |
| `tolk/build/synchronized/boc/QuasarReferralModule.boc` | `397495c2d7fdc833846a00e738bc7977b071471068ae7e1851bf8c7aae95fde3` |
| `tolk/build/synchronized/boc/QuasarStakingModule.boc` | `aaecfcc28fc1170577e0991868c1835e9172757d5afea6d8fb0faa5e6399405c` |
| `tolk/build/synchronized/boc/QuasarVestingModule.boc` | `7581666a96973ee799b727d9b88b1b79be6149857bb015f1cafa859ced15d7c5` |
| `tolk/build/synchronized/boc/QuasarWallet.boc` | `39e77b6885f89894beafdbe248a77aae7f38113c5ca2a39e2541d4ace4dfa68c` |

## 3. ABI-снимки

`docs/abi/`: 10 файлов — `quasar-admin-timelock.json`, `quasar-ai-oracle.json`, `quasar-defi.json`, `quasar-health-registry.json`, `quasar-master-core.json`, `quasar-master.json`, `quasar-referral-module.json`, `quasar-staking-module.json`, `quasar-vesting-module.json`, `quasar-wallet.json`. Проверка: `npm run abi:verify`.

## 4. Code hash: локально и on-chain

| Контракт | `Cell.hash()` |
|---|---|
| `QuasarMasterCore` | `7fc8b03643b5b9f4334cc3da5eb1a21502b8b0d3d0a0d3195272315f708c262c` |
| `QuasarWallet` | `bde5394992fb6e8ac9f4421d6e08c046d89ca0ed6cb0bffdd21c130c832de428` |
| `QuasarDeFi` | `052567918dc0228048a18756f5122b2764792f520955ee9836d424b2a177747b` |
| `QuasarAdminTimelock` | `3dd37598e69fe82b5d74e74cd5208bb3a3342a5a5980fde76441ee2befe17140` |

Метод: representation hash корневой ячейки, не SHA-256 файла BOC (`docs/BUILD_HASH_METHOD.md`).

## 5. Опубликованные testnet-адреса

| Ключ | Адрес |
|---|---|
| `contracts.defi.address` | `kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY` |
| `contracts.master.address` | `kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei` |
| `contracts.master.ownerAddress` | `kQAycaOuouxkoQgi90xkU21ny7MJdBEt76C1CdxRpCtEy8sS` |
| `contracts.timelock.address` | `kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae` |

## 6. Область аудита (предлагаемая)

- `tolk/contracts/QuasarMasterCore.tolk`, `QuasarMaster.tolk`, `QuasarCommon.tolk`,
  `QuasarWallet.tolk`, `QuasarDeFi.tolk`, `QuasarAdminTimelock.tolk`,
  `QuasarMasterRecords.tolk`, `QuasarStakingModule.tolk`, `QuasarVestingModule.tolk`,
  `QuasarReferralModule.tolk`.
- Генерация wrapper/ABI: `scripts/acton_abi.py`, `scripts/acton_custom_packunpack.mjs`.
- Off-chain: `scripts/ai_oracle.ts`, `website/tonconnect.js`.
- Модель угроз: админ-путь через timelock, guardian pause, оракул с обратимыми
  действиями, bounce-бухгалтерия, reserve invariant CPMM.

## 7. Архивные вопросы (не являются планом обязательного аудита)

1. Пороги мультисига не исполняются в контрактах — роль это один адрес (`docs/GATE6_ROLE_MATRIX.md`). Решение о способе исполнения (внешний мультисиг / политика не enforced) на момент генерации: `NOT_ENFORCED` (`docs/gate6/signer-enforcement.json`). Оценить риск и достаточность внешнего мультисига.
2. Расхождение маркировки `3.0.0` (проект) и Acton `1.2.1` (toolchain) — требуется письменное уточнение, что именно означает версия.
3. `customPackUnpack`-патч генератора wrapper — проверить fail-closed поведение.
4. B5–B10 не выполнены on-chain: аудит кода не заменяет rehearsal.
5. Независимая проверка `Cell.hash()` против on-chain — воспроизвести, не доверять записанной таблице.

## 8. Архивный перечень материалов

- Этот файл и `docs/build-hashes.json` на одном коммите.
- `docs/SECURITY_TECHNICAL_SPECIFICATION.md`, `WHITEPAPER.md`.
- `docs/SIGNER_MULTISIG_POLICY.md`, `docs/MONITORING_SPEC.md`.
- Список findings: `docs/GATE4_REVIEW_PACK.md` §3 (заполняется reviewer).

## 9. Границы

- Отчёта об аудите здесь нет и он не подменяется этим индексом.
- Gate 16 имеет статус `WAIVED — OWNER POLICY`, а не `CLOSED`.
- Отсутствие аудита должно оставаться публично раскрытым; этот индекс не является аудитом, security sign-off или подтверждением безопасности.
- Сборка индекса остаётся архивной и не закрывает никаких security gates.
