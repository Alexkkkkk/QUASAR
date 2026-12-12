#!/usr/bin/env python3
"""Live verification of the F-6.1 path-(a) signer matrix (network, fail-closed).

`scripts/check_f61_decided.py` is deterministic and offline: it only validates
that a decision is recorded and internally well-formed.  That means a hand-typed
`address` plus a 64-hex string satisfies it.  This script closes that gap: for
`decision: EXTERNAL_MULTISIG` it re-derives the facts from the chain.

Per role it requires:
  * the account exists and is `active` (not uninit / frozen / nonexistent);
  * the balance is non-zero — a never-funded placeholder is not a deployed
    custody contract;
  * at least one multisig-specific get-method answers with exit code 0, so a
    jetton master, an NFT collection or a single-key wallet is rejected even if
    someone labels it `kind: multisig`;
  * the recorded `code_hash` equals the representation hash recomputed from the
    code BOC the public endpoint returns.

Any network failure fails closed: an unverifiable claim is not an accepted claim.
No key material is read, nothing is signed, no transaction is sent.

Usage:
    python3 scripts/verify_f61_live.py
    python3 scripts/verify_f61_live.py --file docs/gate6/signer-enforcement.json
"""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DECISION_FILE = ROOT / "docs" / "gate6" / "signer-enforcement.json"
HASHER = ROOT / "scripts" / "ton_code_hash.mjs"
ROLES = ("owner/admin", "emergency guardian", "treasury", "AI oracle")
EOA_KINDS = {"eoa", "wallet", "externally_owned_account", "single", "single-key"}
# Get-methods that only a multisig wallet implements.  A jetton master exposes
# get_jetton_data, an NFT collection get_collection_data, a v4 wallet seqno /
# get_public_key — none of those is a threshold over a signer set.
MULTISIG_METHODS = (
    "get_multisig_data",
    "get_threshold",
    "get_signers",
    "get_proposers",
    "get_approvers",
    "get_wallets",
)
TONCENTER = "https://toncenter.com/api/v3"


class CheckFailed(RuntimeError):
    """A claim about a role wallet could not be confirmed against the chain."""


