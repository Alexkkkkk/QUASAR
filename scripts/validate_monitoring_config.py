#!/usr/bin/env python3
"""Validate the provider-neutral, read-only monitoring reference config."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

REQUIRED_CONTRACTS = {"master", "wallet", "defi", "adminTimelock"}
REQUIRED_MONITORS = {"jetton-supply", "timelock-delay", "self-freshness"}
ALLOWED_SEVERITIES = {"critical", "high", "medium", "low"}
PLACEHOLDERS = {"", "TODO", "TBD", "REPLACE_ME", "UNKNOWN"}


def fail(message: str) -> ValueError:
    return ValueError(f"monitoring config: {message}")


def object_value(value: Any, field: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise fail(f"{field} must be an object")
    return value


def validate(config: dict[str, Any]) -> dict[str, Any]:
    if config.get("schemaVersion") != 1:
        raise fail("schemaVersion must be 1")
    if config.get("network") != "testnet":
        raise fail("network must be testnet")

    api = object_value(config.get("api"), "api")
    endpoint = api.get("toncenter")
    if not isinstance(endpoint, str) or not endpoint.startswith("https://"):
        raise fail("api.toncenter must use HTTPS")
    if not isinstance(api.get("rateLimitPerSec"), (int, float)) or api["rateLimitPerSec"] <= 0:
        raise fail("api.rateLimitPerSec must be positive")
    if not isinstance(api.get("staleAfterCycles"), int) or api["staleAfterCycles"] < 1:
        raise fail("api.staleAfterCycles must be a positive integer")

    contracts = object_value(config.get("contracts"), "contracts")
    if set(contracts) != REQUIRED_CONTRACTS:
        missing = sorted(REQUIRED_CONTRACTS - set(contracts))
        extra = sorted(set(contracts) - REQUIRED_CONTRACTS)
        details = []
        if missing:
            details.append("missing: " + ", ".join(missing))
        if extra:
            details.append("unsupported: " + ", ".join(extra))
        raise fail("contracts keys mismatch (" + "; ".join(details) + ")")
    for name, record in contracts.items():
        if record is None:
            continue
        record = object_value(record, f"contracts.{name}")
        address = record.get("address")
        if address is not None and (not isinstance(address, str) or address in PLACEHOLDERS):
            raise fail(f"contracts.{name}.address must be null or a final address")

    role_wallets = object_value(config.get("roleWallets"), "roleWallets")
    if set(role_wallets) - {"owner", "guardian", "treasury", "oracle", "$comment"}:
        raise fail("roleWallets contains unsupported fields")
    for name in ("owner", "guardian", "treasury", "oracle"):
        if role_wallets.get(name) is not None and not isinstance(role_wallets[name], str):
            raise fail(f"roleWallets.{name} must be null or a string")

    monitors = config.get("monitors")
    if not isinstance(monitors, list) or not monitors:
        raise fail("monitors must be a non-empty array")
    ids: set[str] = set()
    for index, monitor in enumerate(monitors):
        monitor = object_value(monitor, f"monitors[{index}]")
        monitor_id = monitor.get("id")
        if not isinstance(monitor_id, str) or not monitor_id or monitor_id in ids:
            raise fail(f"monitors[{index}].id must be unique and non-empty")
        ids.add(monitor_id)
        cadence = monitor.get("cadenceSec")
        if not isinstance(cadence, int) or cadence < 1:
            raise fail(f"monitors[{index}].cadenceSec must be a positive integer")
        alert = object_value(monitor.get("alert"), f"monitors[{index}].alert")
        if not isinstance(alert.get("on"), str) or not alert["on"]:
            raise fail(f"monitors[{index}].alert.on must be non-empty")
        if alert.get("severity") not in ALLOWED_SEVERITIES:
            raise fail(f"monitors[{index}].alert.severity is unsupported")

    if not ids >= REQUIRED_MONITORS:
        raise fail("required monitors are missing: " + ", ".join(sorted(REQUIRED_MONITORS - ids)))
    freshness = next(m for m in monitors if m["id"] == "self-freshness")
    if (
        freshness.get("target") != "monitor"
        or freshness["alert"].get("on") != "fetch_failure_stale"
    ):
        raise fail("self-freshness must alert on fetch_failure_stale for the monitor target")

    evidence = object_value(config.get("evidence"), "evidence")
    if not isinstance(evidence.get("writeTo"), str) or not evidence["writeTo"]:
        raise fail("evidence.writeTo must be non-empty")
    if not isinstance(evidence.get("retentionDays"), int) or evidence["retentionDays"] < 1:
        raise fail("evidence.retentionDays must be a positive integer")
    return config


def main(argv: list[str] | None = None) -> int:
    path = Path((argv or sys.argv[1:])[0]) if (argv or sys.argv[1:]) else None
    if path is None:
        print("usage: validate_monitoring_config.py <monitoring.json>", file=sys.stderr)
        return 2
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        validate(object_value(value, "config"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1
    print(f"[monitoring] valid read-only config: {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
