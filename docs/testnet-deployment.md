# QUASAR testnet deployment

This path constructs the Master `StateInit` with the repository's pinned Tolk/Acton toolchain. It does not use the incomplete third-party TypeScript storage serializers to build contract data.

## Verify only

```sh
npm ci --no-audit --no-fund
./scripts/setup-toolchain.sh
npm run deployment:preflight
npm run test:tolk
npm run deployment:dry-run
```

The dry-run defaults to `NETWORK=testnet`, calculates the Master address locally, and does not open a real wallet, sign, call the network, or broadcast. `METADATA_URL` defaults to the repository's published `website/metadata.json`; it can be overridden with a public HTTPS URL. Set `OWNER_ADDRESS` to the public owner address to calculate the exact address for that owner without loading a wallet key; otherwise the script uses a deterministic local test wallet. `STATEINIT_TIME` can be set to a Unix timestamp to reproduce the same address later; otherwise the script uses the current Tolk clock. In the GitHub workflow, all three values are optional dispatch inputs.

The ordinary verification path is dry-run-only. `.github/workflows/deploy-testnet.yml`
supports a separately guarded manual core broadcast, while
`.github/workflows/deploy-modules-testnet.yml` handles only the three non-core
modules. Both workflows require explicit dispatch inputs and the `testnet`
environment; neither performs an automatic deployment.

## Existing Core modules: wallet, DeFi and AdminTimelock

The module runner adds isolated `wallet`, `defi` and `timelock` targets. All three default to local dry-run and require `NETWORK=testnet`; the runner rejects mainnet. Build artifacts must first be generated with `npm run build`.

`QuasarWallet` is not one global contract. It is a deterministic wallet for a particular `(owner, Core master)` pair. The wallet target computes the exact StateInit address using the same wallet code and constructor data as `QuasarMasterCore.get_wallet_address`, then can initialize only that owner's empty wallet. It does not mint tokens or alter Core supply. The deployment message funds that wallet with 1 testnet TON, which remains in the wallet account.

`QuasarDeFi` is deployed with the selected owner and the existing Core address as `QSR_MASTER_ADDRESS`. `STATEINIT_TIME` is required so the farm's time-dependent constructor fields stay identical between dry-run and broadcast. Its one-year farm time window is set from that timestamp; farm rewards are not funded and the farm remains disabled.

`QuasarAdminTimelock` is deployed only after the intended Core and DeFi addresses are known. It requires `ADMIN_ADDRESS`, `MASTER_ADDRESS`, and `DEFI_ADDRESS`; `MIN_DELAY` defaults to 259200 seconds and cannot be less than 72 hours. The script does not change any Core/DeFi admin, owner or guardian keys.

Example read-only address calculations (replace the example addresses with public testnet addresses):

```sh
NETWORK=testnet MODULE=wallet OWNER_ADDRESS='0:<owner-hash>' QSR_MASTER_ADDRESS='0:<core-hash>' npm run deployment:modules:dry-run
NETWORK=testnet MODULE=defi OWNER_ADDRESS='0:<owner-hash>' QSR_MASTER_ADDRESS='0:<core-hash>' STATEINIT_TIME=1790000000 npm run deployment:modules:dry-run
NETWORK=testnet MODULE=timelock ADMIN_ADDRESS='0:<admin-hash>' MASTER_ADDRESS='0:<core-hash>' DEFI_ADDRESS='0:<defi-address-from-dry-run>' MIN_DELAY=259200 npm run deployment:modules:dry-run
```

After review, each target has a separate explicit broadcast entry point. It requires `BROADCAST=1`, `DRY_RUN=0`, the public `DEPLOYER_ADDRESS`, and the local Acton profile `quasar-testnet-deployer`; the wallet key remains outside the repository. Each target refuses an already initialized address and sends 1 testnet TON. DeFi and AdminTimelock send their `Deploy` acknowledgement; the deterministic user wallet is activated with an empty-body top-up. These scripts do not add liquidity, mint tokens, fund rewards, execute governance calls or perform a full testnet rehearsal. Do not publish the calculated addresses as deployed until a transaction and post-deploy getters have been independently verified.

## Explicit testnet broadcast

Broadcasting requires a dedicated Acton wallet profile named `quasar-testnet-deployer`, configured locally in Acton's supported `tolk/wallets.toml` or global wallet configuration. Keep that configuration out of Git. Fund the wallet with testnet TON and review the address printed by a dry-run before continuing.

```sh
NETWORK=testnet OWNER_ADDRESS='0:<64-hex-address>' STATEINIT_TIME=1790000000 npm run deployment:dry-run
NETWORK=testnet OWNER_ADDRESS='0:<same-address>' STATEINIT_TIME=1790000000 DRY_RUN=0 BROADCAST=1 npm run deployment:run
```

The second command is the only broadcast entry point. It adds `acton script --net testnet`; the Tolk script also requires the broadcast flag and refuses to run through the local emulator in broadcast mode. If `OWNER_ADDRESS` is supplied during broadcast, it must match the configured deployer wallet. Use the same `STATEINIT_TIME` and `METADATA_URL` values that were reviewed in the dry-run; otherwise the address changes. The script aborts if the computed Master address already has account state, to avoid accidentally sending a second deployment message to an occupied address.

Use a freshly rotated testnet wallet if any seed phrase or private key has ever been pasted into chat, an issue, a commit, a CI log, or another shared surface. Never commit or paste wallet material or GitHub tokens; use local Acton wallet configuration for signing. The deployment workflow in GitHub remains non-broadcasting by design.
