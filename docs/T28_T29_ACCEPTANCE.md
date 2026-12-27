# T-28 / T-29 — adversarial acceptance matrix

Status: **OPEN — evidence gap, not a claim that the current mechanism is absent.**

This document makes the remaining T-28 and T-29 release checks explicit. The current Tolk implementation already contains retryable TON claims, payout-attempt identifiers, authenticated callbacks, and rollback paths. Existing Acton tests cover important first-bounce and retry paths. This matrix targets the residual repeated-bounce, stale/replay, parallelism, accounting, and storage-compatibility cases. Passing emulator tests is necessary but does not replace independent review or deployed adversarial testing.

## Scope and invariant rules

- Contract under test: `tolk/contracts/QuasarDeFi.tolk`.
- Primary suite: `tolk/tests/quasar-defi.test.tolk`.
- Do not change contract logic merely to satisfy a test expectation. First establish the expected TON message/bounce semantics from the transaction trace and current implementation.
- Preserve ABI, storage decoder compatibility, generated artifacts, build hashes, and existing deployment-generation boundaries.
- Each negative callback test must assert both the rejected/ignored transaction result and unchanged relevant state.
- Compare balances and reserves using actual amounts delivered/returned by the trace, accounting for TON forwarding and bounce fees. Never assume a bounced amount equals the original send amount.

## T-28 — SwapToQsr / TON refund settlement

Current mechanism to verify:
- A QSR swap retains pending swap state and payout correlation.
- A failed QSR payout can return QSR plus fee and let the beneficiary choose a QSR retry or TON refund.
- A TON refund is represented as a retryable claim and is protected from reserve sweeping.
- Stale or duplicate callbacks are intended not to mutate state.

### Required adversarial cases

| ID | Scenario | Required assertions |
|---|---|---|
| T28-A | First QSR payout fails; beneficiary retries QSR to a new destination; retry succeeds | Same swap economics and QSR entitlement; one successful delivery; pending state closes exactly once |
| T28-B | First QSR payout fails; beneficiary chooses TON refund; TON payout bounces once; claim is retried successfully | No QSR retry can also settle; TON liability remains claimable; reserve/held balance reconciles |
| T28-C | TON refund bounces repeatedly across at least two distinct attempt IDs | Each bounce creates/updates only the active claim; amount tracks actual returned TON net of fees; no duplicate entitlement |
| T28-D | Replay an earlier QSR failure callback after retry has started or completed | Old attempt cannot roll back or replace the newer attempt; all balances and status unchanged |
| T28-E | Replay an earlier TON bounce after a newer attempt has started or completed | Stale attempt cannot increase claim amount, reopen a completed claim, or alter current attempt |
| T28-F | Callback with wrong sender, beneficiary, query ID, attempt ID, destination, or amount | Reject or ignore according to protocol; no accounting mutation |
| T28-G | Two independent users have pending swaps/refunds concurrently | Each callback settles only its own record; no cross-user or cross-swap accounting |
| T28-H | Owner calls SweepTon while refund liabilities are pending/held | Sweep cannot consume claim liabilities, reserve, or storage/fee floor |
| T28-I | Storage decode of legacy state and current state with pending/refund records | Legacy records decode unchanged; current records round-trip with all IDs/status/amounts intact |
| T28-J | Two or more distinct attempt IDs are delivered for the same claim (including collision/reuse, out-of-order callbacks, and a callback for a superseded attempt) | Exactly one active attempt is accepted; IDs cannot alias or create a second entitlement; stale/out-of-order callbacks leave claim amount, status, held TON, and reserves unchanged |

**T28-J status: OPEN — partial sequential-attempt regression only; no closure claim.** PR #574 adds an initial sequential distinct-attempt/superseded-callback test. The following subcases remain independently OPEN:

