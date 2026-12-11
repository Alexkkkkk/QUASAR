"""B10 reconciliation evidence for the testnet rehearsal.

``docs/TESTNET_REHEARSAL_RUNBOOK.md`` defines B10 as the post-run comparison of
on-chain state against a pre-run snapshot. This script captures a deterministic
fingerprint per contract (state kind, code hash, balance, last transaction lt)
and compares a later capture against it.

    python3 scripts/b10_reconciliation.py capture --out artifacts/b10-pre.json
    python3 scripts/b10_reconciliation.py compare --baseline artifacts/b10-pre.json

A change in ``state`` or ``code_hash`` is a hard failure (a module was replaced
or reset). Balance and ``last_tx_lt`` deltas are reported as expected activity
and never pass silently: every delta appears in the diff table.

Fail-closed guarantees:

- ``code_hash`` is computed locally as sha256 of the base64-decoded BOC from
  the toncenter v3 ``addressInformation`` response. The endpoint does not
  return a ``code_hash`` field, so trusting such a field would silently record
  an empty hash and make the hard check pass vacuously.
- All four rehearsal contracts must be present. A capture or baseline that
  covers fewer than all four addresses is rejected: a partial snapshot would
  let "zero unexplained deltas" stand in for contracts that were never checked.
- A baseline produced by a different schema version is rejected rather than
  compared field-by-field with changed semantics.
- ``TONCENTER_API_KEY`` is required, because toncenter v3 throttles anonymous
  traffic and a throttled request would otherwise abort a rehearsal halfway
  through with a misleading error. ``--allow-unauthenticated`` is the explicit
  opt-out for local diagnostics and records a warning in the log.
- Every request sends an explicit ``User-Agent``. Python's default
  ``Python-urllib/x.y`` agent is answered with HTTP 403 by the testnet
  endpoint, which is indistinguishable from a bad API key in the error path.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ENDPOINT = "https://testnet.toncenter.com/api/v3"
USER_AGENT = "quasar-b10-reconciliation/2.0 (+https://github.com/Alexkkkkk/QUASAR)"
SCHEMA = "quasar-b10-reconciliation-v2"
REQUIRED_CONTRACTS = ("master", "wallet", "defi", "timelock")
DEFAULT_CONTRACTS = {
    "master": "kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei",
    "wallet": "",
    "defi": "",
    "timelock": "",
}
HARD_FIELDS = ("state", "code_hash")
RAW_ADDRESS = re.compile(r"^(-?\d+):([0-9a-fA-F]{64})$")


def canonical_ton_address(address: str) -> tuple[int, bytes]:
    """Parse raw or user-friendly TON address into its workchain and account ID."""
    if not isinstance(address, str):
        raise ValueError("TON address must be a string")
    address = address.strip()
    raw = RAW_ADDRESS.fullmatch(address)
    if raw:
        workchain = int(raw.group(1))
        if not -128 <= workchain <= 127:
            raise ValueError("raw TON address workchain must fit in a signed byte")
        return workchain, bytes.fromhex(raw.group(2))

    try:
        encoded = address.encode("ascii")
        payload = base64.b64decode(
            encoded + b"=" * (-len(encoded) % 4), altchars=b"-_", validate=True
        )
    except (UnicodeEncodeError, binascii.Error, ValueError) as error:
        raise ValueError("address must be a raw or user-friendly TON address") from error
    if len(payload) != 36:
        raise ValueError("user-friendly TON address must decode to 36 bytes")
    tag = payload[0] & 0x7F
    if tag not in (0x11, 0x51):
        raise ValueError("user-friendly TON address has an unsupported tag")
    checksum = binascii.crc_hqx(payload[:34], 0)
    if payload[34:] != checksum.to_bytes(2, "big"):
        raise ValueError("user-friendly TON address has an invalid checksum")
    return int.from_bytes(payload[1:2], "big", signed=True), payload[2:34]


def validate_unique_contract_addresses(contracts: dict[str, str]) -> None:
    """Reject invalid addresses and aliases of the same TON account."""
    seen: dict[tuple[int, bytes], str] = {}
    for name, address in contracts.items():
        try:
            canonical = canonical_ton_address(address)
        except ValueError as error:
            raise ValueError(f"{name} address is invalid: {error}") from error
        previous = seen.get(canonical)
        if previous:
            raise ValueError(f"{previous} and {name} use the same TON address")
        seen[canonical] = name


def code_hash_from_boc64(code_b64: str) -> str:
    """sha256 of the decoded account code BOC, or "" when the account has no code."""
    if not code_b64:
        return ""
    try:
        code = base64.b64decode(code_b64, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError("code is not valid base64") from error
    return hashlib.sha256(code).hexdigest()


def parse_fingerprint(address: str, info: dict) -> dict:
    """Build a fingerprint dict from an already-parsed toncenter response body."""
    if not isinstance(info, dict):
        raise ValueError("toncenter account information must be a JSON object")
    code = (info.get("code") or "").strip()
    last_transaction_lt = str(info.get("last_transaction_lt") or "")
    if not last_transaction_lt.isdecimal():
        raise ValueError("last_transaction_lt must be a non-negative integer")
    return {
        "address": address,
        "state": info.get("state") or ("active" if code else "uninitialised"),
        "code_hash": code_hash_from_boc64(code),
        "code_length": len(code),
        "balance": int(info.get("balance") or 0),
        "last_transaction_lt": last_transaction_lt,
    }


def build_request(address: str, api_key: str) -> urllib.request.Request:
    """Build the toncenter request with an explicit User-Agent and optional key."""
    query = "addressInformation?" + urllib.parse.urlencode({"address": address, "use_v2": "false"})
    headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
    if api_key:
        headers["X-API-Key"] = api_key
    return urllib.request.Request(f"{ENDPOINT}/{query}", headers=headers)


def resolve_api_key(allow_unauthenticated: bool) -> str:
    """Return the toncenter API key, or fail closed when it is missing."""
    api_key = os.environ.get("TONCENTER_API_KEY", "").strip()
    if api_key:
        return api_key
    if allow_unauthenticated:
        print(
            "::warning::TONCENTER_API_KEY is not set; running unauthenticated because "
            "--allow-unauthenticated was passed (toncenter may throttle this run)",
            file=sys.stderr,
        )
        return ""
    raise RuntimeError(
        "TONCENTER_API_KEY is not set: toncenter v3 throttles anonymous requests "
        "(HTTP 429/403), so a rehearsal capture must not start without it. Export the key, "
        "or pass --allow-unauthenticated for a local diagnostic run."
    )


def fingerprint(address: str, api_key: str) -> dict:
    request = build_request(address, api_key)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            raise RuntimeError(
                f"toncenter returned HTTP {error.code} for {address}: set TONCENTER_API_KEY "
                "(toncenter v3 rejects unauthenticated requests from most networks)"
            ) from error
        raise RuntimeError(f"toncenter returned HTTP {error.code} for {address}") from error
    except (urllib.error.URLError, TimeoutError) as error:
        raise RuntimeError(f"toncenter request failed for {address}: {error}") from error
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise RuntimeError(f"toncenter returned invalid JSON for {address}: {error}") from error
    if not isinstance(payload, dict):
        raise RuntimeError(f"toncenter returned a non-object response for {address}")
    if payload.get("error"):
        raise RuntimeError(f"toncenter error for {address}: {payload['error']}")
    info = payload.get("result", payload)
    if not isinstance(info, dict):
        raise RuntimeError(f"toncenter returned invalid account information for {address}")
    return parse_fingerprint(address, info)


def contracts_from_env() -> tuple[dict[str, str], list[str]]:
    """Resolve the four rehearsal contract addresses.

    Returns the mapping and the list of missing addresses; the caller must
    fail closed when anything is missing.
    """
    mapping = {
        "master": os.environ.get("MASTER_ADDRESS", DEFAULT_CONTRACTS["master"]),
        "wallet": os.environ.get("QSR_WALLET_ADDRESS", ""),
        "defi": os.environ.get("DEFI_ADDRESS", ""),
        "timelock": os.environ.get("TIMELOCK_ADDRESS", ""),
    }
    missing = [name for name in REQUIRED_CONTRACTS if not mapping.get(name, "").strip()]
    resolved = {name: address for name, address in mapping.items() if address.strip()}
    return resolved, missing


def load_baseline(path: Path) -> dict:
    """Load and validate a complete v2 baseline before any network calls."""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError(f"cannot read baseline {path}: {error}") from error
    if not isinstance(payload, dict):
        raise ValueError("baseline must be a JSON object")
    if payload.get("schema") != SCHEMA:
        raise ValueError(
            f"baseline schema is {payload.get('schema')!r}, expected {SCHEMA!r}: "
            "hash semantics changed in v2 (local sha256 of the decoded BOC); re-capture"
        )
    contracts = payload.get("contracts")
    if not isinstance(contracts, dict):
        raise ValueError("baseline.contracts must be an object")
    missing = sorted(set(REQUIRED_CONTRACTS) - set(contracts))
    extra = sorted(set(contracts) - set(REQUIRED_CONTRACTS))
    if missing:
        raise ValueError(
            "baseline does not cover all four rehearsal contracts; missing: " + ", ".join(missing)
        )
    if extra:
        raise ValueError("baseline contains unsupported contracts: " + ", ".join(extra))
    addresses: dict[str, str] = {}
    for name in REQUIRED_CONTRACTS:
        record = contracts[name]
        if not isinstance(record, dict):
            raise ValueError(f"baseline.contracts.{name} must be an object")
        if not isinstance(record.get("address"), str) or not record["address"].strip():
            raise ValueError(f"baseline.contracts.{name}.address must be a non-empty string")
        addresses[name] = record["address"]
        if not isinstance(record.get("state"), str) or not record["state"].strip():
            raise ValueError(f"baseline.contracts.{name}.state must be a non-empty string")
        last_transaction_lt = record.get("last_transaction_lt")
        if not isinstance(last_transaction_lt, str) or not last_transaction_lt.isdecimal():
            raise ValueError(
                f"baseline.contracts.{name}.last_transaction_lt must be a non-negative integer string"
            )
        code_hash = record.get("code_hash")
        if not isinstance(code_hash, str) or (code_hash and len(code_hash) != 64):
            raise ValueError(
                f"baseline.contracts.{name}.code_hash must be empty or 64 hex characters"
            )
        if code_hash and any(char not in "0123456789abcdefABCDEF" for char in code_hash):
            raise ValueError(f"baseline.contracts.{name}.code_hash must be hexadecimal")
        if not isinstance(record.get("balance"), int) or record["balance"] < 0:
            raise ValueError(f"baseline.contracts.{name}.balance must be a non-negative integer")
    validate_unique_contract_addresses(addresses)
    return payload


def capture(args: argparse.Namespace) -> int:
    contracts, missing = contracts_from_env()
    if missing:
        print(
            "::error::B10 covers all four rehearsal contracts; missing addresses for: "
            + ", ".join(missing)
            + " (set MASTER_ADDRESS, QSR_WALLET_ADDRESS, DEFI_ADDRESS, TIMELOCK_ADDRESS)",
            file=sys.stderr,
        )
        return 1
    try:
        validate_unique_contract_addresses(contracts)
    except ValueError as error:
        print(f"::error::B10 contract addresses are invalid: {error}", file=sys.stderr)
        return 1
    try:
        api_key = resolve_api_key(args.allow_unauthenticated)
    except RuntimeError as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1
    try:
        snapshot = {name: fingerprint(address, api_key) for name, address in contracts.items()}
    except (RuntimeError, ValueError) as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1
    payload = {"schema": SCHEMA, "contracts": snapshot}
    target = Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"[b10] captured {len(snapshot)} contract fingerprints into {target}")
    return 0


def compare(args: argparse.Namespace) -> int:
    try:
        api_key = resolve_api_key(args.allow_unauthenticated)
    except RuntimeError as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1
    try:
        baseline = load_baseline(Path(args.baseline))["contracts"]
    except ValueError as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1

    failures: list[str] = []
    rows: list[tuple[str, str, str, str, str, str, str]] = []

    try:
        for name, before in baseline.items():
            after = fingerprint(before["address"], api_key)
            for field in HARD_FIELDS:
                if before.get(field) != after.get(field):
                    failures.append(
                        f"{name}.{field} changed: {before.get(field)!r} -> {after.get(field)!r}"
                    )
            balance_delta = after["balance"] - before["balance"]
            last_lt_before = int(before["last_transaction_lt"])
            last_lt_after = int(after["last_transaction_lt"])
            rows.append(
                (
                    name,
                    str(before["balance"]),
                    str(after["balance"]),
                    f"{balance_delta:+d}",
                    str(last_lt_before),
                    str(last_lt_after),
                    f"{last_lt_after - last_lt_before:+d}",
                )
            )
    except (RuntimeError, ValueError) as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1

    lines = [
        "| Contract | Balance before | Balance after | Delta (nanoTON) | Last tx LT before | Last tx LT after | Delta (LT) |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    lines += [
        f"| {name} | {balance_before} | {balance_after} | {balance_delta} | "
        f"{lt_before} | {lt_after} | {lt_delta} |"
        for name, balance_before, balance_after, balance_delta, lt_before, lt_after, lt_delta in rows
    ]
    print("\n".join(lines))
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write("## B10 reconciliation\n\n" + "\n".join(lines) + "\n")

    if failures:
        for failure in failures:
            print(f"::error::unexplained delta: {failure}", file=sys.stderr)
        return 1
    print("[b10] no state or code deltas: reconciliation diff is empty")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    capture_parser = subparsers.add_parser("capture")
    capture_parser.add_argument("--out", default="artifacts/b10-pre.json")
    compare_parser = subparsers.add_parser("compare")
    compare_parser.add_argument("--baseline", default="artifacts/b10-pre.json")
    for subparser in (capture_parser, compare_parser):
        subparser.add_argument(
            "--allow-unauthenticated",
            action="store_true",
            help="run without TONCENTER_API_KEY (local diagnostics only; may be throttled)",
        )
    args = parser.parse_args(argv)
    return capture(args) if args.command == "capture" else compare(args)


if __name__ == "__main__":
    sys.exit(main())
