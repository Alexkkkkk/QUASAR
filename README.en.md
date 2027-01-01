# QUASAR

[Русский](README.md) · **English**

**Pre-launch Jetton and DeFi prototype for TON.** The canonical smart contracts are written in Tolk and built with pinned Acton `1.2.1`. Project version: `3.0.0`.

[![QUASAR CI](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/ci.yml)
[![QUASAR Tests](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/tests.yml)
[![QUASAR security depth](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml/badge.svg?branch=main)](https://github.com/Alexkkkkk/QUASAR/actions/workflows/security-depth.yml)
[![TON](https://img.shields.io/badge/blockchain-TON-0098EA)](https://ton.org/)
[![Tolk](https://img.shields.io/badge/contracts-Tolk-2F80ED)](https://docs.ton.org/tolk/overview)
[![Acton](https://img.shields.io/badge/toolchain-Acton%201.2.1-blue)](https://ton-blockchain.github.io/acton/docs/installation)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

> [!WARNING]
> **Launch status: MAINNET NO-GO.** There has been no production launch and no mainnet addresses. Do not send real funds. The current Tolk release has not received an independent audit, and one is not planned (the owner waived it as a release gate). This is not a security confirmation: tests, green CI and testnet accounts do not establish mainnet readiness.

> [!IMPORTANT]
> The Tolk/Acton generation is not automatically compatible with the earlier Tact implementation. The generations differ in code, storage schema, `StateInit`, addresses and ABI. Any transition requires a separate migration plan.

> [!TIP]
> **Check the Telegram Mini App online:** [quasar-mini-app.pages.dev](https://quasar-mini-app.pages.dev) — public view-only client for TON testnet: live protocol metrics, optional TON Connect, no private keys and no transaction signing.

## Contents

- [About](#about)
- [Status](#status)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Quick start](#quick-start)
- [Commands](#commands)
- [Checks and CI](#checks-and-ci)
- [Deployment and security](#deployment-and-security)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Support and license](#support-and-license)

## About

QUASAR is a set of contracts and tools for experimenting with the QSR Jetton and DeFi scenarios on TON. The repository contains Tolk contracts, a static TON Connect UI, off-chain tools, tests and documentation.

The sources describe a Jetton master and wallet, CPMM, staking, vesting, referrals and an admin timelock. Source code and tests do not mean that a module is deployed or available on-chain. The AI Oracle is a separate off-chain tool for signed Ed25519 decisions, not an autonomous agent.

## Status

| Area | State |
| --- | --- |
| Version | `3.0.0` |
| Contract toolchain | Tolk + Acton `1.2.1` |
| TON mainnet | **NO-GO** — no production launch or mainnet addresses |
| TON testnet | The evidence snapshot records `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi` and `QuasarAdminTimelock` as active; see [testnet evidence](docs/TESTNET_REHEARSAL_EVIDENCE.md) for details and limitations |
| Other Tolk targets | On-chain deployment is not confirmed |
| Independent audit of the current Tolk release | Not performed; the owner does not plan one and waived it as a release gate (see warning) |
| Release gates | Tracked in [`docs/RELEASE_GATES_STATUS.md`](docs/RELEASE_GATES_STATUS.md) |
| Component status | Unified source / built / tested / testnet-active / verified registry: [`docs/COMPONENT_STATUS.md`](docs/COMPONENT_STATUS.md) |

Builds, tests, CI and `deployment:preflight` do not sign transactions or send messages to TON. Testnet evidence does not establish mainnet readiness.

**Timelock limitation:** an active testnet `QuasarAdminTimelock` account does not yet prove that it controls the Master and DeFi contracts. The current deployment path leaves owner authority with an EOA; authority wiring remains open and is tracked in [Issue #615](https://github.com/Alexkkkkk/QUASAR/issues/615).

## Architecture

```mermaid
flowchart LR
    Site["Static TON Connect UI"] -. "reads network and address from deployment.json" .-> Wallet["User wallet"]
    Wallet <--> Core["QuasarMasterCore<br/>confirmed on testnet"]
    Core --> JettonWallet["QuasarWallet<br/>active"]
    Core --> DeFi["QuasarDeFi<br/>active"]
    Core --> Timelock["QuasarAdminTimelock<br/>active"]
    subgraph Sources["Other Tolk targets: deployment not confirmed"]
        Master["QuasarMaster"]
        Modules["Staking / Vesting / Referral modules"]
    end
```

`QuasarMasterCore` is a compact TEP-74/TEP-89 core with supply, burn, wallet discovery and the `get_max_supply` getter. The other contracts are separate build targets; their source code and ABI do not prove deployment.

| Contract | Source | Purpose and on-chain status |
| --- | --- | --- |
| `QuasarMasterCore` | [`QuasarMasterCore.tolk`](tolk/contracts/QuasarMasterCore.tolk) | Compact Jetton core; active on testnet. |
| `QuasarMaster` | [`QuasarMaster.tolk`](tolk/contracts/QuasarMaster.tolk) | Extended master with fees, staking, vesting, referrals, governance and AI hooks; not confirmed on testnet. |
| `QuasarWallet` | [`QuasarWallet.tolk`](tolk/contracts/QuasarWallet.tolk) | Jetton wallet and wallet code; active on testnet as an earlier existing account. A new Wallet transaction on December 9 is not confirmed. |
| `QuasarDeFi` | [`QuasarDeFi.tolk`](tolk/contracts/QuasarDeFi.tolk) | CPMM, swaps, liquidity, LP positions and farming; active on testnet. Deploy tx: `3cd8ec59cfa58cfdec9287304ddb40bcaeb978eb2c7321620354573af9ae1a4e`. |
| `QuasarAdminTimelock` | [`QuasarAdminTimelock.tolk`](tolk/contracts/QuasarAdminTimelock.tolk) | Delayed and cancellable admin calls; active on testnet, with `get_min_delay()` returning `259200` seconds. Deploy tx: `6ed9aee68df92d7eb27dd86eca669ffb762761096098cf11be460a17db0e8c9f`. |
| `QuasarStakingModule` | [`QuasarStakingModule.tolk`](tolk/contracts/QuasarStakingModule.tolk) | Separate staking target; deployment is not confirmed. |
| `QuasarVestingModule` | [`QuasarVestingModule.tolk`](tolk/contracts/QuasarVestingModule.tolk) | Separate vesting target; deployment is not confirmed. |
| `QuasarReferralModule` | [`QuasarReferralModule.tolk`](tolk/contracts/QuasarReferralModule.tolk) | Separate referral target; deployment is not confirmed. |

Exact messages, opcodes, fields and getters are defined by the Tolk sources and the compiler-derived ABI snapshots in [`docs/abi/`](docs/abi/). Matching ABIs do not prove storage, address or behavioural compatibility.

## Repository layout

| Path | Purpose |
| --- | --- |
| [`tolk/`](tolk/) | Canonical Acton project: eight contract targets, tests and local scripts. |
| [`scripts/`](scripts/) | Build, artifact synchronization, ABI checks, deployment and off-chain tools. |
| [`tests/`](tests/) | Repository Node.js and Python tests. |
| [`docs/`](docs/) | ABI, operational runbooks, specifications and historical material. |
| [`website/`](website/) | Static TON Connect UI and tracked Git deployment config; publishes testnet addresses for `QuasarMasterCore`, `QuasarDeFi` and `QuasarAdminTimelock`. |
| [`examples/`](examples/) | Standalone educational Acton projects; excluded from the QUASAR build. |
| [`integrations/minter-tasks/`](integrations/minter-tasks/) | Separate web app with its own `package.json`, lockfile and license. |
| [`.github/workflows/`](.github/workflows/) | CI, tests, security checks, Pages and manually gated deployment workflows. |

`docs/proposals/` contains discussion material, not active source code. The examples and `integrations/minter-tasks/` use separate test commands and are unrelated to QUASAR's ABI and addresses.

## Quick start

### Requirements

| Tool | Version |
| --- | --- |
| Node.js | 22 or 24 |
| npm | `11.6.2` |
| Python | 3.11 or newer |
| Acton CLI | `1.2.1` |
| Git | Current release |

Node.js and npm pins are in [`.nvmrc`](.nvmrc) and [`package.json`](package.json). The Acton version is pinned in [`tolk/Acton.toml`](tolk/Acton.toml).

### Install and verify

```sh
git clone https://github.com/Alexkkkkk/QUASAR.git
cd QUASAR
npm ci
python3 -m pip install -r requirements.txt
./scripts/setup-toolchain.sh
source "$HOME/.acton/bin/env"
npm test
```

`setup-toolchain.sh` installs the pinned Acton CLI and initializes its standard library. `npm run acton:init` only refreshes Acton’s standard library. The CLI version is pinned in `tolk/Acton.toml`; the command does not rewrite the pin or replace the CLI. `npm test` runs the Tolk build (including Acton tests), source-level security checks, Node.js tests and the Python unittest suite. To run the emulator tests directly, use `npm run test:tolk`.

The setup command does not modify `PATH` or restart the shell. The command above adds the pinned Acton CLI to the current shell; if you open a new shell later, run `source "$HOME/.acton/bin/env"` there before using Acton or running `npm test`. CI configures this path in its own job.

## Commands

### Build and test

| Command | Purpose |
| --- | --- |
| `npm run build` | Build Tolk targets, verify ABI and wrappers, run Acton checks/tests and atomically publish local artifacts. |
| `npm run lint` | Check Tolk formatting and run Acton build, wrapper and check. |
| `npm run lint:all` | Python, TypeScript and website lint plus TypeScript typecheck. |
| `npm test` | Build, source security checks, Node.js tests and Python unittest suite. |
| `npm run test:tolk` | Run Acton emulator tests directly. |
| `npm run test:tolk:fuzz` | Fuzz suite with the pinned seed `20261024`. |
| `npm run test:tolk:coverage` | Coverage run with a 50% minimum. |
| `npm run test:tolk:mutation` | Critical mutation run for `QuasarMaster`; the `10%` floor is anti-vacuity only, not a quality gate or security sign-off. |
| `npm run test:tolk:gas` / `npm run test:tolk:gas:check` | Write / verify the gas snapshot. |

### ABI, security and release checks

| Command | Purpose |
| --- | --- |
| `npm run security:check` | Source-level contract and dApp safety invariants. |
| `npm run abi:verify` | Compare compiler-derived ABI with snapshots in `docs/abi/`. |
| `npm run abi:dapp` | Check the opcode map and website integration against the ABI. |
| `npm run abi:update` | Rebuild ABI snapshots after a deliberate interface change. |
| `npm run deployment:check` | Validate a local deployment artifact if one exists. |
| `npm run deployment:preflight` | Build and verify release artifacts; does not sign or send transactions. |
| `npm run pins:check` | Compare GitHub Actions pins with the lock file. |
| `npx tsc --noEmit` | Type-check TypeScript source and tests. |
| `npm audit --audit-level=high` | Check npm dependencies for high/critical advisories. |

Other commands, including Oracle, migration, gas and TON Docs tooling, are listed in [`package.json`](package.json). `scripts/sync_acton.py --check` requires an already built generation.

## Checks and CI

Pull requests run build and Acton tests, source security checks, ABI checks, Node.js/Python suites and separate dApp checks. See [`ci.yml`](.github/workflows/ci.yml), [`tests.yml`](.github/workflows/tests.yml) and [`dapp-ci.yml`](.github/workflows/mini-app-checks.yml).

[`security-depth.yml`](.github/workflows/security-depth.yml) runs seeded fuzzing, coverage with a 50% floor and critical mutation testing. Critical mutation testing uses a `10%` minimum only as an anti-vacuity floor, not an approved quality target or security sign-off. PR #582 also runs focused MuTON DeFi and gas-profiling jobs in security-depth; standalone [MuTON DeFi](.github/workflows/muton-defi.yml) and [DeFi gas profiling](.github/workflows/defi-gas-profile.yml) workflows remain available for repeat campaigns. Surviving mutants, compile errors and timeouts require separate triage; CI does not replace an independent audit.

The Dockerfile builds a verification image and runs deployment preflight. [`deploy-setup.yml`](.github/workflows/deploy-setup.yml) can publish that image to GHCR on a matching push; the image contains no wallet keys and sends no transactions.

## Deployment and security

The recorded testnet snapshot shows `QuasarMasterCore`, `QuasarWallet`, `QuasarDeFi` and `QuasarAdminTimelock` as active. Their addresses and confirmed transactions, where recorded, are listed in the [rehearsal evidence](docs/TESTNET_REHEARSAL_EVIDENCE.md). [`website/deployment.json`](website/deployment.json) publishes testnet addresses for `QuasarMasterCore`, `QuasarDeFi` and `QuasarAdminTimelock`. The `QuasarDeFi` and `QuasarAdminTimelock` entries include confirmed transaction hashes; the `QuasarMasterCore` entry does not include an activation transaction hash. `QuasarWallet` is intentionally omitted because its activation transaction is not established by the evidence pack. No mainnet addresses exist.

Staking, vesting and referral targets are not confirmed on testnet. Regular pull request checks do not perform on-chain operations.

A release requires a separate code and ABI review, rehearsal of rejection and bounce paths, a state and authority decision, and a signed release decision. Use `npm run deployment:preflight` only as a local check: it does not sign or send transactions. Current procedures and gates: [`testnet checklist`](docs/TESTNET_DEPLOY_CHECKLIST.md), [`release gates`](docs/RELEASE_GATES_STATUS.md), [`mainnet readiness`](docs/MAINNET_READINESS_CHECKLIST.md).

Never commit seed phrases, private keys, `.env` files or real deployment state. Report vulnerabilities privately as described in [`SECURITY.md`](SECURITY.md), not in a public issue.

## Security analysis

- [Security analysis tooling](docs/SECURITY_ANALYSIS_TOOLING.md) — Acton mutation sessions, TSA symbolic analysis and TON trace replay.

## Documentation

- [`WHITEPAPER.md`](WHITEPAPER.md) — technical description of the project.
- [`CHANGELOG.md`](CHANGELOG.md) — change history.
- [`tolk/README.md`](tolk/README.md) — Acton/Tolk build pipeline.
- [`docs/abi/README.md`](docs/abi/README.md) — ABI snapshot format.
- [`docs/CORE_VS_LEGACY_MIGRATION.md`](docs/CORE_VS_LEGACY_MIGRATION.md) — core and extended master differences and migration boundaries.
- [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) — contribution and local checks.
- [`docs/TON_CONFORMANCE_MATRIX.md`](docs/TON_CONFORMANCE_MATRIX.md) — TON standards and conformance checks.
- [`docs/SECURITY_TECHNICAL_SPECIFICATION.md`](docs/SECURITY_TECHNICAL_SPECIFICATION.md) — technical security specification.
- [`docs/DEFI_BOUNCE_VALIDATION.md`](docs/DEFI_BOUNCE_VALIDATION.md) — MuTON, gas profiling and bounce/replay evidence.
- [`docs/AUDIT_STATUS.md`](docs/AUDIT_STATUS.md) — historical audits, not an audit of the current Tolk release.

## Contributing

Read [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) before opening a pull request. Contract changes should include regression tests for new behaviour and rejection paths, ABI checks, and a description of storage, authorization, bounce-handling and deployment effects. Never commit secrets or deploy on behalf of a user.

## Support and license

The project is distributed under the [MIT License](LICENSE). Voluntary donations in TON:

```text
UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv
```

[Open in a TON wallet](ton://transfer/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv?text=Project%20support) · [Verify the address in TON Viewer](https://tonviewer.com/UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv)

Donations are voluntary and grant no rights to tokens, income or governance. Check the address and network before sending. Never share a seed phrase, private key or confirmation code.