| Subcase | Scenario | Status |
|---|---|---|
| T28-J1 | Attempt-ID reuse/collision at allocator boundary, including counter wrap or exhaustion; verify no active or historical ID aliases a live claim | **OPEN** — named Acton test must force the allocator boundary (or a deterministic test seam), assert the allocated ID differs from every live/historical ID in scope, and compare claim ID/status/amount/activeAttemptId, held TON, TON/QSR reserves, and beneficiary entitlement before/after. Include the transaction trace showing the allocator result and rejected/accepted callback correlation. |
| T28-J2 | Corrupted, truncated, or inconsistent persisted attempt/claim storage; verify safe rejection or deterministic recovery without duplicate entitlement or reserve mutation | **OPEN** — named storage-fixture tests must independently corrupt and combine the persisted `pendingTonPayouts` dictionary key and `PendingTonPayoutWire` fields (`kind`, `beneficiary`, `tonOut`) plus its tail fields (`qsrAmount`, `lpAmount`, `qsrSettled`, `rollbackAmount`, `claimId`, `activeAttemptId`, `stage`). Include truncated tail bits/refs, missing or extra tail data, invalid `stage`, zero/mismatched `claimId` or `activeAttemptId`, and inconsistent `tonClaimsHeld`/`tonPayoutSeq` fixtures. Assert decoder rejection or explicitly documented recovery, no partial state write, and unchanged claim tuple (`claimId`, amount/`tonOut`, status/`stage`, `activeAttemptId`), held TON, TON/QSR reserves, and beneficiary entitlement. Attach each exact serialized fixture plus decode/transaction result; list each corrupted field so one fixture cannot stand in for all field classes. |
| T28-J3 | Non-sequential and out-of-order callbacks from multiple distinct attempts, including delayed callback after later attempts have started/completed | **OPEN** — named Acton test must deliver callbacks in a deliberately non-monotonic order; assert only the currently authorized attempt can change state, stale attempts cannot reopen/complete the claim, and claim amount/status/activeAttemptId, held TON, reserves, and beneficiary entitlement remain exact. Attach ordered transaction trace with sender, query/attempt IDs, and returned TON net of fees. |
| T28-J4 | Concurrent creation/delivery of distinct attempts for one claim; prove exactly one active attempt and one entitlement | **OPEN** — named concurrency/interleaving Acton test must submit competing attempt-creation and callback messages before either path is serialized by the test; assert exactly one active attempt and one beneficiary entitlement, with no duplicate payout, and unchanged final claim tuple, held TON, and TON/QSR reserves except for the single legitimate settlement. Attach the full interleaved trace. |

Do not close T28-J when only the sequential slice in #574 passes. Every subcase above needs a named passing Acton test, full state assertions, and relevant transaction/storage evidence.

## T-29 — RemoveLiquidity TON leg and LP entitlement

Current mechanism to verify:
- QSR payout and TON payout are separately correlated.
- A bounced TON leg is retained as a retryable claim.
- QSR-leg failure has a rollback path for LP balance/supply and farm stake.

### Required adversarial cases

| ID | Scenario | Required assertions |
|---|---|---|
| T29-A | Remove liquidity; QSR leg succeeds; TON leg bounces; retry to new destination succeeds | LP burn is not repeated; exactly one TON entitlement is delivered; claim closes once |
| T29-B | TON payout bounces repeatedly across fresh attempt IDs | Same entitlement is retained; amount reflects actual bounced TON net of fees; no duplicate claim |
| T29-C | Replay old TON bounce after a newer attempt succeeds | Completed claim remains completed; no claim recreation or balance increase |
| T29-D | Wrong sender, beneficiary, query ID, attempt ID, destination, or amount on bounce/callback | Reject/ignore without changing LP, reserves, claim amount, or payout status |
| T29-E | Parallel liquidity add/deposit while a removal TON claim is pending | Independent deposit and claim accounting remain correct; no shared-lock or reserve corruption |
| T29-F | QSR payout fails before successful settlement | Restore LP balance, LP supply, reserves, and the exact prior farm stake once; do not accrue rewards for time incorrectly treated as staked |
| T29-G | SweepTon while one or more removal claims are held | All held claims and reserve/storage floors remain protected |
| T29-H | Zero-QSR removal and SwapToTon bounce regressions | Existing zero-QSR and swap-to-TON behavior remains unchanged |
| T29-I | Legacy and current storage decoding with pending removal claims | Old storage decodes; new claim/attempt state round-trips without ABI drift |
| T29-J | Two or more distinct attempt IDs are delivered for the same removal claim (including collision/reuse, out-of-order callbacks, and a callback for a superseded attempt) | Exactly one active attempt is accepted; IDs cannot alias or create a second LP/TON entitlement; stale/out-of-order callbacks leave claim amount, LP accounting, held TON, and reserves unchanged |

