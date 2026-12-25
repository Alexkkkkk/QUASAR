# Tolk 1.5 compiler upgrade canary

QUASAR's production build remains pinned to Acton 1.2.1 in `tolk/Acton.toml`.
That release bundles Tolk 1.4.1. Tolk 1.5.0 is available through the Acton
`trunk` prerelease, so it must be validated separately before changing the
canonical compiler pin.

## What the canary verifies

The non-blocking `.github/workflows/tolk-1.5-canary.yml` workflow installs the
Acton `trunk` release with cache disabled and runs:

1. `acton doctor` and `acton fmt --check`;
2. a full build of all canonical Tolk contracts;
3. the complete Acton transaction/fuzz test suite with the repository's fixed
   fuzz seed;
4. Acton static checks;
5. wrapper generation as a public ABI smoke test.

It runs for its dedicated upgrade PR, weekly, and on manual dispatch. Its result
does not replace required stable CI and does not authorize deployment.

## Upgrade policy

Do not change `tolk/Acton.toml`, the setup-acton pins in required workflows,
generated ABI snapshots, BoC hashes, or deployment artifacts merely because the
canary passes. A compiler upgrade requires:

- a successful canary on the exact candidate release/commit;
- review of compiler diagnostics and generated ABI/wrapper diffs;
- unchanged public opcodes, getter layouts, and storage serialization unless a
  separately reviewed versioned migration is intended;
- regenerated artifacts and hashes from the candidate toolchain;
- full required CI, testnet rehearsal, and explicit release approval.

The coverage and gas outputs are diagnostic baselines only; they do not impose a
new threshold or silently bless a compiler-induced behavior change. Review the
coverage report, gas snapshot, and traces before proposing a toolchain upgrade.

The canary is intentionally read-only with respect to repository contents and
does not access wallet credentials, broadcast transactions, deploy contracts,
or perform mainnet actions.

## Mutation testing

The separate `.github/workflows/tolk-mutation.yml` workflow runs weekly and on
manual dispatch against the stable pinned compiler. It targets
`QuasarWallet` and `QuasarMasterCore` with Acton's `critical,major` mutation
levels and two workers per job. This deliberately runs outside every pull
request: mutation testing recompiles and re-runs the suite for each mutant and
can be substantially more expensive than ordinary CI.

Review the uploaded mutation-session logs for surviving mutants. Do not set a
minimum mutation percentage until the baseline has been measured and surviving
mutants have been triaged; a score gate without a verified baseline can hide
weak tests or create noisy failures.

## Fork-testing rollout

Acton supports deterministic testnet/mainnet state forks. QUASAR should add
fork-based integration tests only after the exact deployed contract addresses,
network, and pinned fork block are verified from the project's deployment
records. The canary does not guess addresses, query private endpoints, or
submit transactions to a live network.
