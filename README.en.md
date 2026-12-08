# QUASAR

**English** · [Русский](README.md)

**Pre-launch Jetton and DeFi prototype for TON.** The canonical smart contracts are written in **Tolk** and built with a pinned **Acton 1.2.1**. Package version — `3.0.0`.

[![QUASAR CI](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml)
[![QUASAR Tests](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml)
[![QUASAR security depth](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml)
[![TON](https://img.shields.io/badge/blockchain-TON-0098EA)](https://ton.org/)
[![Tolk](https://img.shields.io/badge/contracts-Tolk-2F80ED)](https://docs.ton.org/tolk/overview)
[![Acton](https://img.shields.io/badge/toolchain-Acton%201.2.1-blue)](https://ton-blockchain.github.io/acton/docs/installation)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

> [!WARNING]
> **QUASAR is not deployed to production and publishes no mainnet addresses.** Do not send real funds and do not treat APY, rewards or any projected figure as a promise of return. On TON **testnet** only the compact core `QuasarMasterCore` (`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`) is deployed; the legacy feature set (governance, staking, vesting, referrals, buyback, DeFi in `QuasarMaster`) is **not** part of it. A testnet rehearsal and a signed release decision are mandatory before any deployment.

> [!IMPORTANT]
> The active contract generation is Tolk/Acton only. It is **not** automatically compatible with the older Tact generation: code, storage schema, `StateInit`, addresses and ABI all differ. Old addresses and state must not be treated as compatible without a separate migration plan.

## Contents

- [About](#about)
- [Status and boundaries](#status-and-boundaries)
- [Current testnet status](#current-testnet-status)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Quick start](#quick-start)
- [Commands](#commands)
- [CI and security pipeline](#ci-and-security-pipeline)
- [ABI and compatibility](#abi-and-compatibility)
- [Deployment safety](#deployment-safety)
- [Operational deployment reference](#operational-deployment-reference)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Security and license](#security-and-license)
- [Support the project](#support-the-project)

## About

QUASAR is an engineering prototype of the QSR token and its TON components. The repository contains:

- **Jetton (TEP-74)** — master and wallet with bounce-safe accounting;
- **CPMM pool** QSR/TON — swaps, liquidity, LP positions and deferred payouts;
- **staking, farming, vesting** and referral accounting;
- **admin timelock** — delayed and cancellable admin calls;
- **AI Oracle** — a bounded interface for signed Ed25519 decisions (not an autonomous agent);
- **static web UI** — TON Connect integration, builds without a backend;
- **engineering plumbing** — reproducible builds, ABI snapshots, source-level security checks, fuzzing, coverage and mutation testing.

Prototype capabilities do not imply production readiness. The presence of AI Oracle code does not mean an autonomous agent is enabled, safe or audited. Any on-chain action is a separate security-critical surface.

## Status and boundaries

| Area | Current state |
| --- | --- |
| Contract language | Tolk (Acton 1.2.1) |
| Project version | `3.0.0` (`package.json`, `tolk/Acton.toml`) |
| Toolchain | Acton `1.2.1`, pinned in `tolk/Acton.toml` (`[toolchain]`) |
| Production (mainnet) deployment | No addresses published |
| Testnet deployment | Only `QuasarMasterCore` on TON testnet: [`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`](https://testnet.tonscan.org/address/kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei); separate on-chain deployment of the other contracts is not confirmed |
| Deployment config | [`website/deployment.json`](website/deployment.json) publishes the testnet core only |
| Legacy Tact sources | Removed from the active repository |
| CI deployment / broadcast | No automatic deployment; guarded broadcast is manual-only through the testnet workflows |
| Website (GitHub Pages) | Manual only (`workflow_dispatch`), static files, no transactions |
| Independent audit | The current Tolk 3.0.0 generation has **not** been independently audited |
| Historical audits | Archive of 2026-09/10 reports in `docs/AUDIT_STATUS.md`; refers to the previous code generation |

Build, tests and deployment preflight do **not** sign transactions, do not send messages to the network and do not perform asset migration.

## Current testnet status

The repository publishes a deliberately minimal deployment state:

- `QuasarMasterCore` is the only confirmed testnet deployment;
- `website/deployment.json` contains only its address and is not a registry of calculated addresses;
- `QuasarWallet`, `QuasarDeFi` and `QuasarAdminTimelock` have source, ABI, dry-run and guarded workflow support, but are not considered deployed until a transaction and post-deploy verification exist;
- the full B1–B10 rehearsal remains a human gate described in [`docs/TESTNET_REHEARSAL_RUNBOOK.md`](docs/TESTNET_REHEARSAL_RUNBOOK.md).

Use `npm run testnet:smoke` for read-only core getters. Use
`npm run deployment:modules:dry-run` to calculate module addresses; it never sends
anything to the network.

## Architecture

```mermaid
flowchart LR
    User["User wallet"] --> Wallet["QuasarWallet<br/>Jetton wallet"]
    Wallet <--> Core["QuasarMasterCore<br/>deployed TEP-74 core"]
    Wallet <--> Master["QuasarMaster<br/>Jetton master and accounting"]
    Wallet <--> DeFi["QuasarDeFi<br/>CPMM, LP and farming"]
    Master <--> DeFi
    Timelock["QuasarAdminTimelock<br/>queued admin calls"] -. "allowed targets" .-> Master
    Timelock -. "allowed targets" .-> DeFi
    UI["website/<br/>TON Connect UI"] -. "deployment config" .-> User
```

### Contracts

| Contract | Source | Purpose |
| --- | --- | --- |
| `QuasarMasterCore` | [`tolk/contracts/QuasarMasterCore.tolk`](tolk/contracts/QuasarMasterCore.tolk) | **Deployed on testnet.** Compact TEP-74/TEP-89 core: supply, owner-only mint, burn, wallet discovery, `get_max_supply`. |
| `QuasarMaster` | [`tolk/contracts/QuasarMaster.tolk`](tolk/contracts/QuasarMaster.tolk) | Legacy jetton master: supply, mint/burn, fees, staking, vesting, referrals, governance and AI hooks. Not deployed on testnet. |
| `QuasarWallet` | [`tolk/contracts/QuasarWallet.tolk`](tolk/contracts/QuasarWallet.tolk) | Jetton wallet: TEP-74 transfer/burn/notification paths, bounce-safe accounting. |
| `QuasarDeFi` | [`tolk/contracts/QuasarDeFi.tolk`](tolk/contracts/QuasarDeFi.tolk) | CPMM, swaps, liquidity, LP positions, farming, deferred payouts. |
| `QuasarAdminTimelock` | [`tolk/contracts/QuasarAdminTimelock.tolk`](tolk/contracts/QuasarAdminTimelock.tolk) | Delayed/cancellable admin calls with target and storage validation. |
| Shared records | [`QuasarCommon.tolk`](tolk/contracts/QuasarCommon.tolk), [`QuasarMasterRecords.tolk`](tolk/contracts/QuasarMasterRecords.tolk) | Shared messages, wire layouts and serializable records. |

Exact messages, opcodes, fields and getters are defined by the Tolk sources and the compiler-derived ABI snapshots in [`docs/abi/`](docs/abi/). A feature description is no substitute for checking the actual state, parameters and rejection/bounce paths.

## Repository layout

```text
QUASAR/
├── tolk/                          # Canonical Acton project
│   ├── Acton.toml                 # Manifest: acton = "1.2.1", contracts, build paths
│   ├── contracts/                 # QuasarWallet/Master/DeFi/AdminTimelock + shared records
│   ├── tests/                     # Acton emulator, regression and fuzz suites
│   ├── scripts/                   # local-smoke.tolk, storage-fee.tolk
│   └── build/                     # Generated by `npm run build`, never committed
├── scripts/                       # Build, checks, off-chain tooling
│   ├── sync_acton.py              # Build + atomic artifact publication
│   ├── setup-toolchain.sh         # Installs the pinned Acton
│   ├── security_check.ts          # Source-level security invariants
│   ├── acton_abi.py               # ABI snapshot verification
│   ├── check_dapp_abi.ts          # Website/ABI compatibility
│   ├── ai_oracle.ts               # Off-chain oracle: keygen, sign, smoke
│   ├── migration_snapshot.ts      # Fail-closed snapshot/reconciliation tooling
│   └── ai/, optimization/, autofix/  # Auxiliary and research modules
├── tests/                         # node:test (.ts) and unittest (.py)
├── docs/                          # ABI, proposals, TON docs, AI rules, migration
├── website/                       # Static TON Connect UI and tracked deployment metadata
├── examples/                      # Educational counter and ai-agent-wallet (outside the QUASAR build)
├── integrations/minter-tasks/     # Separate Jetton minter web app
├── assets/                        # Project logo
├── .github/workflows/             # CI, tests, dApp, security depth, Pages, release, testnet deploy
├── AGENTS.md / GROQ.md            # Mandatory rules for AI agents
├── WHITEPAPER.md                  # Technical description of the implementation
├── CHANGELOG.md                   # Change history
└── SECURITY.md                    # Vulnerability disclosure policy
```

`docs/proposals/` is not the source of the active contracts. Draft code from that directory must not be wired into the Acton build without a separate port, compilation, ABI review and regression suite.

### Examples and integrations

`examples/` and `integrations/` live in this repository but are **not** part of the QUASAR build: they are separate Acton/Node projects with their own tests and no connection to QUASAR's ABI, addresses or deployment.

| Directory | What it is | Stack and pins | How it is verified |
| --- | --- | --- | --- |
| `examples/counter/` | Minimal educational Counter contract: owner, counter, `uint32` bounds, rejection paths and unknown messages | Tolk, Acton `1.2.1` (`examples/counter/Acton.toml`), contract `Counter` | `tests/test_counter_example.py`: `acton init --stdlib-only`, `fmt --check`, `build`, `wrapper`, `check`, `test` |
| `examples/ai-agent-wallet/` | Owner-managed agent wallet: assigning, rotating and revoking an agent, strict `seqno`, bounce policy `Only256BitsOfBody`, `SEND_MODE_PAY_FEES_SEPARATELY` | Tolk, Acton `1.2.1`, contract `AgentWallet` | `tests/test_ai_agent_wallet_example.py` — same pipeline |
| `integrations/minter-tasks/` | Separate Jetton minter web app (React 18 + Vite + TON Connect) with a local task planner at `/tasks` | Own `package.json` (`web@0.1.1`), own lockfile, build output in `build/` | `integrations/minter-tasks/scripts/vitest-compat.mjs`; CI caches its lockfile |

Running the examples (Acton required):

```sh
cd examples/counter
acton init --stdlib-only
acton fmt --check
acton build
acton wrapper Counter --output-dir wrappers
acton check
acton test
```

```sh
cd integrations/minter-tasks
npm install
npm start          # Vite dev server
npm run build      # tsc --noEmit + vite build → build/
npm test           # scripts/vitest-compat.mjs
```

Boundaries: the example regressions are marked `skipUnless` and run only where Acton is installed (the contract CI job); without Acton they are skipped, not failed. `integrations/minter-tasks/` is a project derived from `ton-blockchain/minter` with its own MIT license, its own README and its own `TASKS.md`; it is not wired to the QUASAR TON Connect manifest, is not published by this repository's Pages workflow and has no relation to the contracts in `tolk/contracts/`.

## Quick start

### Requirements

| Component | Version | Pinned in |
| --- | --- | --- |
| Node.js | 22 or 24 | `package.json` → `engines`, `.nvmrc` |
| npm | 11 | `package.json` → `packageManager` (`npm@11.6.2`) |
| Python | 3.11+ | Needed by `scripts/*.py`, `tomllib` |
| Ruff | 0.17.6 | `requirements.txt` for `lint:py` |
| Acton CLI | 1.2.1 | `tolk/Acton.toml` → `[toolchain]` |
| Git | any current release | — |

### Install

```sh
git clone https://github.com/Alexkkkkk/QUASAR.git
cd QUASAR
npm ci
python3 -m pip install -r requirements.txt
./scripts/setup-toolchain.sh
npm run build
```

Acton is installed separately — from the [official instructions](https://ton-blockchain.github.io/acton/docs/installation) or with the repository script, which reads the version straight from `tolk/Acton.toml`:

```sh
./scripts/setup-toolchain.sh          # install + init stdlib
./scripts/setup-toolchain.sh --check  # verify the version only
```

`npm ci` installs the JavaScript dependencies but does not install Acton. `npm run acton:init` refreshes only the Acton standard library. The CLI version is pinned in `tolk/Acton.toml`; the command does not rewrite it and does not replace the CLI.

### First run

```sh
npm run lint
npm test
```

## Commands

### Build and contracts

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the Tolk generation, verify it and atomically synchronize artifacts. |
| `npm run lint` | `acton fmt --check`, `acton build`, wrapper generation, `acton check`. |
| `npm run acton:init` | Refresh only the Acton standard library. |
| `npm run wrappers:ts` | Alias for `npm run build` (TypeScript wrappers land in `tolk/build/synchronized/wrappers-ts`). |

### Tests

| Command | Purpose |
| --- | --- |
| `npm test` | Build, source security checks, Node.js (`node:test`) and Python (`unittest`) suites. |
| `npm run test:tolk` | Acton emulator tests. |
| `npm run test:tolk:fuzz` | Reproducible fuzz suite with seed `20261024`. |
| `npm run test:tolk:coverage` | Coverage with the current 50% floor (an engineering gate, not a quality rating). |
| `npm run test:tolk:mutation` | Critical mutation testing for `QuasarMaster`. |
| `npm run test:tolk:gas` / `test:tolk:gas:check` | Write / verify the gas snapshot. |
| `npm run test:tolk:traces` | Save test traces to `tolk/build/synchronized/traces`. |
| `npm run ai:agent:test` | Python unittest discovery across `tests/`. |
| `npm run oracle:test` | AI Oracle Node.js tests. |
| `npm run oracle:signals:test` | Oracle signals tests. |
| `npm run migration:test` | Migration snapshot tooling tests. |

### Security, ABI and deployment

| Command | Purpose |
| --- | --- |
| `npm run security:check` | Source-level invariants for wallet/master/DeFi/timelock plus dApp safety. |
| `npm run abi:verify` | Compare compiler-derived ABI against the snapshots in `docs/abi/`. |
| `npm run abi:check` | Build + `abi:verify` in one command. |
| `npm run abi:dapp` | Check the opcode map and website integration against the ABI. |
| `npm run abi:update` | Rebuild and update ABI snapshots (a deliberate interface change). |
| `npm run deployment:check` | Validate a local deployment artifact if one exists. |
| `npm run deployment:preflight` | Full release preflight: build, security, ABI, hashes, deployment wrappers. |
| `npm run deployment:modules:dry-run` | Calculate one module address without keys, signing or broadcast. |
| `npm run hashes:build` | Rebuild and write `docs/build-hashes.json`. |
| `npm run pins:check` | Verify GitHub Actions pins against `scripts/action_pins.lock.json`. |
| `npx tsc --noEmit` | Type-check the TypeScript scripts and tests. |

### Off-chain and maintenance

| Command | Purpose |
| --- | --- |
| `npm run website` | Serve the static web UI locally (`npx serve website`). |
| `npm run tonconnect:smoke` | Live smoke test of the TON Connect manifest/Pages. |
| `npm run oracle:keygen` / `oracle:sign` / `oracle:smoke` | Ed25519 key, decision signature, smoke check. |
| `npm run testnet:smoke` | Read-only getters for the published `QuasarMasterCore`. |
| `npm run testnet:dry-run:all` | Offline StateInit dry-run for the core and modules. |
| `npm run rehearsal:dry-run` | Stage A: full no-key rehearsal without broadcast. |
| `npm run migration:snapshot` | Snapshot and reconciliation for a state transition. |
| `npm run ton:docs:sync` / `ton:docs:check` | Synchronize and verify the local TON Docs copies. |

### Recommended full local gate

```sh
npm run lint
npm test
npm run test:tolk:fuzz
npm run test:tolk:coverage
npm run test:tolk:mutation
npx tsc --noEmit
npm run abi:verify
npm run abi:dapp
npm run pins:check
python3 scripts/sync_acton.py --check
```

`python3 scripts/sync_acton.py --check` is read-only and verifies the integrity of an already built generation — run it after `npm run build`. Coverage and mutation testing measure test quality; they do not replace a threat model, code review or formal review.

## CI and security pipeline

Every PR to `main` goes through independent layers:

| Workflow / job | What it checks |
| --- | --- |
| `QUASAR CI / validate` | Formatting, build, artifacts, contracts, ABI, dApp map, TypeScript, dependency audit (reusable `_checks.yml`). |
| `QUASAR CI / review` | Tolk-only invariants: presence of `tolk/Acton.toml`, `tolk/contracts`, absence of legacy contract/parity surface. |
| `QUASAR Tests / Tests (contracts)` | Acton build, `security:check`, Node.js and Python suites. |
| `QUASAR Tests / Tests (dapp)` | dApp unit tests and production build. |
| `QUASAR Tests / Tests (python)` | Python test matrix. |
| `QUASAR dApp CI` | Separate dApp check and secret scan. |
| `CodeQL` | Static analysis for JavaScript/TypeScript and Python. |
| `QUASAR security depth` | Seeded fuzzing, 50% coverage floor, critical mutation testing of Master, downloadable reports. |
| `Release` | On a `v*` tag: re-runs `npm test`, ABI/pins, publishes build hashes and artifacts. |
| `QUASAR Website Pages Deploy` | `workflow_dispatch` only: publishes the static `website/` to GitHub Pages and smoke-tests metadata/manifest. |

Workflow files:

- [`ci.yml`](.github/workflows/ci.yml) — required `review` and `validate`;
- [`_checks.yml`](.github/workflows/_checks.yml) — shared validation job;
- [`tests.yml`](.github/workflows/tests.yml) — `contracts` / `dapp` / `python` matrix;
- [`dapp-ci.yml`](.github/workflows/dapp-ci.yml) — separate dApp check;
- [`security-depth.yml`](.github/workflows/security-depth.yml) — deep security gates;
- [`pages-deploy.yml`](.github/workflows/pages-deploy.yml) — manual static publication;
- [`deploy-testnet.yml`](.github/workflows/deploy-testnet.yml) — manual core testnet deploy/preflight with a guarded broadcast;
- [`deploy-modules-testnet.yml`](.github/workflows/deploy-modules-testnet.yml) — separate guarded broadcast for `QuasarWallet`, `QuasarDeFi` and `QuasarAdminTimelock`; `QuasarMasterCore` is never redeployed here;
- [`release.yml`](.github/workflows/release.yml) — release verification and publication;
- [`ton-docs-sync.yml`](.github/workflows/ton-docs-sync.yml) — TON Docs synchronization.

Ordinary CI does not deploy contracts, sign transactions or perform on-chain operations. Guarded deployment workflows are separate and manual-only. The Pages workflow publishes static files only.

## ABI and compatibility

The ABI snapshots in [`docs/abi/`](docs/abi/) pin the external interface: incoming messages, 32-bit opcodes, field order and types, getter arguments and results, method IDs (schema 3). The build pipeline generates wrappers and artifacts only after a successful compilation.

A passing ABI check or matching build hashes do **not** prove:

- storage compatibility;
- matching addresses and `StateInit`;
- behavioural equivalence of every branch;
- correctness of asset migration;
- mainnet readiness.

Any change to authorization, token accounting, wire format, bounce paths, storage or upgrade logic must come with targeted tests and a separate risk review.

## Deployment safety

The only published address is the testnet deployment of `QuasarMasterCore`:

```text
Network: TON testnet
QuasarMasterCore:
kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei
Deployed (first on-chain tx): 2026-12-06T09:15:24Z
Deploy transaction: lt 114420482000003 / zcobwoKetLeDPadSJmsKxvv89+XKZ0Adoq5tDJUN+Yo=
State: active, balance 1.394 TON
totalSupply: 2000000000 (= 2 QSR, decimals 9), mintable = true
```

No mainnet addresses exist. `website/deployment.json` contains only this testnet core, so the web UI runs against testnet and must **not** be treated as connected to production contracts. On-chain check of that address (`testnet.toncenter.com`, `runGetMethod`):

| Getter | Result |
| --- | --- |
| `get_jetton_data` | `totalSupply = 2000000000` (= 2 QSR at 9 decimals), `mintable = true`, deployment owner as admin, TEP-64 content URL, wallet code cell |
| `get_wallet_address(owner)` | deterministic `QuasarWallet` address derived from `StateInit` |
| `get_max_supply` | `1000000000000000000` (= `QUASAR_MAX_SUPPLY`) |

Testnet broadcast stays manual: only `workflow_dispatch` on [`deploy-testnet.yml`](.github/workflows/deploy-testnet.yml) with `broadcast=true`, and only when all of the following hold:

1. the required GitHub Environment `testnet` with its branch policy (`main`, `ai/testnet-broadcast`);
2. an explicit `owner_address` input;
3. the dispatching branch is in the in-workflow `BROADCAST_BRANCH_ALLOWLIST`;
4. the deployer balance is at least `min_deployer_balance_ton` (fail-closed check in `scripts/check_deployer_balance.py`);
5. `WALLET_MNEMONIC` comes from the Environment secret only and never reaches `wallets.toml`, logs or `.env`.

Any testnet/mainnet deployment requires:

1. a clean reproducible build of a specific release commit;
2. ABI, wrapper and code-hash review;
3. a testnet rehearsal of success, rejection and bounce paths;
4. a separate migration/state-transition plan ([`docs/CORE_VS_LEGACY_MIGRATION.md`](docs/CORE_VS_LEGACY_MIGRATION.md));
5. verification of admin, guardian, treasury and oracle keys;
6. a signed release decision.

```sh
npm run deployment:preflight
```

The command does not sign and does not send transactions. Never keep seed phrases, private keys, `.env`, real deployment state or user secrets in the repository — the relevant paths are listed in `.gitignore`.

The three modules that are not yet confirmed on-chain use a separate Actions
workflow: [`deploy-modules-testnet.yml`](.github/workflows/deploy-modules-testnet.yml).
It calculates module addresses in dry-run first, and with explicit
`broadcast=true` deploys only `QuasarWallet`, `QuasarDeFi` and
`QuasarAdminTimelock` behind the `testnet` environment. It then verifies the
accounts with `scripts/report_module_deployment.py`. Addresses are not added to
`website/deployment.json` until a transaction and post-deploy verification succeed.

## Operational deployment reference

The repository contains a reproducible Docker image for building Tolk contracts
and running deployment preflight. The image **does not sign transactions** and
contains no wallet keys. For the complete procedure, use
[`docs/testnet-deployment.md`](docs/testnet-deployment.md) and
[`docs/TESTNET_DEPLOY_CHECKLIST.md`](docs/TESTNET_DEPLOY_CHECKLIST.md).

`QuasarMasterCore` is already active on TON testnet at
`kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei`. The core workflow is a
manual guarded path. The module workflow calculates and, only with explicit
approval, deploys `QuasarWallet`, `QuasarDeFi` and `QuasarAdminTimelock` without
redeploying the core. Never add a calculated address to `website/deployment.json`
until the transaction and post-deploy verification are complete.

## Documentation

**Core**

- [`WHITEPAPER.md`](WHITEPAPER.md) — technical description of the implementation;
- [`CHANGELOG.md`](CHANGELOG.md) — change history;
- [`tolk/README.md`](tolk/README.md) — Acton/Tolk build pipeline details;
- [`docs/abi/README.md`](docs/abi/README.md) — ABI snapshot format.

**Release and operations**

- [`docs/MAINNET_READINESS_CHECKLIST.md`](docs/MAINNET_READINESS_CHECKLIST.md) — release/mainnet checklist;
- [`docs/TESTNET_DEPLOY_CHECKLIST.md`](docs/TESTNET_DEPLOY_CHECKLIST.md) — testnet rehearsal;
- [`docs/TESTNET_REHEARSAL_RUNBOOK.md`](docs/TESTNET_REHEARSAL_RUNBOOK.md) — Stage A/B and B1–B10 scenarios;
- [`docs/RELEASE_GATES_STATUS.md`](docs/RELEASE_GATES_STATUS.md) — repository and human-gate status;
- [`docs/TESTNET_SMOKE_RUNBOOK.md`](docs/TESTNET_SMOKE_RUNBOOK.md) — smoke runbook;
- [`docs/STATE_MIGRATION_PLAN.md`](docs/STATE_MIGRATION_PLAN.md) — snapshot, claim, reconciliation, rollback, go/no-go;
- [`docs/MIGRATION_SNAPSHOT_TOOL.md`](docs/MIGRATION_SNAPSHOT_TOOL.md) — fail-closed snapshot/Merkle tooling;
- [`docs/MULTISIG_HANDOFF_RUNBOOK.md`](docs/MULTISIG_HANDOFF_RUNBOOK.md) — multisig handoff;
- [`docs/STATIC_DAPP_RELEASE.md`](docs/STATIC_DAPP_RELEASE.md) — static dApp publication.

**Standards and conformance**

- [`docs/TON_CONFORMANCE_MATRIX.md`](docs/TON_CONFORMANCE_MATRIX.md) — TON standards and conformance checks;
- [`docs/TON_DOCS_SYNC.md`](docs/TON_DOCS_SYNC.md) — TON Docs synchronization mechanism;
- [`docs/OFFCHAIN_INTEGRATIONS.md`](docs/OFFCHAIN_INTEGRATIONS.md) — off-chain adapters (Toncenter, TEP-64);
- [`docs/SECURITY_TECHNICAL_SPECIFICATION.md`](docs/SECURITY_TECHNICAL_SPECIFICATION.md) — technical security specification.

**For AI agents and automation**

- [`AGENTS.md`](AGENTS.md) — rules for automated agents (takes precedence over issues);
- [`GROQ.md`](GROQ.md) — constraints for coding agents;
- [`docs/ai/`](docs/ai/) — issue agents, rulesets, the shared knowledge base in `docs/ai/knowledge/`;
- [`docs/AUTOFIX.md`](docs/AUTOFIX.md) — autofix pipeline.

**Archive**

- [`docs/AUDIT_STATUS.md`](docs/AUDIT_STATUS.md) — historical audits from the Tact era (not an audit of 3.0.0);
- [`docs/proposals/`](docs/proposals/) — drafts and reference material: [`README_SECURITY_REFERENCE_DRAFT.md`](docs/proposals/README_SECURITY_REFERENCE_DRAFT.md), [`QUASAR_MASTER_TOLK_1_4_SINGLE_FILE_DRAFT.tolk`](docs/proposals/QUASAR_MASTER_TOLK_1_4_SINGLE_FILE_DRAFT.tolk), [`QUASAR_MASTER_TOLK_1_4_ACTON_TEST_SYNTHESIS.md`](docs/proposals/QUASAR_MASTER_TOLK_1_4_ACTON_TEST_SYNTHESIS.md).

Material under `docs/proposals/` is useful for reviewing ideas and threat models, but it is not an active source generation. References to Tolk 1.4, unconfirmed `mutate` syntax or alternative Acton manifest settings are not supported by the current toolchain without a separate compilation and migration review.

## Contributing

Before a PR:

1. change the canonical Tolk sources, not generated artifacts;
2. add a regression test for the new behaviour and its rejection paths;
3. run the full local gate from this README;
4. verify ABI snapshots (`npm run abi:verify`) and the dApp opcode map (`npm run abi:dapp`);
5. describe storage, authorization, bounce and deployment implications;
6. do not add deployment, signing or broadcast automation without a separate decision.

Details: [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md). Editor/LSP setup, local Acton state and machine-local files are covered in [`docs/ACTON_DEV_WORKSPACE.md`](docs/ACTON_DEV_WORKSPACE.md).

## Security and license

The project is distributed under the [MIT License](LICENSE) (© 2026 QUASAR).

The vulnerability disclosure policy is in [`SECURITY.md`](SECURITY.md): a private report to `security@quasar-ton.dev` or the private GitHub security channel. Do not publish a working exploit, seed phrases, private keys or any other secret in public issues and pull requests.

## Support the project

Development, testing, documentation and maintenance are funded by voluntary donations in **TON**:

```text
UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv
```

- [Open in a TON wallet](ton://transfer/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv?text=Project%20support)
- [Verify the address in TON Viewer](https://tonviewer.com/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv)

[![Support the project](https://raw.githubusercontent.com/Alexkkkkk/mount-file/main/docs/assets/project-donation-ad.png)](https://github.com/Alexkkkkk/mount-file/blob/main/docs/donation-campaign.md)

Donations are voluntary and grant no rights to tokens, revenue or governance. Check the address and the network before sending. Never share a seed phrase, private key or confirmation code.
