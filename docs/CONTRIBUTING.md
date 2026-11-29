# Contributing to QUASAR

## Local workspace

Editor/LSP setup, project-scoped Acton agent skills, the machine-local state that
must never be committed, and why `acton doctor` / `acton verify` are gated are
described in [ACTON_DEV_WORKSPACE.md](ACTON_DEV_WORKSPACE.md).

## Before opening a pull request

Install the locked Node dependencies and the pinned Acton `1.2.1` toolchain.
Then run the same Tolk checks as CI:

```bash
npm ci
npm run acton:init  # Refreshes Acton stdlib only; does not rewrite tolk/Acton.toml
npm run lint
npm test
npx tsc --noEmit
npm run abi:verify
npm run abi:dapp
npm run deployment:check
npm run pins:check
npm test
npm audit --audit-level=high
```

`npm run build` invokes `scripts/sync_acton.py`. It builds an isolated Tolk
project, generates wrappers, runs the ABI and wrapper gates, Acton tests and
safe local scripts, then atomically publishes `tolk/build/synchronized/`.
`python3 scripts/sync_acton.py --check` verifies a published generation without
rebuilding it.

Do not commit `.env`, wallet material, deployment state, generated local
artifacts or network addresses. Never use a real wallet mnemonic or a mainnet
key in tests. Deployment, signing, broadcast and all on-chain actions remain
outside the automated workflow.

A Tolk contract change must include a regression test for the affected wire
format or state transition. Changes to supply, fees, permissions, custody,
bounce handling or storage layout require a security note in the pull request.

## How to contribute

1. Fork the repository.
2. Create a feature branch.
3. Make a focused change with its tests.
4. Run the required checks above.
5. Push the branch and open a pull request in Russian.

## Security

Report a security vulnerability through the repository's private security
channel rather than a public issue. QUASAR is a pre-launch prototype and is not
internally reviewed.
