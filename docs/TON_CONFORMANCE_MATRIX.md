# QUASAR — TON Docs conformance matrix

Базовая таблица ниже сохраняет исторический Tact-снимок `main` после CI commit `414e15915e1a81ab7b02b6284b04f541e8e6be6c`. Текущая реализация находится в `tolk/contracts/`; её ABI фиксируется compiler-derived snapshots и Acton tests. Матрица отделяет on-chain обязанности от Nodes/API/SDK, TON Connect, indexers, Pages и toolchain, которые сверяются в off-chain секциях и не переносятся в Jetton/DeFi-код.

## Sources

- [Jetton standard / TEP-74](https://docs.ton.org/contracts/standard/tokens/jettons/overview)
- [Jetton transfers](https://docs.ton.org/contracts/standard/tokens/jettons/transfer)
- [Token metadata / TEP-64](https://docs.ton.org/contracts/standard/tokens/metadata)
- [Jetton wallet discovery / TEP-89](https://docs.ton.org/contracts/standard/tokens/jettons/find)
- [TON security best practices](https://docs.ton.org/contract-dev/techniques/security)
- [Tolk](https://docs.ton.org/tolk/overview) — active QUASAR contract language through Acton 1.3.0.

## Settlement v3 — 2026-11-29, issue #300 / T-34
Escrow-схема выплат QSR заменяет прямую пересылку из кошелька пула и снимает
глобальный lock. Матрица обязанностей:

| Обязанность | Кошелёк пула (TEP-74) | DeFi | Master |
| --- | --- | --- | --- |
| Приём выплаты | `PoolPayout` списывает баланс в escrow и атомарно отвечает `PayoutEscrowed`; при невозможности ответа транзакция откатывается и `PoolPayout` bounce'ится в DeFi | `PayoutEscrowed` — единственный терминальный успех QSR-ноги; `PayoutFailed` возвращает резерв и переводит swap в status 2 | — |
| Доставка | `ClaimPoolPayout` (beneficiary или permissionless на beneficiary), `TokenExcesses` подтверждает доставку и удаляет escrow, bounce сохраняет escrow и сбрасывает только маркер попытки | — | — |
| Наблюдаемость | `QueryPoolPayout` → `PoolPayoutState` (0 нет, 1 escrow, 2 claim в полёте) | `ResolveQsrSwap` после `QSR_SWAP_TIMEOUT` опрашивает escrow; каждый probe требует ≥0.05 TON от вызывающего и сохраняет pool/storage reserves | — |
| Buyback | — | `TokenNotification` всегда кредитует резерв; исполнимый buyback → `BuybackTon`, неисполнимый → `heldBuybacks` + `BuybackHeld`; `ExecuteHeldBuyback` | `BuybackHeld` терминально очищает `buybackSwapPending` без кредита пула; `BuybackTon` при `pending == 0` принимает proceeds исполненного held-buyback и отправляет их в treasury |

Ссылки: [TEP-74](https://github.com/ton-blockchain/TEPs/blob/master/text/0074-jettons-standard.md),
[internal messages](https://docs.ton.org/foundations/messages/internal),
[bounce handling](https://docs.ton.org/tolk/features/message-handling),
[security techniques](https://docs.ton.org/contracts/techniques/security).

## Независимые Core-модули — issue #417

`QuasarMasterCore` остаётся неизменным; staking, vesting и referrals реализованы
как отдельные Tolk-контракты с собственными ABI и storage. Контракты принимают
QSR только через notification от вычисленного wallet данного модуля, учитывают
полученную сумму, а не пользовательский `query_id`, и маршрутизируют выплаты
через wallet `PoolPayout` escrow. `PayoutEscrowed`/authenticated payout-state
сверяют сумму и beneficiary; `state 0` не трактуется как доказательство
отсутствия/неполучения выплаты. Эмулируемые bounce-тесты проверяют восстановление
или сохранение entitlement; это не live-network/security-review доказательство.

Staking требует однократной конфигурации мастера, lock duration и reward rate;
reward ограничен отдельно профинансированным пулом. Vesting schedules требуют
funded sponsor deposit и реализуют cliff с линейным accrual. Referral attribution
однократная и single-level, qualifier доверенный, reward ограничен отдельно
профинансированным cap. Holder voting governance не добавлено. Buyback integration
не считается завершённой: безопасный payout correlation/settlement receipt для
отдельного модуля остаётся открытой задачей. Не утверждать deployed status или
автоматический Core burn. Источники: [TEP-74](https://github.com/ton-blockchain/TEPs/blob/master/text/0074-jettons-standard.md),
[internal messages](https://docs.ton.org/foundations/messages/internal),
[bounce handling](https://docs.ton.org/tolk/features/message-handling).

## Актуальные Tolk-регрессии — 2026-10-23, #293

`docs/abi/` schema 4 фиксирует порядок и типы полей публичных getter-структур,
а не только имена. Snapshot сохраняет параметры typed cells/maps и различает
`any_address` и internal `address`, а также сохраняет ordered tuple getter returns.
Codec-регрессии находятся в
`tests/test_acton_abi.py`; контрактный ABI описан в
[TON Docs](https://docs.ton.org/tolk/features/contract-abi).

`tolk/tests/master-mint-bounce.test.tolk` проверяет owner-only mint и возврат
`totalSupply` после bounce исходящего `InternalTransfer`, включая два независимых
pending mint, которые отклоняются и восстанавливают supply по отдельности.
`ProposeWalletCode` сохранён в ABI, но active Tolk handler намеренно fail-closed:
owner-вызов завершается exit 1172. Регрессия в
`tolk/tests/quasar-master.test.tolk` фиксирует, что compiled wallet code не
меняется. Это не поддерживаемая функция миграции и не 48-часовой apply flow.
`tolk/tests/wallet-regression.test.tolk` проверяет отказ повторного pending
queryId, wallet-side TEP-89 с минимальным gas budget и marker-first pool payout
bounce с восстановлением баланса и `PayoutFailed`. Это дополнительные
эмуляционные регрессии, а не внутренний security review всех исторических findings.

`tests/test_sync_acton.py` проверяет offline integrity, блокировку одновременных
build, отказ стадий валидации и сохранность прежнего поколения при ошибках
публикации. Изменены только tooling, snapshots и тесты: Tolk bytecode, storage
schema, message opcodes и method IDs не меняются. Старое Tact-состояние не
становится совместимым с Tolk вследствие прохождения этих проверок.

## Historical Tact on-chain conformance

| Standard / requirement | Wire-level implementation | Auth / failure behaviour | Verification |
| --- | --- | --- | --- |
| TEP-74 transfer | TokenTransfer#0f8a7ea5 → InternalTransfer#178d4519 in contracts/quasar_common.tact | Only wallet owner can initiate; query ids are single-use; failed recipient credit is bounced and restored | conformance_2026_09_26.test.ts, security_regression.test.ts |
| TEP-74 notification | TokenNotification#7362d09c with forward_ton_amount and payload | Receiver is the derived wallet address for the configured master; deposits are accounted only after authenticated notification | conformance_2026_09_26.test.ts |
| TEP-74 burn | TokenBurn#595f07bc → BurnNotification#7bdd97de | Master accepts only the derived wallet; supply decreases only after the authenticated notification | conformance_2026_09_26.test.ts |
| TEP-74 excesses | TokenExcesses#d53276db | Response destination and derived-wallet checks prevent arbitrary cleanup; unmatched excesses are harmless | conformance_2026_09_26.test.ts |
| TEP-74 getters | get_jetton_data, get_wallet_data, get_wallet_address | Return order is kept explicit in the generated ABI | conformance_2026_09_26.test.ts, ABI checks |
| TEP-74 pool payout / excesses | PoolPayout#51a5c3d1 carries an explicit response destination; DeFi sends `TokenExcesses` to itself and master payouts route to the master wallet | DeFi authenticates the beneficiary's derived wallet; RemoveLiquidity sends QSR first and dispatches TON only after the same query ID is confirmed | core_functions.test.ts |
| TEP-64 metadata | jetton_content accepts only 0x00 on-chain/semi-chain or 0x01 off-chain URI; minter stores `image_data` as binary snake bytes from base64 input; updates are proposed and timelocked | Unknown prefixes are rejected; metadata changes require owner + 48h confirmation | tep64_content.test.ts, minter metadata round-trip test |
| TEP-89 wallet discovery | provide_wallet_address#2c76b973 → take_wallet_address#d1735400 from both master and wallet | Caller must fund the response; wrong workchain returns addr_none; optional owner is a ref | conformance_2026_09_26.test.ts, tep89_wallet_discovery.test.ts |
| TON gas / bounce guidance | Explicit storage reserve, typed bounce rollback, and callback fee tolerance for the buyback TON return | SwapToTON restores its QSR entitlement on TON bounce; a failed QSR payout fully reopens LP, while a TON bounce after QSR success restores TON only; bounced body reads remain within the 224-bit prefix | core_functions.test.ts, security_regression.test.ts |

## Review v3.0 contract fixes (2026-10-02)

The buyback return accepts the documented 0.02 TON inbound-fee variance and
uses bounce handling so a refused callback restores the DeFi TON reserve and
fee accumulator. The positive sandbox path exercises FeeTransfer → DeFi AMM →
master callback; a separate test exercises master refusal.

RemoveLiquidity payouts share one query ID and settle sequentially: the QSR
wallet's authenticated TEP-74 `excesses` confirms delivery before TON is sent.
This removes the race between independent legs. If QSR fails, TON was not sent
and the position is fully restored; if QSR succeeds but TON bounces, only the
TON reserve is restored because the QSR and LP burn are already final. No normal
TON success callback exists, so the pending record remains as a bounce
tombstone; no trailing bounce-body fields are read.

This release deliberately retains successful `pendingTonPayouts` tombstones
indefinitely: there is no safe recipient confirmation or expiry signal that
proves a late bounce is impossible. There is no per-payout storage charge or
compensation path; the contract owner must keep the contract funded for storage.
The storage reserve enforced by `SweepTON` is a minimum balance floor, not a
replenishment mechanism. Do not prune tombstones by age alone; any future
compaction must preserve replay protection and account for late bounces.

The same change restores the consumed QSR deposit when SwapToTON bounces,
corrects the initial LP estimate to exclude permanently locked liquidity, and
keeps emergency-pause governance votes' trading flag and fee snapshot
consistent. See `docs/TASKS.md` T-20 and the sandbox tests listed above.

## Off-chain verification implemented separately

`scripts/lib/ton_api.ts` provides a read-only Toncenter v2 adapter. It derives
Jetton wallets through the allowlisted master `get_wallet_address` getter and
then verifies both the owner and master returned by `get_wallet_data` before a
balance is trusted. `getTransactionsPage` and `iterateTransactions` expose
cursor-based pagination without putting API responsibilities into the
contract. `scripts/check_deployment.ts` validates the generated public artifact
and rejects deployer details; `scripts/check_tonconnect.ts` is the post-Pages
live smoke.

## Off-chain conformance fix (2026-10-02, #77)

TEP-64 off-chain content is a URI to a JSON document, so the hosting origin must
serve it as `application/json`. GitHub's `raw.githubusercontent.com` serves every
file as `text/plain`; the metadata URL and the `image` attribute therefore now
point at the GitHub Pages origin (`application/json` and `image/png`), and the
deploy preflight rejects a metadata URL whose content type is not JSON. This is
an off-chain hosting fix and does not change any contract or code hash.

## Explicitly out of contract scope

These are not missing Jetton features and must not be encoded into QuasarMaster or QuasarWallet:

- TON Connect manifest and wallet UX.
- API v2/v3, indexer reads, pagination and off-chain price adapters.
- GitHub Pages deployment discovery and deployment.json generation.
- Blueprint/SDK integration, reproducible deployment orchestration and testnet smoke operations.
- multisig signature aggregation and internal security review. Tolk
  migration is complete for the active compiler/source path; archived Tact
  parity evidence remains a compatibility gate, not an active implementation.
- NFT/SBT contracts: they require separate ownership, metadata and lifecycle specifications.

Tracking: [#74](https://github.com/Alexkkkkk/QUASAR/issues/74), [#77](https://github.com/Alexkkkkk/QUASAR/issues/77), [#62](https://github.com/Alexkkkkk/QUASAR/issues/62).

## Release boundary

This matrix is a source/test conformance record, not a review or deployment proof. Testnet/mainnet addresses, build hashes, live Pages checks and an internal-review remain release-gate evidence and are not claimed by this document.


## Nodes, APIs, and application boundary (2026-10-22)

TON Docs distinguishes running blockchain nodes/LiteServers from application-facing HTTP APIs and indexed APIs. QUASAR's browser minter is an HTTP client, not a LiteServer client: the proxy route now carries both network (`mainnet`/`testnet`) and API version (`v2`/`v3`) so environments and API families cannot silently collapse into one endpoint. This does not claim independent node operation or validator status. See [Nodes overview](https://docs.ton.org/nodes/overview), [API overview](https://docs.ton.org/api/overview), and [API v3](https://docs.ton.org/api/v3/overview).

## Contract review corrections (2026-10-22)

- Master-originated `InternalTransfer` messages now use a monotonically allocated tagged query-ID namespace; reserve payouts encode their ledger ID in that namespace. Caller-provided TEP-74 IDs are not reused as internal payout-correlation IDs, and a bounced message can restore a typed user entitlement only when the ID belongs to the Master namespace. The wallet-level TEP-74 `query_id` wire field remains 64-bit.
- The allocator result is materialized before each outbound send, so multiple transfers from one fee/buyback transaction do not reuse an ID. Wallet anti-whale checks use a non-mutating payload peek; mint markers are checked without consuming unrelated TEP-74 forward payloads such as the DeFi buyback marker.
- Governance keys hash the complete serialized `(uint64 proposalId, voter address)` tuple rather than truncating a 32-bit proposal ID plus address into 250 bits.
- First issuance now obeys the configured max-transaction bound. Master mint deliveries carry a private marker, so recipient-wallet balance caps apply to user mints as well as peer transfers. Master-owned custody and Master-funded protocol liquidity remain aggregate balances and are exempt from an individual wallet cap; this is an explicit protocol accounting exception, not a general holder exemption.
- Farm configuration/toggle updates settle rewards against the old enabled state before switching it, preventing elapsed rewards from disappearing on disable.
- Wallet-code migration is fail-closed in this contract version. The public getter reports the compiled wallet code actually used in wallet derivation; changing code is unsupported until Master, DeFi, and wallet-address derivations can be migrated as one coordinated release. This source change does not upgrade already deployed contracts or wallets.

These are source and sandbox-test results only. Contract code hashes and addresses change when rebuilt; no deployment, address publication, or mainnet state claim is made.


## Активные Tolk findings и targeted fixes — 2026-10-23, issue #300

В рабочей ветке исправлены master mintability toggle, wallet bounce accounting,
возврат TEP-74 TON excesses, TEP-89 derivation/echo, overlap между 64-bit user
query IDs и pool-payout IDs, а также QSR swap failure accounting. DeFi сохраняет
pending swap до settlement, позволяет exact-output QSR retry или TON refund,
обособляет bounced TON claims от `SweepTon`; исходный bounce `PoolPayout` до
wallet transfer проходит отдельную регрессию. `npm test` завершился: Acton
**44/44** в 8 файлах, Node **131/131**, Python **71/71**; security invariants
прошли. Wallet exact-response и high-bit collision tests проверяют сериализацию
`TakeWalletAddress` и обе последовательности in-flight операций.

Дополнительно прошли `npm run lint`, `npx tsc --noEmit`, `npm audit --audit-level=high`
(0 vulnerabilities), compiler-derived ABI verification, migration-parity и DApp ABI checks,
action-pin check, `hub:audit` (0 failures;
18 existing informational warnings, live GitHub checks skipped), `ton:docs:check`
(10 snapshots current), а также build-hash regeneration. `deployment:check`
подтвердил отсутствие deployment artifact; никаких адресов/транзакций не
публиковалось.

Это локальные build/emulator results, а не deployment proof. Internal security review
нашёл открытые cross-protocol риски: master buyback notification может прийти
при `pendingQsrSwap` и остаться неучтённым после отказа DeFi; legacy in-flight
`PendingTonPayout` callbacks не совместимы автоматически с новыми attempt IDs.
Они зафиксированы как release-blocking T-34; T-28/T-29 остаются частично
закрытыми до repeated-bounce, replay и migration/cutover тестов. Полный coverage
официальной документации и незакрытые классификации перечислены в
[`docs/TASKS.md`](TASKS.md), [`Acton URL inventory`](ACTON_DOCS_COVERAGE_2026-10-23.md)
и [`TON Docs URL inventory`](TON_DOCS_COVERAGE_2026-10-23.md). Ни один результат
не является internal security review, upgrade или deployment.

## Post-bounce accounting and regression evidence (2026-10-25)

`QuasarMaster.onBouncedMessage` now restores `reserveBalance` only when a
matching pending reserve payout is found and restored, or when the bounce matches
the active buyback query ID, expected DeFi wallet, and amount. Unknown/replayed
`InternalTransfer` IDs are no-ops for reserve accounting. `PoolPayout` bounces
must originate from the Master-owned wallet; a matching pending payout is restored
once. Acton tests cover unknown/replayed IDs, wrong sender, known reserve and
custody payout restoration, and buyback bounce recovery. The Master Tolk bytecode
and derived address change when rebuilt; storage layout and public ABI are not
changed by this callback patch.

The wallet regression exercises both relevant event orderings: accepted
`FeeTransfer` followed by recipient bounce/late confirmation, and recipient
bounce followed by fee acceptance/confirmation. Principal is restored once, the
accepted Master reserve remains unchanged, and the bounce is sourced from the
derived recipient wallet address. These are emulator tests using constructed
bounce bodies, not proof of live network behavior.

The DeFi farm accounting regression configures emissions, accrues and stakes
rewards, then exercises a bounced reward payout, replay rejection, successful
retry and emergency withdrawal. A failed reward payout restores the farmer's
pending claim without crediting `farmRewardReserve` again, because accrual already
reduced that reserve. Additional traces cover a bounced pending-QSR refund, a
bounced TON refund after failed QSR settlement, a bounced TON leg after successful
liquidity removal, and a correlated `BuybackTon` bounce; they assert the relevant
claim, reserve, LP or fee state and retry destination.

The timelock regression sends an actual queued execute message to an uninitialized
address configured as the managed target and observes the TON bounce. Because the
generic queued call is deleted before sending and arbitrary target messages have no
universal success acknowledgement, the operation is one-shot: recovery requires
an administrator to queue a fresh monotonically increasing ID and wait through
the delay again. The new entry can be cancelled. Same-ID automatic retry is not
claimed. T-30's active Master, DeFi and timelock suites pass together: Acton 1.3.0
`acton fmt --check` and `acton test` report 93/93 tests in eight files.

The DeFi bounce-handler change modifies the fresh-deployment code hash and derived
address; `docs/build-hashes.json` is regenerated. Public ABI and storage layout are
unchanged. No deployment, live transaction, or address publication was performed.
These constructed-bounce emulator tests are local conformance evidence only; they
do not establish live-network behavior or replace an internal-review.


The BuybackTon bounce accounting path is separately tracked as T-44 in
`docs/TASKS.md`. The bounced body preserves the nominal outbound TON amount,
while `InMessageBounced.valueCoins` represents the TON value actually returned
after bounce fees. The DeFi handler now credits only that returned value in the
tombstone, active-query and previous-query recovery paths, rejects a returned
value above the nominal body amount, and reverses the associated fee accumulator
exactly once. An Acton trace deploys a real QuasarMaster with a deliberately
different pending buyback query, observes its rejection and the emulator-created
bounce, then checks the DeFi reserve delta and replay/forgery behavior. This is
local emulator evidence, not a live-network guarantee. Sources:
[TON message handling](https://docs.ton.org/tolk/features/message-handling),
[internal messages](https://docs.ton.org/foundations/messages/internal),
[transaction phases](https://docs.ton.org/foundations/phases).


The active TEP-74/Tolk wire suite also checks 128-byte `AiActionLog.actionType`
and `reason` snake strings across cell references, plus malformed
`EventFeeDistributed` root/fee/defi tails (missing or truncated refs and trailing
bits). Its wire round-trip asserts all seven event fields individually. These
Acton-native tests are tracked under T-31 in `docs/TASKS.md`; they validate local
serialization behavior and do not substitute for a full protocol review.

## Canonical Acton/Tolk interface gate (2026-10-23)

`tolk/` фиксирует Acton 1.3.0. `scripts/acton_abi.py` создаёт и проверяет compiler-derived snapshots incoming message names/opcodes/field order/wire types и getter IDs/arguments/return types. `scripts/check_acton_wrappers.ts` проверяет, что TypeScript wrappers содержат serializer каждого публичного сообщения с утверждённым opcode. Этот interface gate не подменяет проверку полного поведения и storage.

`tolk/scripts/local-smoke.tolk` реализует самостоятельный `main()` по [официальной модели Acton scripting](https://ton-blockchain.github.io/acton/docs/scripting/overview): эмулированный wallet, local deploy/mint, проверка null из wait helpers и чтение getters. Broadcast отклоняется до открытия wallet. `scripts/sync_acton.py` публикует полный проверенный набор артефактов атомарно и выявляет drift offline. Tolk storage — отдельный ref-chain layout, не in-place upgrade Tact; bytecode/code hashes и адреса меняются. В этом increment не выполнялись реальные deployment, отправка транзакций или публикация адресов.

## Core-backed Wallet fee leg — Acton trace evidence (2026-12-06)

`tolk/tests/quasar-master-core.test.tolk` deploys the immutable Core, mints QSR
to its owner's derived wallet, then performs a normal TEP-74 transfer. The
wallet's independent `FeeTransfer` leg reaches the Core, which rejects the
unknown opcode (exit code 63); TON returns the bounced fee message to the wallet.
The wallet restores only that fee. The parallel `InternalTransfer` leg succeeds,
the recipient's derived wallet receives the principal, and `totalSupply` is
unchanged. This emulator trace shows that the locally compiled Core/Wallet build
does **not** collect the wallet's nominal transfer fee. It does not establish the
behavior or code identity of any deployed Core/Wallet pair; verify deployed code
and embedded wallet derivation independently before drawing that conclusion. The
trace does not block principal settlement in the tested build, but fee revenue
must not be assumed from this evidence. Any compatible future fee generation
needs separate addresses and migration/release review. Sources: [TEP-74](https://github.com/ton-blockchain/TEPs/blob/master/text/0074-jettons-standard.md),
[TON message handling](https://docs.ton.org/tolk/features/message-handling).


## On-chain module health attestations — PR #544

`QuasarHealthRegistry` is a separate append-by-nonce report registry for the
five protocol module IDs: Master (1), DeFi (2), Staking (3), Referral (4), and
AdminTimelock (5). The owner configures one reporter address per module. Reports
are accepted only from that exact sender and only when the nonce increases, the
status is 1 (healthy), 2 (degraded), or 3 (failed), and the check/expiry window
is bounded by the configured maximum validity. The stored report hash is
domain-separated and binds the registry address, module, reporter, nonce,
timestamps, status, and invariant digest.

The contract is a provenance/recency registry, **not** an on-chain test runner
or an independent proof that the submitted invariant digest is true. Test
execution remains in Acton emulation; a trusted reporter must derive its report
from actual test/monitor evidence. Module-native reporter adapters and automatic
cross-contract reporting are not implemented in this increment. No automatic
pause or financial recovery is triggered by a failed report. Acton emulator
tests cover reporter authorization, replay, expiry, rotation, unsupported
module IDs, and status bounds. Build, ABI/wrapper synchronization, and generated
hash verification remain CI acceptance gates. See `docs/TASKS.md` T-41.

## AI signed-decision policy boundary

| Requirement | On-chain enforcement | Off-chain enforcement | Verification |
| --- | --- | --- | --- |
| Signed decision authenticity | Ed25519 over domain, exact `QuasarMaster` address, TON `GLOBALID`, and decision fields; owner-managed public key | Signer requires `ORACLE_CONTRACT_ADDRESS` and `ORACLE_NETWORK_GLOBAL_ID`; relayer has no authority | `QuasarMaster` signed-decision handler; `scripts/ai_oracle.ts` |
| Replay and expiry | Contract address + TON `GLOBALID` binding; strictly increasing nonce; `validUntil >= now` | Signer requires explicit target address, network ID, nonce and bounded TTL | `get_ai_nonce`; `validateSignedDecisionTtl`; cross-domain Acton and oracle tests |
| AI decision lifetime | `validUntil <= now + 600 seconds` | CLI accepts TTL 1–600 seconds; default 600 seconds | T-29; full CI required |
| Execution authority | Fixed on-chain action IDs only; no model-driven arbitrary calls | Model returns bounded schema; deterministic preflight can force `hold` | `docs/OFFCHAIN_INTEGRATIONS.md`; oracle regression suite |

The model remains off-chain. TON contracts verify signatures, expiry, nonce and
bounded action semantics; they do not execute model code or call an inference API.

## Signed AI policy guard — issue #545

The active `AiSignedDecision` route is a bounded authorization lane, not an
on-chain language model. The Tolk receiver now requires AI mode to be enabled,
a configured Ed25519 public key, a strictly increasing nonce, and
`blockchain.now() <= validUntil <= blockchain.now() + 600`. The off-chain
`runSignCommand` applies the same 1..600 second TTL bound. Signed actions remain
restricted to heartbeat, burn-share in 0..100, and pause; unpause still requires
owner-granted full autonomy.

Regression coverage is added for disabled AI mode, overlong TTL rejection, and
the signature check on a decision within the permitted time window. TypeScript
coverage pins the signer TTL and deterministic injected clock. These changes
are **pending pinned Acton 1.3.0 build/test, ABI snapshot verification, build
hash regeneration, and full CI**; do not treat this entry as release evidence
until those checks are green.

The model and deterministic risk analysis stay off-chain. TVM verifies only
fixed-format cryptographic authorization and protocol invariants. TON's
recommended Tolk/Acton toolchain and Ed25519 signature-verification pattern are
documented at [Tolk](https://docs.ton.org/tolk/overview) and
[signing](https://docs.ton.org/contracts/techniques/signing). TON Merkle proofs
are a separate mechanism for proving chain state; this change does not claim
that AI observations themselves are accompanied by verified Merkle proofs:
[proofs overview](https://docs.ton.org/foundations/proofs/overview).

The older address-authorized AI message family remains a separate compatibility
surface and is not converted to Ed25519-only authorization by this increment.
No live deployment, migration, or address publication was performed.
