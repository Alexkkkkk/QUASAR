"""Fail-closed guard for the manual ``broadcast=true`` dispatch.

The testnet deployment workflow calls this before any wallet key is opened. It
refuses a broadcast when the dispatching ref is not explicitly allowlisted, when
the operator did not supply an owner address, or when the balance threshold is
missing or nonsensical. Every rejection exits non-zero, so ``set -e`` stops the
job before signing.
"""

from __future__ import annotations

import argparse
import os
import sys

DEFAULT_ALLOWLIST = "main"


def parse_allowlist(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


def check_dispatch(
    ref_name: str,
    allowlist: list[str],
    owner_address: str,
    min_balance_ton: str,
) -> list[str]:
    """Return a list of human-readable problems; empty means the dispatch may run."""
    problems: list[str] = []

    if not ref_name.strip():
        problems.append("the dispatching ref is unknown")
    elif ref_name not in allowlist:
        problems.append(
            f"broadcast=true is not allowed from ref '{ref_name}'; "
            f"allowed: {', '.join(allowlist) or '(none)'}"
        )

    if not owner_address.strip():
        problems.append("broadcast=true requires an explicit owner_address input")

    raw = min_balance_ton.strip()
    if not raw:
        problems.append("min_deployer_balance_ton must not be empty")
    else:
        try:
            value = float(raw)
        except ValueError:
            problems.append("min_deployer_balance_ton must be a number")
        else:
            if value != value or value <= 0:  # NaN or non-positive
                problems.append("min_deployer_balance_ton must be greater than zero")

    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default=os.environ.get("REF_NAME", ""))
    parser.add_argument(
        "--allowlist",
        default=os.environ.get("BROADCAST_BRANCH_ALLOWLIST", DEFAULT_ALLOWLIST),
        help="comma-separated list of refs allowed to broadcast",
    )
    parser.add_argument("--owner-address", default=os.environ.get("OWNER_ADDRESS_INPUT", ""))
    parser.add_argument("--min-balance", default=os.environ.get("MIN_BALANCE", ""))
    args = parser.parse_args(argv)

    allowlist = parse_allowlist(args.allowlist)
    problems = check_dispatch(args.ref, allowlist, args.owner_address, args.min_balance)

    if problems:
        for problem in problems:
            print(f"::error::{problem}", file=sys.stderr)
        return 1

    print(
        f"[broadcast-guard] OK: ref '{args.ref}' is allowlisted, owner address is set, "
        f"minimum balance is {args.min_balance} TON"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
