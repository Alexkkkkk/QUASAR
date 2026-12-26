# Tolk 1.5 compiler upgrade canary

QUASAR's production build remains pinned to Acton 1.2.1 in `tolk/Acton.toml`.
That release bundles Tolk 1.4.1. The canary installs the moving Acton
`trunk` prerelease (which bundles Tolk 1.5.0) separately; it does not change
the production toolchain.

## What the canary verifies

The non-blocking `.github/workflows/tolk-1.5-canary.yml` workflow runs on its
dedicated upgrade PR, weekly, and on manual dispatch. It disables the setup
action cache for the moving prerelease and performs:

1. `acton --version` to record the installed compiler/toolchain version;
2. `acton init --stdlib-only` and `acton fmt --check`;
3. a full build of all canonical Tolk contracts;
4. wrapper generation into the isolated build output used by the tests;
5. the Acton transaction/fuzz test suite with fixed seed `20261024`, coverage,
   gas snapshot, and test traces;
6. Acton static checks and upload of the generated build evidence.

The workflow does **not** run `acton doctor`. Wrapper generation is useful
build/test preparation, but by itself is not an ABI compatibility proof.
Generated ABI and storage-related output still requires explicit comparison
against the stable build.

The successful PR run is recorded here:
[Run 51817851778](https://github.com/Alexkkkkk/QUASAR/actions/runs/51817851778).
Its job completed successfully and uploaded the canary artifact. This is
evidence for that particular moving-`trunk` run, not a reproducible pin to a
specific upstream Acton commit.

The canary result does not replace required stable CI and does not authorize
deployment.

## Upgrade policy

Do not change `tolk/Acton.toml`, setup-acton pins in required workflows,
generated ABI snapshots, BoC hashes, or deployment artifacts merely because
the canary passes. A compiler upgrade requires:

- a successful canary against an explicitly identified, immutable candidate
  toolchain revision;
- review of compiler diagnostics and generated ABI/wrapper diffs;
- unchanged public opcodes, getter layouts, and storage serialization unless a
  separately reviewed versioned migration is intended;
- regenerated artifacts and hashes from the candidate toolchain;
- full required CI, an authorized testnet rehearsal, and explicit release
  approval.

Coverage, gas, and trace outputs are diagnostic evidence; they do not impose a
new threshold or silently bless a compiler-induced behavior change. Review
them before proposing a toolchain upgrade.

The canary is intentionally read-only with respect to repository contents and
does not access wallet credentials, broadcast transactions, deploy contracts,
or perform mainnet actions.

## Separate mutation testing

The separate `.github/workflows/tolk-mutation.yml` workflow runs weekly and on
manual dispatch against stable Acton 1.2.1. Its current matrix covers only
`QuasarWallet` and `QuasarMasterCore`, at `critical,major` levels with two
workers per job. It does not run for every pull request and does **not** cover
`QuasarMaster`.

Consequently, this workflow is not evidence that the Master critical mutation
gate is fixed. The existing Acton 1.2.1 Master mutation-runner argument-size
failure remains tracked separately in
[issue #552](https://github.com/Alexkkkkk/QUASAR/issues/552). Do not weaken,
skip, or reinterpret that gate as passed.

Review uploaded mutation-session logs for surviving mutants. Do not set a
minimum mutation percentage until the baseline has been measured and surviving
mutants have been triaged; a score gate without a verified baseline can hide
weak tests or create noisy failures.

## Fork-testing rollout

Acton supports deterministic testnet/mainnet state forks. QUASAR should add
fork-based integration tests only after the exact deployed contract addresses,
network, and pinned fork block are verified from the project's deployment
records. The canary does not guess addresses, query private endpoints, or
submit transactions to a live network.
