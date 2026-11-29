# Migration snapshot tool

The repository includes a deterministic offline canonicalizer for reviewed migration exports:

```bash
npm run migration:snapshot -- docs/migration/snapshot.example.json /tmp/quasar-migration.snapshot.json
npm run migration:test
```

The tool is intentionally limited. It does not query TON, deploy a contract, publish a claim root, or sign transactions. Its input must come from a separately reviewed raw-chain/indexer export and independently checked getters.

It fail-closes on:

- duplicate record IDs;
- floating-point amounts;
- malformed unsigned base-unit amounts;
- missing exclusion reasons;
- unsupported asset classes;
- declared eligible-total mismatches.

It produces a canonical snapshot hash, per-asset eligible/excluded totals, deterministic leaf hashes and a domain-separated Merkle root. Preserve the input export, output snapshot, tool commit, raw-chain evidence and an independent reconciliation report together. A successful local run is not a claim registry and is not a deployment approval.

## Final evidence gate

The repository also includes a fail-closed release gate:

```bash
npm run migration:release-check -- docs/migration/release-evidence.example.json
```

Replace every placeholder in the example with evidence from the same network and
snapshot. The check requires distinct old/new master identities, matching snapshot
and approved Merkle root, final code/StateInit/ABI hashes, zero reconciliation
residuals for every asset class, and all governance, independent-reproduction,
security-review, testnet-rehearsal and multisig approvals. It prints `GO` only
when all of those conditions are present; otherwise it fails closed.

This gate does not deploy contracts, freeze the legacy system, publish a root,
sign a claim, or broadcast a transaction. Those actions require the approved
operator workflow and real deployment evidence. Until the example is replaced by
actual evidence and the separate claim registry is reviewed and deployed, the
migration remains `NO-GO`.
