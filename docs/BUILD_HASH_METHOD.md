# Reproducing TON code hashes

This document distinguishes three values that the repository previously referred to loosely as a code hash. They are not interchangeable.

| Value | What is hashed | Purpose |
|---|---|---|
| `docs/build-hashes.json` `sha256` | The exact bytes of each local ABI JSON or BOC file | Integrity check for the build artifact as serialized on disk |
| `cellRepresentationHash` | The TON representation of the root code cell, computed by `Cell.hash()` | Compare compiled code with the code cell returned by a TON account API |
| B10 `code_hash` | SHA-256 of the base64-decoded account-code BOC bytes | Stable fingerprint to detect changes between B10 snapshots; it is not the TON cell representation hash |

A BOC file SHA-256 can change when the same cell is serialized differently. The TON cell representation hash is derived from the cell representation and is the value to compare with an on-chain code-cell hash.

## Rebuild and inspect local artifacts

Use the pinned toolchain from a clean checkout:

```sh
npm ci
./scripts/setup-toolchain.sh
npm run build
```

The generated code BOCs are under `tolk/build/synchronized/boc/`. The code-hash utility prints both the exact BOC-byte digest and the root cell representation hash:

```sh
node scripts/ton_code_hash.mjs tolk/build/synchronized/boc/QuasarWallet.boc
```

Repeat for `QuasarMasterCore.boc`, `QuasarDeFi.boc`, and `QuasarAdminTimelock.boc` when those artifacts are part of the release under review. Do not substitute a BOC for a different contract generation or deployment.

To reproduce the BOC-byte digests recorded in `docs/build-hashes.json`, regenerate the build hash manifest and review the resulting diff:

```sh
npm run hashes:build
```

That command records SHA-256 of the serialized BOC file. It does not calculate TON cell representation hashes.

## Compare against a read-only TON Center response

Save a TON Center v3 `addressInformation` JSON response for the exact testnet address, then run:

```sh
node scripts/ton_code_hash.mjs --toncenter-json /tmp/address-information.json
```

The utility reads `result.code` (or top-level `code`), decodes it as a BOC, requires exactly one root cell, and prints both hashes. Compare `cellRepresentationHash` with the local artifact's `cellRepresentationHash`. Record the network, address, observation time, local release commit, artifact path, both outputs, and API response provenance in the release evidence. Keep API keys out of the response file and evidence.

This operation is read-only. It does not sign, submit, or broadcast a message.

## How to interpret B10

`scripts/b10_reconciliation.py` intentionally hashes the decoded BOC bytes for its `code_hash` snapshot field. That value is useful for detecting a code-BOC change between the pre-run and post-run snapshots. It must not be compared directly with `cellRepresentationHash` or described as the TON representation hash.

The current rehearsal evidence records a historical match between on-chain code and pinned artifacts but does not include the raw account-code BOCs or per-contract comparison outputs. Reproduce and attach those outputs before treating the comparison as independently verifiable. A local build, ABI match, or B10 snapshot fingerprint does not replace that check.