**T29-J status: OPEN — partial sequential-attempt regression only; no closure claim.** PR #574 adds an initial sequential distinct-attempt/superseded-callback test. The following subcases remain independently OPEN:

| Subcase | Scenario | Status |
|---|---|---|
| T29-J1 | Attempt-ID reuse/collision at allocator boundary, including counter wrap or exhaustion; verify no active or historical ID aliases a live removal claim | **OPEN** — named Acton test must force the allocator boundary (or deterministic test seam), prove no ID aliases a live/historical removal attempt, and assert removal claim ID/status/amount/activeAttemptId, held TON, TON/QSR reserves, LP supply, provider LP balance, and QSR/TON entitlement are unchanged except for one legitimate settlement. Attach allocator and callback transaction traces. |
| T29-J2 | Corrupted, truncated, or inconsistent persisted attempt/claim storage; verify safe rejection or deterministic recovery without duplicate LP/TON entitlement or reserve mutation | **OPEN** — named storage-fixture tests must independently corrupt and combine the persisted `pendingTonPayouts` dictionary key and `PendingTonPayoutWire` fields (`kind`, `beneficiary`, `tonOut`) plus its tail fields (`qsrAmount`, `lpAmount`, `qsrSettled`, `rollbackAmount`, `claimId`, `activeAttemptId`, `stage`). Include truncated tail bits/refs, missing or extra tail data, invalid `stage`, zero/mismatched `claimId` or `activeAttemptId`, and inconsistent `tonClaimsHeld`/`tonPayoutSeq` fixtures. Assert decoder rejection or explicitly documented recovery with no partial write; unchanged removal claim tuple (`claimId`, amount/`tonOut`, status/`stage`, `activeAttemptId`), held TON, TON/QSR reserves, LP supply and provider LP balance; and no duplicate QSR/TON entitlement or repeated LP burn. Attach each exact serialized fixture plus decode/transaction result, with a field-by-field coverage inventory. |
| T29-J3 | Non-sequential and out-of-order callbacks from multiple distinct attempts, including delayed callback after later attempts have started/completed | **OPEN** — named Acton test must deliver callbacks in deliberately non-monotonic order; assert stale attempts cannot reopen/complete the claim or create another TON/QSR entitlement, and claim amount/status/activeAttemptId, held TON, TON/QSR reserves, LP supply, and provider LP balance remain exact. Attach ordered trace with sender, query/attempt IDs, and actual returned TON net of fees. |
| T29-J4 | Concurrent creation/delivery of distinct attempts for one removal claim; prove exactly one active attempt and one LP/TON entitlement | **OPEN** — named concurrency/interleaving Acton test must submit competing attempt-creation and callback messages before either path is serialized; assert exactly one active attempt and exactly one LP/TON entitlement, no repeated LP burn or QSR transfer, and unchanged final claim tuple, held TON, reserves, LP supply and provider LP balance except for the single legitimate settlement. Attach the full interleaved transaction trace. |

Do not close T29-J when only the sequential slice in #574 passes. Every subcase above needs a named passing Acton test, full state assertions, and relevant transaction/storage evidence.

## J2 source-schema cross-check (Tolk)

