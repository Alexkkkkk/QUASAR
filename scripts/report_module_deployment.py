"""Fail-closed post-broadcast check for the three testnet modules.

The module deployment workflow calls this immediately after the broadcasts. It
confirms that every derived address really carries code on TON testnet and that
the timelock reports the policy delay, so a silently uninitialised (dead) module
cannot be reported as deployed. Exit code is non-zero whenever the evidence is
missing, malformed or below policy.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.parse
import urllib.request

ENDPOINT = "https://testnet.toncenter.com/api/v3"
POLICY_MIN_DELAY = 259200
RETRIES = 6
RETRY_DELAY_SECONDS = 10
MODULES = (
    ("QuasarWallet", "QSR_WALLET_ADDRESS"),
    ("QuasarDeFi", "DEFI_ADDRESS"),
    ("QuasarAdminTimelock", "TIMELOCK_ADDRESS"),
)


def _request(query: str) -> dict:
    api_key = os.environ.get("TONCENTER_API_KEY", "").strip()
    headers = {"Accept": "application/json"}
    if api_key:
        headers["X-API-Key"] = api_key
    url = f"{ENDPOINT}/{query}"
    request = urllib.request.Request(url, headers=headers)  # noqa: S310 - fixed https host
    with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
        payload = json.loads(response.read().decode("utf-8"))
    if payload.get("error"):
        raise RuntimeError(f"toncenter error: {payload['error']}")
    return payload


def _retry(query: str) -> dict:
    last: Exception | None = None
    for attempt in range(1, RETRIES + 1):
        try:
            return _request(query)
        except Exception as error:  # noqa: BLE001 - surfaced after the final attempt
            last = error
            print(f"[report] attempt {attempt}/{RETRIES} failed: {error}", file=sys.stderr)
            if attempt < RETRIES:
                time.sleep(RETRY_DELAY_SECONDS)
    raise RuntimeError(f"toncenter request failed after {RETRIES} attempts: {last}")


def _address_information(address: str) -> dict:
    query = "addressInformation?" + urllib.parse.urlencode({"address": address, "use_v2": "false"})
    return _retry(query)


def _min_delay(address: str) -> int | None:
    query = "runGetMethod?" + urllib.parse.urlencode(
        {"address": address, "method": "get_min_delay", "stack": "[]"}
    )
    payload = _retry(query)
    stack = payload.get("stack") or []
    if not stack:
        return None
    value = stack[0]
    if isinstance(value, dict) and "value" in value:
        return int(value["value"], 16) if isinstance(value["value"], str) else int(value["value"])
    return None


def main() -> int:
    problems: list[str] = []
    rows: list[tuple[str, str, str, str]] = []

    for name, variable in MODULES:
        address = os.environ.get(variable, "").strip()
        if not address:
            problems.append(f"{name}: {variable} is empty")
            continue
        info = _address_information(address)
        code = (info.get("code") or "").strip()
        balance = info.get("balance", "?")
        if not code:
            problems.append(f"{name}: no code at {address} (uninitialised account)")
            rows.append((name, address, balance, "NO CODE"))
            continue
        rows.append((name, address, balance, f"active, {len(code)} b64 chars"))

        if name == "QuasarAdminTimelock":
            delay = _min_delay(address)
            if delay is None:
                problems.append(f"{name}: get_min_delay returned no value")
            elif delay < POLICY_MIN_DELAY:
                problems.append(f"{name}: min delay {delay} s is below policy {POLICY_MIN_DELAY} s")
            else:
                rows.append((f"{name} get_min_delay", address, str(delay), "policy OK"))

    lines = [
        "| Module | Address | Balance (nanoTON) | State |",
        "| --- | --- | --- | --- |",
    ]
    lines += [f"| {name} | `{address}` | {balance} | {state} |" for name, address, balance, state in rows]
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write("## Module on-chain verification\n\n" + "\n".join(lines) + "\n")
    print("\n".join(lines))

    if problems:
        for problem in problems:
            print(f"::error::{problem}", file=sys.stderr)
        return 1
    print("[report] all three modules are live on testnet and the timelock meets policy")
    return 0


if __name__ == "__main__":
    sys.exit(main())
