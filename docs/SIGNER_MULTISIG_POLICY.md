# QUASAR — Signer & Multisig Policy

Status: **policy adopted in-repo; signer set and on-chain multisig confirmation remain HUMAN-required.**
Date: 2026-12-08. Scope: Tolk generation (Acton 1.2.1) contracts and release tooling.

> **Enforcement status: NOT ENFORCED IN CONTRACTS (F-6.1).** No threshold logic
> (`multisig` / `threshold` / `signature` over a signer set) exists in
> `tolk/contracts/`. Each role slot holds **one address**. The thresholds in §1
> therefore bind only if that address is an external multisig wallet. The
> architecture decision is **recorded as (b) `NOT_ENFORCED`** (2026-12-12) —
> the policy is **not executed by the contracts**, exactly as this paragraph
> states; path (a) remains the owner's target and requires real N-of-M wallets.
> Tracked in
> [`gate6/signer-enforcement.json`](gate6/signer-enforcement.json) and
> [`GATE6_ROLE_MATRIX.md`](GATE6_ROLE_MATRIX.md) §2.1. The decision is recorded,
> but this document must still be read as a **requirement on the type of the
> address in the slot**, not as a property of the deployed code. Gate 6 is not
> closed by the decision or by any deployment alone.

This document fixes the *rules* for key custody and signing authority. It does not
create keys, does not name custodians, and does not confirm any on-chain multisig.
Those steps are release gates owned by humans (see
[`MAINNET_READINESS_CHECKLIST.md`](MAINNET_READINESS_CHECKLIST.md) §3–4).

## 1. Roles and required signer policy

| Role | On-chain powers (target) | Required policy | Minimum confirmation before launch |
|---|---|---|---|
| Owner / Admin | parameter changes, new ops, timelock scheduling | **3-of-5 multisig**; every admin call scheduled through `QuasarAdminTimelock` (delay ≥ 259200 s / 72 h, verified via `get_min_delay()`) | multisig address verified on-chain; delay getter matches policy |
| Emergency guardian | pause / abort, emergency cancel only | **2-of-3 multisig**, separate key set from owner/admin; no mint, no withdrawal | distinct custody attestation; emergency drill log |
| Treasury | fee/liquidity destination only | **2-of-3 multisig**, independent of owner and guardian; receives, never signs admin calls | distinct custody attestation |
| AI oracle | signal frames only, bounded impact | **1 signer + scheduled rotation (≤ 90 days) + rate/impact caps in-contract**; no admin rights | cap values reviewed in source; rotation runbook rehearsed |
| Testnet deployer | disposable wallets only | single-key allowed; **never** holds mainnet funds; mnemonic lives outside the repo (secret manager) | wallet address recorded in rehearsal evidence, then retired |

## 2. Hard rules (no exceptions)

1. **No private key material in the repository** — not in code, docs, `.env`,
   `wallets.toml`, logs, or CI. CI receives only `WALLET_MNEMONIC` for the
   *testnet* deployer via GitHub Environment secret (existing pattern in
   `deploy-testnet.yml`).
2. **Separation of duties**: no key set may serve two roles. Owner/admin,
   guardian and treasury multisig sets must not share a single signer.
3. **Admin calls are never direct**: every privileged mutation goes through the
   timelock queue → delay → execute path. Direct admin sends are treated as an
   incident.
4. **Broadcast is human-gated**: CI may compute, verify and dry-run. Any
   `broadcast=true` dispatch requires (a) a governance decision record, (b) the
   environment gate, and (c) the branch allowlist — all already enforced in
   `.github/workflows/deploy-testnet.yml`.
5. **Rotation & revocation**: every role documents a rotation procedure and a
   revocation path that works without cooperation of the rotated key (guardian
   cancel + timelock re-schedule). Rotation is rehearsed on testnet before
   mainnet.
6. **Evidence**: every signer-policy confirmation produces a record in the
   release evidence pack (`docs/RELEASE_EVIDENCE_TEMPLATE.md`) — addresses,
   threshold, tx hashes of the multisig deployment, custodian initials (no keys).

## 3. Custody recording (off-repository)

Custodianship is recorded in an access-controlled register kept by the project
owner (password manager / HSM inventory), containing per key: role, custodian,
device type, creation date, last rotation, recovery path. The repository stores
only public addresses and thresholds.

## 4. Incident handling

Suspected key compromise → guardian multisig pauses affected paths →
owner/admin multisig re-schedules role change through timelock → affected key
rotated → incident entry appended to the release evidence pack. Timelock delay
is the containment window; guardian cancel is the kill switch.

## 5. Verification checklist before launch (human)

- [x] F-6.1 decision recorded: **(b) policy marked not-enforced** — the policy is
  **not enforced by the deployed contracts**; no threshold logic exists in
  `tolk/contracts/`, so §1 thresholds are a requirement on the *type* of the
  address in the slot. See `docs/gate6/signer-enforcement.json` (decision
  `NOT_ENFORCED`, 2026-12-12).
- [ ] **[only under path (a)]** Owner/admin multisig deployed on-chain, threshold
  matches this policy. Not executed today — no multisig wallet exists.
- [ ] **[only under path (a)]** Guardian multisig deployed, distinct custody, pause
  drill executed on testnet. Not executed today — no multisig wallet exists.
- [ ] **[only under path (a)]** Treasury multisig deployed, receives-only behavior
  verified. Not executed today — no multisig wallet exists.
- [ ] Oracle key caps verified in source; rotation date recorded.
- [ ] `get_min_delay()` ≥ 259200 s on the deployed master.
- [ ] All of the above recorded in the release evidence pack.
