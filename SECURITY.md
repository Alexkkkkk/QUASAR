# Security Policy

## Reporting a vulnerability

Do **not** open a public issue for security vulnerabilities.
Use GitHub's private vulnerability reporting:
**Security → Advisories → Report a vulnerability**, or contact the repository owner directly.

Include: affected component (Tolk contracts, dApp, worker, tooling), commit SHA or version,
reproduction steps, and impact assessment. Please include a proof-of-concept where feasible.

## Scope

- `tolk/` — on-chain Tolk contracts (QuasarMaster, QuasarWallet, registries)
- `scripts/` — off-chain signing, oracle, deployment tooling
- `worker/`, website/dApp — Cloudflare Worker and web client
- CI/CD — `.github/workflows/`, build and signing infrastructure

## What we do not consider in scope

- Findings requiring ownership of the deployer keys or multisig quorum
- Issues in pinned third-party toolchains that are tracked upstream (e.g. ton-blockchain/acton)

## Response targets

- Initial triage: 72 hours
- Fix or mitigation for critical findings: 7 days
- Coordinated disclosure window: 90 days

## Supported versions

Only the latest `main` HEAD receives security fixes. Tagged releases are cut from `main`
and verified against `docs/build-hashes.json`.
