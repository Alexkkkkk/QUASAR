#!/usr/bin/env python3
"""Fail-closed CI gate for the F-6.1 signer-enforcement decision.

PENDING is an honest repository state, but it must not be mergeable once this
check is installed as a required status check.  This script only validates the
recorded decision; it never infers a multisig, reads deploy secrets, or sends
an on-chain request.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DECISION_FILE = ROOT / "docs" / "gate6" / "signer-enforcement.json"
DECISIONS = {"PENDING", "EXTERNAL_MULTISIG", "NOT_ENFORCED"}
ROLES = ("owner/admin", "emergency guardian", "treasury", "AI oracle")
HEX64 = re.compile(r"^[0-9a-fA-F]{64}$")


def load_decision(path: Path = DECISION_FILE) -> dict:
    """Load the machine-readable F-6.1 decision."""
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ValueError(f"missing decision file: {path.relative_to(ROOT)}") from exc
    except json.JSONDecodeError as exc:
        raise ValueError(f"invalid JSON in {path.relative_to(ROOT)}: {exc}") from exc
    if not isinstance(value, dict):
        raise ValueError("decision file must contain a JSON object")
    return value


def validate_decision(data: dict) -> list[str]:
    """Return errors; an empty list means the decision is internally valid."""
    errors: list[str] = []
    decision = str(data.get("decision") or "").upper()
    if decision not in DECISIONS:
        return [
            f"decision must be one of {', '.join(sorted(DECISIONS))}; got {decision or 'MISSING'}"
        ]

    roles = data.get("roles")
    if not isinstance(roles, dict):
        return ["roles must be a JSON object"]
    for role in ROLES:
        if not isinstance(roles.get(role), dict):
            errors.append(f"missing role record: {role}")

    if decision != "EXTERNAL_MULTISIG":
        return errors

    seen: dict[str, str] = {}
    for role in ROLES:
        record = roles.get(role) or {}
        address = str(record.get("address") or "").strip()
        kind = str(record.get("kind") or "").strip().lower()
        code_hash = str(record.get("code_hash") or "").strip()
        if not address:
            errors.append(f"{role}: multisig address is missing")
        if kind in {"eoa", "wallet", "externally_owned_account"}:
            errors.append(f"{role}: EOA/wallet kind is not an external multisig")
        if not HEX64.fullmatch(code_hash):
            errors.append(f"{role}: code_hash must be 64 hexadecimal characters")
        if address and address in seen:
            errors.append(f"{role}: address duplicates {seen[address]}")
        elif address:
            seen[address] = role
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, default=DECISION_FILE)
    args = parser.parse_args()

    try:
        data = load_decision(args.file)
    except ValueError as exc:
        print(f"::error::F-6.1 decision check: {exc}", file=sys.stderr)
        return 1

    errors = validate_decision(data)
    if errors:
        for error in errors:
            print(f"::error::F-6.1 decision check: {error}", file=sys.stderr)
        return 1

    decision = str(data["decision"]).upper()
    if decision == "PENDING":
        print(
            "::error::F-6.1 remains PENDING; choose EXTERNAL_MULTISIG or NOT_ENFORCED before merge"
        )
        return 1

    print(f"F-6.1 decision is {decision}; fail-closed decision gate passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
