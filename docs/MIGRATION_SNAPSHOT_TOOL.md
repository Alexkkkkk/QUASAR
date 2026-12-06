# Migration snapshot tool

The repository includes a deterministic offline canonicalizer for reviewed migration exports. It consumes a prepared JSON file; it does not query TON or establish that the source export is complete or correct.

```bash
npm run migration:snapshot -- docs/migration/snapshot.example.json /tmp/quasar-migration.snapshot.json
npm run migration:test
```

`docs/migration/snapshot.example.json` is a synthetic, non-deployment fixture and can be used to smoke-test the offline CLI.

The input must identify `mainnet` or `testnet`, the old TON master, a finalized block identifier and canonical UTC timestamp (`YYYY-MM-DDTHH:mm:ss.sssZ`). Every record needs a unique ID, supported asset class, valid TON beneficiary, unsigned integer amount in base units, status and source reference. Excluded records require an explicit reason. The `declaredTotals` field must contain an independently observed eligible total for every asset class represented by records; the exporter compares those totals with the records. Floating-point values, duplicate IDs, malformed addresses or timestamps, unknown fields, placeholder values, missing class totals and inconsistent totals fail closed.

Example input shape (synthetic fixture only; these values are not deployment data):

```json
{
  "network": "testnet",
  "oldMaster": "0:0000000000000000000000000000000000000000000000000000000000000000",
  "snapshotBlock": "example-finalized-block-id",
  "snapshotTimestamp": "2026-10-25T00:00:00.000Z",
  "records": [
    {
      "id": "holder:example",
      "assetClass": "qsr",
      "beneficiary": "0:1111111111111111111111111111111111111111111111111111111111111111",
      "amount": "1000000000",
      "status": "eligible",
      "source": "synthetic-fixture:record-1"
    }
  ],
  "declaredTotals": { "qsr": "1000000000" }
}
```

Schema version 3 uses the `QUASAR-MIGRATION-V3` domain. Record order and object keys are canonicalized deterministically using locale-independent key ordering. Master and beneficiary addresses are normalized to raw `workchain:hex` form before hashing. Every Merkle leaf commits to the network, old master, finalized snapshot block and timestamp as well as its record, so a proof cannot be replayed for a different migration identity. The output contains the full normalized records, per-class eligible/excluded totals, a snapshot hash, deterministic leaf hashes, a domain-separated Merkle root, and a proof path for every record. Proofs can be checked with `verifyMerkleProof(leaf.hash, leaf.proof, snapshot.merkleRoot)`. Inclusion in a Merkle root does not establish source completeness, entitlement, or truthful raw-chain evidence.

Preserve the original export, normalized output, exact tool commit, raw-chain evidence and an independent reconciliation report together. The tools do not query TON, authenticate data providers, implement the claim registry, publish a root, sign messages, or send transactions. A successful local run is not a claim registry or deployment approval.

## Final evidence gate

The offline release gate revalidates the entire snapshot against its records before checking reconciliation:

```bash
npm run migration:release-check -- docs/migration/release-evidence.json
```

The [example evidence file](migration/release-evidence.example.json) is a non-runnable template. The check recomputes and compares the snapshot hash, normalized header, per-class totals, leaf hashes, inclusion proofs and Merkle root. It also requires matching old deployment identity/block, a distinct new master, final code/StateInit/ABI hashes and full release commit, zero reconciliation residuals for every class, and all five approval keys (`governance`, `independentSnapshot`, `securityReview`, `testnetRehearsal`, `multisigGo`) set to `true`. Missing approvals fail closed.

The approval booleans are declarations in the evidence file. The checker does not authenticate signers or signatures, inspect audit reports, prove governance authority, or validate live on-chain state. A mechanical `GO` is not a deployment approval and is not a finding that migration is safe. Independent snapshot reproduction, qualified security review, governance/signers, testnet rehearsal, reconciliation and monitoring remain separate gates. Until the actual evidence is independently reviewed and the migration registry is implemented and reviewed, the migration remains `NO-GO`.
