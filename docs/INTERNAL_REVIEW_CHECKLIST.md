# QUASAR — Internal Review Checklist (Tolk generation)

One line per review item; the reviewer signs each with initials + date. All
lines must be signed before the review gate in
[`MAINNET_READINESS_CHECKLIST.md`](MAINNET_READINESS_CHECKLIST.md) §3 may close.
Tooling cannot close this gate.

Reviewer: `<name>`  Commit reviewed: `<full SHA>`  Date: `<date>`

## A. Tolk source-level review (per contract: QuasarMasterCore, QuasarWallet, QuasarDeFi, QuasarAdminTimelock)

- [ ] A1. Lazy parsing/mutation: every `load*`-then-store path cannot lose data on partial parse; mutated fields are written back exactly once.
- [ ] A2. Nullable values: every nullable is checked before dereference; no implicit unwrap on user input paths.
- [ ] A3. Union dispatch: all message variants handled or explicitly rejected with a documented exit code; no silent fall-through.
- [ ] A4. Bounce idempotency: every stateful action has a bounce handler that restores pre-action state exactly once (no double-restore, no lost funds).
- [ ] A5. Replay / query-id separation: query-ids are unique per operation; duplicate delivery cannot double-credit or double-execute.
- [ ] A6. Gas reserves: storage reserve respected on every send; no path can strand a contract below rent.
- [ ] A7. Authorization: every privileged op checks role; direct sends without timelock scheduling abort (rehearsed as scenario B5).
- [ ] A8. Supply caps and mint authority: mint path bounded by configured cap; only owner/admin path can mint.
- [ ] A9. Withdrawal/fee paths: destinations fixed to treasury policy; no dynamic destination from user input.
- [ ] A10. Emergency pause: guardian pause/abort works for every fund-moving op; pause state blocks mint/swap/claim but never traps user funds permanently.

## B. Generated artifacts review

- [ ] B1. StateInit constructors: storage layout matches reviewed source; code hash references reviewed BOCs.
- [ ] B2. Code hashes in `docs/build-hashes.json` match independently regenerated build on a clean checkout.
- [ ] B3. Getter decoders: website/dApp decoding matches generated ABI snapshots (spot-check ≥ 5 getters incl. `get_jetton_data`, `get_min_delay`).
- [ ] B4. Send encoders: dApp/manual encoders produce cells byte-identical to generated wrappers (spot-check mint, transfer, timelock schedule/execute/cancel).
- [ ] B5. Address derivation: derived wallet/master addresses recomputed independently and match published values.
- [ ] B6. `security:check` + `deployment:preflight` pass on the exact reviewed commit (paste CI run URLs into evidence pack).

## C. State-transition / migration plan review (if applicable)

- [ ] C1. Plan reconciles every liability class listed in `MAINNET_READINESS_CHECKLIST.md` §2 or states explicitly that this is a fresh deployment with zero migration scope.
- [ ] C2. Replay protection + claims window present or N/A-by-fresh-deployment recorded.
- [ ] C3. Snapshot/export tooling (`migration:snapshot`, `migration:release-check`) exercised on the release commit.

## D. Sign-off

- [ ] D1. All A/B(/C) lines signed by the independent reviewer (not the author).
- [ ] D2. Critical/high findings resolved and re-reviewed (list in evidence pack §6).
- [ ] D3. Review record appended to `docs/TESTNET_REHEARSAL_EVIDENCE.md` links.
