# Tolk 1.5 and Acton adoption

This note records which upstream Tolk/Acton capabilities are already part of
QUASAR, which language regression coverage is maintained locally, and which
features should only be introduced when a contract has a concrete need.

## Pinned toolchain

The canonical toolchain is pinned in `tolk/Acton.toml`:

```toml
[toolchain]
acton = "1.3.0"
```

Acton 1.3.0 is the latest stable tagged release in the upstream Acton
repository at the time this note was written. Its release notes explicitly
describe Tolk 1.5 language/IDE support, including loop control-flow analysis,
smart casts after branch merges, alias and generic method resolution, and
`bitsN`/`bytesN` type handling. Do not replace this stable pin with the
unreleased `trunk` build without a separate toolchain-upgrade review.

## Capabilities already adopted

| Upstream capability | QUASAR adoption |
| --- | --- |
| Typed contract declarations and storage schemas | Contract entry points declare `contract`, storage, and accepted message unions. |
| Struct-based message layouts and serialization | Contract messages and records use typed `struct` declarations with explicit ABI prefixes where compatibility requires them. |
| Union message dispatch and pattern matching | Wallet, Master, and DeFi handlers use message unions and `match`. |
| Lazy storage/message decoding | Existing handlers use `lazy` where only selected fields are required. |
| Unified message construction | Outgoing messages use `createMessage(...)` and typed bodies. |
| ABI and typed wrappers | The build produces ABI snapshots and generated Tolk/TypeScript wrappers; verification checks the generated outputs. |
| Formatting and static analysis | The canonical build runs `acton fmt --check` and `acton check`. |
| Emulator tests and diagnostics | `acton test` runs in the canonical Tolk pipeline. |
| Fuzzing and coverage | Reproducible fuzz and coverage jobs run in security-depth CI. |
| Gas snapshots and traces | Project scripts expose gas snapshot comparison and trace export for focused investigations. |
| Mutation testing | Critical mutation testing is wired into security-depth CI; its score still needs meaningful source-diff evidence and review. |

## Acton compiler cache

Acton 1.3.0 includes a persistent, content-addressed Tolk build cache. Its cache
keys include the linked compiler version and commit, compilation settings, and
requested artifacts; source dependencies are re-hashed before reuse. QUASAR's
canonical build compiles in the stable, project-local staging directory
`tolk/build/staging` so incomplete artifacts cannot replace the last verified
generation. A fixed staging path is important because Acton's cache keys include
the normalized source path as well as compiler identity and build settings.
The staging directory is cleaned after each run and recreated at the same path;
this keeps cache keys stable without retaining generated outputs.

`scripts/sync_acton.py` links only the staged `build/cache` directory to the
project-local `tolk/build/cache`. Generated ABI/BoC/Fift/wrapper outputs remain
isolated in the staging tree and are still atomically published only after all
checks pass. The persistent cache path must be a real directory, not a symlink.
Offline unit tests verify reuse between stages and reject a symlinked cache
target.

The upstream `trunk` channel is tracked separately from the immutable stable
pin. At the time of this update, upstream publishes a `trunk` pre-release built
from commit `6a2a98a8b484ef2101bf8d23ecacce0ae23c789c`; it is not promoted to the
production toolchain automatically. Upgrade only after comparing release notes,
rebuilding all contracts, regenerating wrappers, and reviewing ABI, BoC, code
hash, gas, and complete CI results.

## Tolk 1.5 regression coverage

`tolk/tests/tolk-1.5-control-flow.test.tolk` protects the new control-flow
semantics without changing contract behavior:

- `break` exits the nearest loop, including from a `match` arm;
- `continue` skips the current iteration, including from a `match` arm;
- a nested `break` does not terminate the outer loop;
- `repeat` consumes the current repetition on `continue`;
- `do while` evaluates its condition after a `continue`.

These tests are compiler/language regression tests, not a reason to rewrite
production loops that are already clear and bounded.

## Features to use selectively

The compiler and standard library also provide arrays, `lisp_list<T>`,
`string`, `bitsN`/`bytesN` aliases, compile-time reflection, generic
serializers, and inlining controls such as `@inline`, `@noinline`, and
`@inline_ref`. These are not checklist items to force into every contract.
Adopt them only when the data model or measured execution profile benefits,
and add tests plus ABI/storage/gas review for each production change.

In particular:

- Do not change message prefixes, storage layouts, getters, or serialized
  field widths just to demonstrate a language feature.
- Do not add `break`/`continue` to a loop unless it makes the control flow
  clearer and preserves all boundary behavior.
- Do not use manual inline annotations or low-level assembly as speculative
  gas micro-optimizations.
- Keep generated ABI, BoC, Fift, source maps, and wrapper outputs reproducible.

## Validation sequence

For a language-only test addition:

```sh
cd tolk
acton fmt --check
acton check
acton test tests/tolk-1.5-control-flow.test.tolk
acton test
```

For any production contract refactor, also run the complete repository
synchronization/build, all emulator and integration tests, ABI and opcode
snapshot checks, gas comparison where relevant, mutation testing, and the
full required CI. Review code hash and storage/ABI diffs explicitly. No
deployment, source verification payment, broadcast, or on-chain operation is
part of this workflow.

## Upstream references

- [Tolk language overview](https://docs.ton.org/tolk/overview)
- [Tolk basic syntax and language features](https://docs.ton.org/tolk/basic-syntax)
- [Tolk 1.5 release in ton-blockchain/ton](https://github.com/ton-blockchain/ton/commit/ed629c4)
- [Acton 1.3.0 release notes](https://github.com/ton-blockchain/acton/releases/tag/v1.3.0)
- [Acton test command](https://ton-blockchain.github.io/acton/docs/commands/test)
- [Acton linting](https://ton-blockchain.github.io/acton/docs/lint)
- [Acton Tolk wrappers](https://ton-blockchain.github.io/acton/docs/building/wrappers)
