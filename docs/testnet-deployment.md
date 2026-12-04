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

The GitHub Actions workflow `.github/workflows/deploy-testnet.yml` is intentionally dry-run-only. It has read-only repository permissions and does not receive wallet or API secrets.

## Explicit testnet broadcast

Broadcasting requires a dedicated Acton wallet profile named `quasar-testnet-deployer`, configured locally in Acton's supported `tolk/wallets.toml` or global wallet configuration. Keep that configuration out of Git. Fund the wallet with testnet TON and review the owner, deployer, and Master addresses printed by a dry-run before continuing. For a broadcast, `OWNER_ADDRESS` must identify this same wallet; the script rejects a mismatch.

```sh
NETWORK=testnet OWNER_ADDRESS='0:<64-hex-address>' STATEINIT_TIME=1790000000 npm run deployment:dry-run
NETWORK=testnet OWNER_ADDRESS='0:<same-address>' STATEINIT_TIME=1790000000 DRY_RUN=0 BROADCAST=1 npm run deployment:run
```

The second command is the only documented broadcast entry point. It adds `acton script --net testnet`; the Tolk script also requires the broadcast flag and refuses to run through the local emulator in broadcast mode. If `OWNER_ADDRESS` is supplied during broadcast, it must match the configured deployer wallet. Use the same `STATEINIT_TIME` and `METADATA_URL` values that were reviewed in the dry-run; otherwise the address changes. The script aborts if the computed Master address already has account state, to avoid accidentally sending a second deployment message to an occupied address.

Use a freshly rotated testnet wallet if any seed phrase or private key has ever been pasted into chat, an issue, a commit, a CI log, or another shared surface. Never commit or paste wallet material or GitHub tokens; use local Acton wallet configuration for signing. The deployment workflow in GitHub remains non-broadcasting by design.
