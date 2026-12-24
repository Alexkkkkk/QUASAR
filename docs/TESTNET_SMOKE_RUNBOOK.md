# QUASAR Tolk testnet rehearsal runbook

The repository provides a **read-only** smoke verifier for the deployed
`QuasarMasterCore`. It calls the testnet JSON-RPC getters and never signs,
sends, or broadcasts a transaction. The former Tact wrapper-based procedure is
historical material and cannot validate the new StateInit, storage or address
space.

## Read-only deployed-core verification

From a clean checkout, run:

```sh
npm ci
npm run testnet:smoke
```

The command reads `website/deployment.json` and verifies:

- `get_jetton_data` returns a non-negative supply that does not exceed
  `get_max_supply`, plus mintability and the documented owner. Both supply
  getters and `EXPECTED_TESTNET_TOTAL_SUPPLY` use the raw Jetton amount in the
  smallest token units, not the human-readable QSR amount. With the published
  `decimals: 9`, 1 QSR is 1,000,000,000 raw units; for example, 2 QSR is
  `2000000000`. Set `EXPECTED_TESTNET_TOTAL_SUPPLY` only when a rehearsal needs
  an exact on-chain invariant, and calculate it using the token decimals.
- `get_max_supply` is positive and matches the deployed core contract;
- `get_wallet_address(owner)` returns a valid workchain-0 wallet address.

The endpoint can be overridden with `TESTNET_RPC_URL`, and the address or owner
can be overridden with `TESTNET_MASTER_ADDRESS` and `TESTNET_OWNER_ADDRESS`.

`website/deployment.json` stores `totalSupply` as a human-readable token amount;
it is deployment metadata, not the raw integer expected by the smoke verifier
and not a live supply assertion. Do not copy its value directly into
`EXPECTED_TESTNET_TOTAL_SUPPLY`.

This verifier is deliberately read-only. A real mint requires a separately
approved disposable testnet wallet and an explicit broadcast workflow run; it
must not be added to the ordinary CI gate.

По текущему сообщению владельца проекта, прежних deployment QUASAR не было.
Поэтому первый disposable testnet запуск — свежий Tolk bootstrap, а не перенос
старого on-chain состояния. Следуйте [`TESTNET_BOOTSTRAP_PLAN.md`](TESTNET_BOOTSTRAP_PLAN.md);
не создавайте фиктивный старый snapshot или migration root. Если есть
внешние/off-chain обязательства, остановитесь и сначала утвердите отдельный
migration scope.

Before an externally approved testnet rehearsal, complete the reproducible build
gates in `docs/TESTNET_DEPLOY_CHECKLIST.md` and provide a reviewed adapter for
all StateInit builders, message encoders and getter decoders. The rehearsal must
use a disposable testnet wallet and exercise deploy reserve handling, TEP-74 and
TEP-89 vectors, authorization failures, liquidity paths, pending payout bounces
and Timelock queue/execute/cancel paths.

A rehearsal record must include the exact git commit, Acton version, generated
BoC/ABI hashes, testnet transaction hashes, generated addresses and a
reconciliation report. The current deployed-core getter record is documented
in `docs/CORE_VS_LEGACY_MIGRATION.md`; a mint rehearsal record must not be
claimed until its transaction hash and wallet state are independently checked.