Verified against the current PR base source `tolk/contracts/QuasarDeFi.tolk` (blob SHA `f5db518c51b1002ec09eec593d628a526a95d0a4`); the same blob is present on this PR branch. The corresponding `QuasarMaster.tolk` and `QuasarMasterRecords.tolk` do not define the DeFi pending TON payout storage record. J2 storage fixtures therefore target `QuasarDeFi.tolk`, not Master storage.

The persisted layout is more specific than the shorthand above:

- `QuasarDeFiStorage.pendingTonPayouts` is `map<int257, Cell<PendingTonPayoutWire>>`; its dictionary key is an `int257` payout/attempt key.
- `PendingTonPayoutWire` contains `kind: int257`, `beneficiary: address`, `tonOut: int257`, and `tail: Cell<PendingTonPayoutTail>`.
- The nested `PendingTonPayoutTail` stores, in order, `qsrAmount: int257`, `lpAmount: int257`, `qsrSettled: bool`, `rollbackAmount: int257`, `claimId: uint64`, `activeAttemptId: uint64`, and `stage: uint8`. These are not direct fields of the outer wire struct.
- `tonPayoutSeq: uint64` and `tonClaimsHeld: coins` are separate storage fields, not members of `PendingTonPayoutWire` or its tail. The recovery cell is versioned (versions 1–4 accepted by the loader; current pack writes version 4).

Decoder behavior verified in `PendingTonPayoutWire.toPendingTonPayout`:
- It first reads the legacy three-field tail (`qsrAmount`, `lpAmount`, `qsrSettled`).
- It accepts the extended suffix only when exactly 393 bits remain, then reads `rollbackAmount`, `claimId`, `activeAttemptId`, and `stage`.
- Otherwise it requires zero remaining bits and zero remaining refs; `tail.assertEnd()` follows. Thus truncated suffixes, extra bits, and extra refs are rejection cases, not evidence of an automatic recovery path.
- This decoder-level check does not by itself prove that every malformed outer dictionary key, outer wire cell, counter mismatch, or cross-record accounting inconsistency is rejected safely. Those remain explicit fixture/test obligations.

J2 fixtures must preserve this actual nesting and serialization order. Cover legacy three-field tails separately from current extended tails; vary the dictionary key independently from `claimId` and `activeAttemptId`; corrupt outer wire fields and nested tail fields independently; include malformed refs/bits and counter/liability mismatches. For each case, capture the exact serialized cells and prove the transaction/load path rejects or recovers deterministically without a partial state write. Do not infer that `tonPayoutSeq` is validated against all live dictionary keys unless a test demonstrates it.

## Explicit current coverage gap

PR #573, if its tests pass, covers duplicate delivery of the **same** bounce/query ID before retry and replay of that original ID after a successful retry. It does **not** cover two or more distinct attempt IDs resolving to the same claim, attempt-ID collision/reuse, out-of-order callbacks from different attempts, or concurrent distinct attempts. These are separate required cases T28-J and T29-J. Do not infer that T-28/T-29 are closed from PR #573 or mark the tracking items complete until these cases have named passing tests and transaction-trace evidence.

## Evidence required to close

For each case:
1. Add or identify a named Acton test in `tolk/tests/quasar-defi.test.tolk`.
2. Assert transaction sender/destination/opcode, success or exit code, and the full relevant state tuple before/after.
3. For TON bounce cases, capture trace evidence for the actual returned value and attempt correlation.
4. Run targeted Acton tests, then the complete `cd tolk && acton fmt --check && acton test` suite on pinned Acton.
5. Run repository build, ABI verification, storage/migration checks, TypeScript/Python suites, and all required CI.
6. Review changed code, ABI snapshots, storage compatibility, generated hashes, and artifact parity.
7. Record exact command results and commit SHA here or in the linked PR.

**Do not mark T-28 or T-29 closed based only on the existence of a retry function or a single successful retry test.** Closure requires the applicable matrix above, full CI, and independent security review. No mainnet deployment or real-fund use is authorized by this document.
