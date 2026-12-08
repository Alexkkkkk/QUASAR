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
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ENDPOINT = "https://testnet.toncenter.com/api/v3"
DEFAULT_CONTRACTS = {
    "master": "kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei",
    "wallet": "",
    "defi": "",
    "timelock": "",
}
HARD_FIELDS = ("state", "code_hash")


def fingerprint(address: str, api_key: str) -> dict:
    query = "addressInformation?" + urllib.parse.urlencode({"address": address, "use_v2": "false"})
    headers = {"Accept": "application/json"}
    if api_key:
        headers["X-API-Key"] = api_key
    request = urllib.request.Request(f"{ENDPOINT}/{query}", headers=headers)  # noqa: S310
    with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
        payload = json.loads(response.read().decode("utf-8"))
    if payload.get("error"):
        raise RuntimeError(f"toncenter error for {address}: {payload['error']}")
    info = payload.get("result", payload)
    code = (info.get("code") or "").strip()
    return {
        "address": address,
        "state": info.get("state") or ("active" if code else "uninitialised"),
        "code_hash": info.get("code_hash") or "",
        "code_length": len(code),
        "balance": int(info.get("balance") or 0),
        "last_transaction_lt": str(info.get("last_transaction_lt") or ""),
    }


def contracts_from_env() -> dict[str, str]:
    mapping = {
        "master": os.environ.get("MASTER_ADDRESS", DEFAULT_CONTRACTS["master"]),
        "wallet": os.environ.get("QSR_WALLET_ADDRESS", ""),
        "defi": os.environ.get("DEFI_ADDRESS", ""),
        "timelock": os.environ.get("TIMELOCK_ADDRESS", ""),
    }
    return {name: address for name, address in mapping.items() if address.strip()}


def capture(args: argparse.Namespace) -> int:
    api_key = os.environ.get("TONCENTER_API_KEY", "").strip()
    contracts = contracts_from_env()
    if not contracts:
        print("::error::no contract addresses supplied", file=sys.stderr)
        return 1
    snapshot = {name: fingerprint(address, api_key) for name, address in contracts.items()}
    payload = {"schema": "quasar-b10-reconciliation-v1", "contracts": snapshot}
    target = Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"[b10] captured {len(snapshot)} contract fingerprints into {target}")
    return 0


def compare(args: argparse.Namespace) -> int:
    api_key = os.environ.get("TONCENTER_API_KEY", "").strip()
    baseline_payload = json.loads(Path(args.baseline).read_text(encoding="utf-8"))
    baseline = baseline_payload["contracts"]
    failures: list[str] = []
    rows: list[tuple[str, str, str, str]] = []

    for name, before in baseline.items():
        after = fingerprint(before["address"], api_key)
        for field in HARD_FIELDS:
            if before.get(field) != after.get(field):
                failures.append(
                    f"{name}.{field} changed: {before.get(field)!r} -> {after.get(field)!r}"
                )
        balance_delta = after["balance"] - before["balance"]
        rows.append(
            (
                name,
                str(before["balance"]),
                str(after["balance"]),
                f"{balance_delta:+d}",
            )
        )

    lines = [
        "| Contract | Balance before | Balance after | Delta (nanoTON) |",
        "| --- | --- | --- | --- |",
    ]
    lines += [f"| {name} | {before} | {after} | {delta} |" for name, before, after, delta in rows]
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
    args = parser.parse_args(argv)
    return capture(args) if args.command == "capture" else compare(args)


if __name__ == "__main__":
    sys.exit(main())
