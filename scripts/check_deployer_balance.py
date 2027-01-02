"""Fail-closed guard for the testnet broadcast deployer.

The broadcast workflow pipes ``acton wallet list --json --balance`` into this
script. It refuses to continue when no configured wallet is usable, or when the
best available balance is below the minimum the deployment needs, so a
``broadcast=true`` dispatch cannot run out of gas halfway through.

Acton's wallet-list reference documents JSON output but does not define a stable
balance field or unit. Only explicitly unit-labelled fields are accepted; a
missing or ambiguous field must never be read as "funded".
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

NANO = 1_000_000_000
NANOTON_BALANCE_KEYS = ("balance_nanoton", "balanceNanoton", "balance_nano")
TON_BALANCE_KEYS = ("balance_ton", "balanceTon")


def _as_number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def extract_balance_nanoton(wallet: dict[str, Any]) -> float | None:
    """Return an explicitly unit-labelled balance in nanoTON.

    Acton's wallet-list reference documents JSON output, but does not define a
    stable JSON balance field or its unit. Never infer units from magnitude:
    an ambiguous generic ``balance`` value must fail closed until its schema is
    explicitly confirmed and represented by a unit-specific field.
    """
    for key in NANOTON_BALANCE_KEYS:
        if key not in wallet:
            continue
        number = _as_number(wallet[key])
        if number is not None:
            return number
    for key in TON_BALANCE_KEYS:
        if key not in wallet:
            continue
        number = _as_number(wallet[key])
        if number is not None:
            return number * NANO
    return None


def evaluate(payload: Any, minimum_nanoton: float) -> tuple[bool, str, float]:
    """Return (ok, message, best_balance_nanoton)."""
    if not isinstance(payload, dict):
        return False, "wallet listing is not a JSON object", 0.0
    if payload.get("success") is False:
        return False, f"acton reported failure: {payload.get('error') or 'unknown'}", 0.0
    wallets = payload.get("wallets")
    if not isinstance(wallets, list) or not wallets:
        return False, "no wallet is configured for the broadcast profile", 0.0

    best = 0.0
    readable = 0
    for wallet in wallets:
        if not isinstance(wallet, dict):
            continue
        balance = extract_balance_nanoton(wallet)
        if balance is None:
            continue
        readable += 1
        best = max(best, balance)

    if readable == 0:
        return False, "wallet balances are missing from the listing", 0.0
    if best < minimum_nanoton:
        return (
            False,
            f"deployer balance {best / NANO:.3f} TON is below the required "
            f"{minimum_nanoton / NANO:.3f} TON",
            best,
        )
    return True, f"deployer balance {best / NANO:.3f} TON is sufficient", best


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--minimum-ton",
        type=float,
        default=1.0,
        help="minimum deployer balance in TON (default: 1.0)",
    )
    parser.add_argument(
        "--stdin",
        default="-",
        help="path to the acton wallet JSON, or - for stdin",
    )
    args = parser.parse_args(argv)

    raw = sys.stdin.read() if args.stdin == "-" else pathlib_read(args.stdin)
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as error:
        print(f"[deployer-balance] FAIL: wallet listing is not JSON: {error}", file=sys.stderr)
        return 1

    ok, message, _best = evaluate(payload, args.minimum_ton * NANO)
    stream = sys.stdout if ok else sys.stderr
    print(f"[deployer-balance] {'OK' if ok else 'FAIL'}: {message}", file=stream)
    return 0 if ok else 1


def pathlib_read(path: str) -> str:
    import pathlib

    return pathlib.Path(path).read_text()


if __name__ == "__main__":
    sys.exit(main())