def http_json(url: str, payload: dict | None = None, timeout: int = 20) -> dict:
    """Small JSON transport, injectable in tests by replacing this name."""
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise CheckFailed(f"network request failed for {url}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise CheckFailed(f"endpoint returned non-JSON for {url}: {exc}") from exc


def account(address: str) -> dict:
    payload = http_json(f"{TONCENTER}/addressInformation?address={address}&use_v2=true")
    info = payload.get("result", payload)
    if not isinstance(info, dict) or not info:
        raise CheckFailed(f"{address}: endpoint returned no account information")
    return info


def run_method(address: str, method: str) -> dict:
    return http_json(
        f"{TONCENTER}/runGetMethod",
        {"address": address, "method": method, "stack": []},
    )


def code_hash_from_code(code_b64: str) -> str:
    """Recompute the code cell representation hash with the proof-carrying hasher."""
    try:
        raw = base64.b64decode(code_b64, validate=True)
    except (ValueError, TypeError) as exc:
        raise CheckFailed(f"endpoint code field is not valid base64: {exc}") from exc
    with tempfile.NamedTemporaryFile("wb", suffix=".boc", delete=False) as handle:
        handle.write(raw)
        path = Path(handle.name)
    document = {"result": {"code": base64.b64encode(raw).decode("ascii")}}
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as handle:
        json.dump(document, handle)
        json_path = Path(handle.name)
    try:
        if not HASHER.exists():
            raise CheckFailed(f"missing hasher: {HASHER.relative_to(ROOT)}")
        completed = subprocess.run(
            ["node", str(HASHER), "--toncenter-json", str(json_path)],
            capture_output=True,
            text=True,
            timeout=60,
            cwd=ROOT,
        )
        if completed.returncode != 0:
            raise CheckFailed(f"hasher failed: {completed.stderr.strip() or completed.returncode}")
        parsed = json.loads(completed.stdout)
    except FileNotFoundError as exc:
        raise CheckFailed("node is required to recompute code_hash and was not found") from exc
    except subprocess.TimeoutExpired as exc:
        raise CheckFailed("hasher timed out") from exc
    finally:
        path.unlink(missing_ok=True)
        json_path.unlink(missing_ok=True)
    digest = str(parsed.get("cellRepresentationHash") or "")
    if len(digest) != 64:
        raise CheckFailed("hasher returned no 64-hex representation hash")
    return digest


def verify_role(role: str, record: dict) -> dict:
    """Confirm one role wallet against the chain and return the observed facts."""
    address = str(record.get("address") or "").strip()
    kind = str(record.get("kind") or "").strip().lower()
    recorded_hash = str(record.get("code_hash") or "").strip().lower()
    if not address:
        raise CheckFailed(f"{role}: multisig address is missing")
    if kind in EOA_KINDS:
        raise CheckFailed(f"{role}: kind={kind or '—'} is a single-key wallet, not a multisig")

    info = account(address)
    status = str(info.get("status") or "").lower()
    if status != "active":
        raise CheckFailed(f"{role}: account status is {status or 'unknown'}, expected active")
    try:
        balance = int(info.get("balance") or 0)
    except (TypeError, ValueError) as exc:
        raise CheckFailed(f"{role}: unreadable balance: {exc}") from exc
    if balance <= 0:
        raise CheckFailed(f"{role}: balance is 0 — an unfunded placeholder is not custody")

    answering = []
    for method in MULTISIG_METHODS:
        try:
            response = run_method(address, method)
        except CheckFailed:
            continue
        if int(response.get("exit_code", -1)) == 0 and response.get("stack"):
            answering.append(method)
    if not answering:
        raise CheckFailed(
            f"{role}: none of {', '.join(MULTISIG_METHODS)} answers — the account is not a "
            "multisig wallet (jetton master, collection or single-key wallet rejected)"
        )

    code = str(info.get("code") or "")
    if not code:
        raise CheckFailed(f"{role}: account exposes no code cell")
    live_hash = code_hash_from_code(code)
    if live_hash != recorded_hash:
        raise CheckFailed(
            f"{role}: recorded code_hash {recorded_hash or '—'} does not match the live code "
            f"hash {live_hash}"
        )
    return {
        "role": role,
        "address": address,
        "status": status,
        "balance": balance,
        "multisig_methods": answering,
        "code_hash": live_hash,
    }


def verify(data: dict) -> tuple[list[dict], list[str]]:
    """Return (verified roles, errors). Non-empty errors means do not trust it."""
    decision = str(data.get("decision") or "").upper()
    if decision != "EXTERNAL_MULTISIG":
        return [], []
    roles = data.get("roles") if isinstance(data.get("roles"), dict) else {}
    observed: list[dict] = []
    errors: list[str] = []
    # Separation of duties is a property of the file, not of the network: a
    # duplicated address is rejected even if every lookup then fails.
    claimed: dict[str, list[str]] = {}
    for role in ROLES:
        record = roles.get(role)
        if isinstance(record, dict):
            address = str(record.get("address") or "").strip()
            if address:
                claimed.setdefault(address, []).append(role)
    duplicated = {a: rs for a, rs in claimed.items() if len(rs) > 1}
    for address, holders in duplicated.items():
        errors.append(
            f"address {address} duplicates between {', '.join(holders)} — policy §2.2: one key "
            "set may not serve two roles"
        )
    for role in ROLES:
        record = roles.get(role)
        if not isinstance(record, dict):
            errors.append(f"{role}: missing role record")
            continue
        address = str(record.get("address") or "").strip()
        if address and address in duplicated:
            continue
        try:
            observed.append(verify_role(role, record))
        except CheckFailed as exc:
            errors.append(str(exc))
    return observed, errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, default=DECISION_FILE)
    args = parser.parse_args()

    try:
        data = json.loads(args.file.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"::error::missing decision file: {args.file}", file=sys.stderr)
        return 1
    except json.JSONDecodeError as exc:
        print(f"::error::invalid JSON in {args.file}: {exc}", file=sys.stderr)
        return 1

    decision = str(data.get("decision") or "").upper()
    if decision != "EXTERNAL_MULTISIG":
        print(
            f"F-6.1 decision is {decision or 'MISSING'}: path (a) not claimed, "
            "no live wallet verification required"
        )
        return 0

    observed, errors = verify(data)
    for row in observed:
        print(
            f"[ok] {row['role']}: {row['address']} active, balance {row['balance']}, "
            f"multisig methods {', '.join(row['multisig_methods'])}, "
            f"code_hash {row['code_hash']}"
        )
    if errors:
        for err in errors:
            print(f"::error::F-6.1 live verification: {err}", file=sys.stderr)
        return 1
    print(f"F-6.1 live verification passed for {len(observed)} role wallets")
    return 0


if __name__ == "__main__":
    sys.exit(main())
