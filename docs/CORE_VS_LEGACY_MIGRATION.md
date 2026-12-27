# `QuasarMasterCore` vs legacy `QuasarMaster`

This document records what is actually deployed, what is deliberately absent from
it, and the design decision for carrying the remaining legacy functionality
forward. It is a plan, not an implementation: no legacy module is migrated by
this change.

## What is deployed

```text
Network: TON testnet
QuasarMasterCore:
kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei
```

## QuasarDeFi source candidate — issue #411 (not deployed)

The caller-funded `ResolveQsrSwap` hardening changes the fresh-build QuasarDeFi
code cell hash to `0443B88B1D474F6F1A78FEDEEFAAFB792448CB8684199F6EB4FEED6B15242E42`.
The previous pinned source build at the PR base had code cell hash
`052567918DC0228048A18756F5122B2764792F520955EE9836D424B2A177747B`; this
comparison is between build artifacts, **not** a claim about the live testnet
contract's currently installed code hash.

The recorded testnet QuasarDeFi address remains
`kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY`. This PR does not deploy or
upgrade that address. A fresh `StateInit` using the candidate code derives a
different address; do not rewrite `website/deployment.json` or publish a new
address until a separately approved deployment and read-only post-deploy
verification establish the actual chain state.

`QuasarMasterCore` is a **base deployable core**, not a full replacement for the
legacy `QuasarMaster`. Its entire public surface is:

| Surface | Detail |
| --- | --- |
| Incoming `Mint` (`0x642b7d07`) | Owner-only. Guards: `1000` sender is not owner, `1001` not mintable / zero amount / zero receiver, `1002` above per-tx cap, `1003` above `maxSupply`. |
| Incoming `BurnNotification` (`0x7bdd97de`) | Must arrive from the wallet derived from `sender`; otherwise exit `1011`. `1010` covers a zero amount or amount above `totalSupply`. |
| Incoming `ProvideWalletAddress` (`0x2c76b973`, TEP-89) | Requires at least 0.0061 TON (`1020`); answers `TakeWalletAddress`. |
| `get_jetton_data` | `totalSupply`, `mintable`, `admin`, TEP-64 content, wallet code. |
| `get_max_supply` | `1000000000000000000` (`QUASAR_MAX_SUPPLY`). |
| `get_wallet_address(owner)` | Deterministic `QuasarWallet` address from `StateInit`. |
| Bounce handling | `onBouncedMessage` is intentionally a no-op: the 224-bit bounce prefix does not identify the intended mint receiver, so the core does not mutate supply on an uncorrelated bounce. |

Initial on-chain confirmation of this address (`testnet.toncenter.com`,
`runGetMethod`, 2026-12-05) recorded the pre-mint state. Supply is mutable on
testnet, so this historical snapshot must not be used as the current balance;
`npm run testnet:smoke` re-reads the live getters and checks the supply bound.

| Getter | Raw stack value | Decoded |
| --- | --- | --- |
| `get_jetton_data` | `0x0`, `-0x1`, cell, cell, cell | historical pre-mint snapshot: `totalSupply = 0`, `mintable = true`, admin = `0:3271a3aea2ec64a10822f74c64536d67cbb30974112defa0b509dc51a42b44cb` (`kQAycaOuouxkoQgi90xkU21ny7MJdBEt76C1CdxRpCtEy8sS`), internal TEP-64 content, wallet code |
| `get_max_supply` | `0xde0b6b3a7640000` | `1000000000000000000` |
| `get_wallet_address(0:1111…11)` | cell (36-byte MsgAddress) | `0:d4320820b44af925be4c0d577c5b406845995ffd59f07c4ae388ba1f65b7fbf7` (`kQDUMgggtEr5Jb5MDVd8W0BoRZlf_VnwfErjiLofZbf795pB`), `workchain = 0` |

## What stays in the legacy `QuasarMaster`

- governance (owner accept/transfer, proposals, timelock integration);
- AI hooks (anomaly alerts, emergency pause, price signals, rebalance, oracle rotation);
- staking and vesting;
- referrals;
- buyback;
- DeFi integration (swap, LP, farming, deferred payouts);
- extended administrative logic (fee config, pause flags, limits, cooldowns).

None of it exists in the deployed core, and the core does not expose an upgrade
hook. Treating the deployed address as a functional replacement would be wrong.

## Decision: modules behind explicit interfaces, not a rewrite

**Chosen:** keep `QuasarMasterCore` frozen as the minimal, auditable jetton
ledger, and add legacy capability as **separate contracts that the core does not
depend on**, connected by interfaces the core already speaks or can speak
without a storage change.

Rationale:

1. The core is already deployed and its `StateInit`/storage layout is fixed. A
   migration layer that rewrites core storage would change the address and
   invalidate every wallet reference.
2. TEP-74/89 give an external contract all it needs to integrate: `Mint` and
   `BurnNotification` are already the write paths, and `get_wallet_address` /
   `ProvideWalletAddress` are the read paths. A governance or buyback contract
   can hold QSR in its own wallet and drive the core through the standard
   messages without the core knowing it exists.
3. Keeping the core small keeps the attack surface small. Legacy logic has been
   the source of most historical audit findings (see `docs/AUDIT_STATUS.md`).

**Rejected:** cross-contract rewrite of `QuasarMaster` into the core, and a
proxy/upgrade pattern. Both would need a new deployment, a new address and a
state-transition plan, and neither solves the actual problem (the legacy feature
set is not needed for the base jetton ledger to be useful).

## Module boundary

| Module | Owns | Talks to the core via |
| --- | --- | --- |
| `QuasarGovernanceModule` | owner/proposal state, timelock queue | holds a QSR wallet, sends `Mint`-free admin calls only where the core exposes them (none today, by design) |
| `QuasarStakingModule` | stakes, lock periods, reward accounting | holds QSR; transfers with TEP-74 `TokenTransfer` |
| `QuasarVestingModule` | vesting schedules, claims | holds QSR; TEP-74 transfers with a marker payload |
| `QuasarBuybackModule` | pool balance, swap intent | holds QSR; TEP-74 transfers; its own bounce tombstones |
| `QuasarDeFi` (exists) | CPMM, LP, farming | already TEP-74 only; keep as is |

The practical consequence: modules behave like any other jetton holder. The core
stays the single source of truth for `totalSupply`, owner and wallet derivation,
and modules own their own state, their own bounce tombstones and their own
upgrade/rotation policy.

## Migration gates (not started)

1. Design review per module: who can call it, which QSR it custodies, how a
   bounce restores its ledger.
2. `security:check` plus a dedicated Tolk suite per module (the core suite in
   `tolk/tests/quasar-master-core.test.tolk` is the reference shape).
3. A supply-reconciliation test proving `sum(module wallets) + user wallets +
   burned == get_jetton_data().totalSupply` for every scenario.
4. Only then: a testnet deployment of the module, then a signed release decision.

## Non-goals

- No storage migration of the deployed core.
- No new owner or mint control that the current testnet owner does not already
  hold.
- No mainnet claim: mainnet still requires the full contract set plus a signed
  release decision (see `docs/MAINNET_READINESS_CHECKLIST.md`).
