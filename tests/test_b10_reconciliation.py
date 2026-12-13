"""Fail-closed guarantees of scripts/b10_reconciliation.py (B10 evidence tool).

These tests are offline: they never touch the network. They pin the local
code-hash semantics and the coverage/schema guards added after the 2026-12-09
live verification found that toncenter v3 ``addressInformation`` does not
return a ``code_hash`` field, which made the hard check vacuous.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[1]
SCRIPT = REPO / "scripts" / "b10_reconciliation.py"

sys.path.insert(0, str(REPO))

from scripts.b10_reconciliation import (
    REQUIRED_CONTRACTS,
    SCHEMA,
    USER_AGENT,
    build_request,
    canonical_ton_address,
    code_hash_from_boc64,
    compare,
    contracts_from_env,
    load_baseline,
    parse_fingerprint,
    resolve_api_key,
    validate_unique_contract_addresses,
)


def raw_address(index: int) -> str:
    return f"0:{index:064x}"


def friendly_address(raw: str, *, testnet: bool = False, bounceable: bool = True) -> str:
    workchain_text, account_hex = raw.split(":", 1)
    tag = 0x11 if bounceable else 0x51
    if testnet:
        tag |= 0x80
    payload = (
        bytes([tag])
        + int(workchain_text).to_bytes(1, "big", signed=True)
        + bytes.fromhex(account_hex)
    )
    crc = binascii.crc_hqx(payload, 0).to_bytes(2, "big")
    return base64.urlsafe_b64encode(payload + crc).decode("ascii").rstrip("=")


class CodeHashTests(unittest.TestCase):
    def test_hash_is_local_sha256_of_decoded_boc(self) -> None:
        boc = bytes(range(64))
        expected = hashlib.sha256(boc).hexdigest()
        self.assertEqual(code_hash_from_boc64(base64.b64encode(boc).decode()), expected)

    def test_empty_code_yields_empty_hash(self) -> None:
        self.assertEqual(code_hash_from_boc64(""), "")

    def test_invalid_base64_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "valid base64"):
            code_hash_from_boc64("not base64!")

    def test_fingerprint_never_trusts_a_code_hash_field(self) -> None:
        # The endpoint response does not carry code_hash; even if some proxy
        # injected a wrong one, the fingerprint must use the decoded BOC.
        boc = b"\x01\x02\x03"
        info = {
            "code": base64.b64encode(boc).decode(),
            "code_hash": "deadbeef",
            "balance": "7",
            "last_transaction_lt": "42",
        }
        fp = parse_fingerprint("kQTest", info)
        self.assertEqual(fp["code_hash"], hashlib.sha256(boc).hexdigest())
        self.assertNotEqual(fp["code_hash"], "deadbeef")
        self.assertEqual(fp["balance"], 7)
        self.assertEqual(fp["last_transaction_lt"], "42")
        self.assertEqual(fp["state"], "active")

    def test_fingerprint_without_code_is_uninitialised(self) -> None:
        fp = parse_fingerprint("kQTest", {"code": "", "balance": "0", "last_transaction_lt": "0"})
        self.assertEqual(fp["state"], "uninitialised")
        self.assertEqual(fp["code_hash"], "")


class TransportTests(unittest.TestCase):
    def test_request_sends_explicit_user_agent(self) -> None:
        request = build_request("kQTest", "secret-key")
        self.assertEqual(request.get_header("User-agent"), USER_AGENT)
        self.assertNotIn("Python-urllib", USER_AGENT)
        self.assertEqual(request.get_header("X-api-key"), "secret-key")
        self.assertEqual(request.get_header("Accept"), "application/json")

    def test_request_omits_api_key_header_when_key_is_empty(self) -> None:
        request = build_request("kQTest", "")
        self.assertIsNone(request.get_header("X-api-key"))
        self.assertEqual(request.get_header("User-agent"), USER_AGENT)

    def test_missing_api_key_fails_closed_by_default(self) -> None:
        import os

        saved = os.environ.pop("TONCENTER_API_KEY", None)
        try:
            with self.assertRaisesRegex(RuntimeError, "TONCENTER_API_KEY"):
                resolve_api_key(False)
        finally:
            if saved is not None:
                os.environ["TONCENTER_API_KEY"] = saved

    def test_unauthenticated_opt_out_is_explicit(self) -> None:
        import os

        saved = os.environ.pop("TONCENTER_API_KEY", None)
        try:
            self.assertEqual(resolve_api_key(True), "")
        finally:
            if saved is not None:
                os.environ["TONCENTER_API_KEY"] = saved


class CoverageGuardTests(unittest.TestCase):
    def run_capture(
        self, env_extra: dict[str, str], extra_args: list[str] | None = None
    ) -> subprocess.CompletedProcess:
        import os

        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("MASTER_", "QSR_", "DEFI_", "TIMELOCK_", "TONCENTER_"))
        }
        env.update(env_extra)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "b10-pre.json"
            proc = subprocess.run(
                [sys.executable, str(SCRIPT), "capture", "--out", str(out), *(extra_args or [])],
                capture_output=True,
                text=True,
                env=env,
                timeout=60,
            )
            return proc, out

    def test_capture_fails_closed_without_all_four_addresses(self) -> None:
        # Only master has a default; the other three must be required.
        proc, _out = self.run_capture({})
        self.assertNotEqual(proc.returncode, 0, "capture must fail without all four addresses")
        self.assertNotIn("captured", proc.stdout)
        for name in ("wallet", "defi", "timelock"):
            self.assertIn(name, proc.stderr)

    def test_missing_env_names_are_reported(self) -> None:
        resolved, missing = contracts_from_env()
        self.assertEqual(sorted(missing), ["defi", "timelock", "wallet"])
        self.assertIn("master", resolved)

    def test_required_contract_set_covers_all_four(self) -> None:
        self.assertEqual(set(REQUIRED_CONTRACTS), {"master", "wallet", "defi", "timelock"})

    def test_capture_refuses_to_start_without_api_key(self) -> None:
        # A rehearsal capture must not half-run on anonymous, throttled traffic.
        # This check happens before any network call, so the test stays offline.
        proc, out = self.run_capture(
            {
                "QSR_WALLET_ADDRESS": raw_address(2),
                "DEFI_ADDRESS": raw_address(3),
                "TIMELOCK_ADDRESS": raw_address(4),
            }
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("TONCENTER_API_KEY", proc.stderr)
        self.assertFalse(out.exists(), "no snapshot may be written without an API key")

    def test_capture_rejects_raw_and_friendly_aliases_before_network_access(self) -> None:
        duplicate = raw_address(1)
        proc, out = self.run_capture(
            {
                "MASTER_ADDRESS": duplicate,
                "QSR_WALLET_ADDRESS": friendly_address(duplicate, testnet=True),
                "DEFI_ADDRESS": raw_address(3),
                "TIMELOCK_ADDRESS": raw_address(4),
            }
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("same TON address", proc.stderr)
        self.assertFalse(out.exists())


class SchemaGuardTests(unittest.TestCase):
    def complete_baseline(self) -> dict:
        return {
            "schema": SCHEMA,
            "contracts": {
                name: {
                    "address": raw_address(index),
                    "state": "active",
                    "code_hash": "a" * 64,
                    "balance": 0,
                    "last_transaction_lt": "10",
                }
                for index, name in enumerate(REQUIRED_CONTRACTS, start=1)
            },
        }

    def test_baseline_rejects_duplicate_raw_and_friendly_aliases(self) -> None:
        payload = self.complete_baseline()
        payload["contracts"]["wallet"]["address"] = friendly_address(raw_address(1), testnet=True)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "b10-pre.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "same TON address"):
                load_baseline(path)

    def test_friendly_address_flags_do_not_change_canonical_account(self) -> None:
        raw = raw_address(9)
        mainnet_bounceable = friendly_address(raw)
        testnet_non_bounceable = friendly_address(raw, testnet=True, bounceable=False)
        self.assertEqual(canonical_ton_address(raw), canonical_ton_address(mainnet_bounceable))
        self.assertEqual(canonical_ton_address(raw), canonical_ton_address(testnet_non_bounceable))
        with self.assertRaisesRegex(ValueError, "same TON address"):
            validate_unique_contract_addresses({"master": raw, "wallet": testnet_non_bounceable})

    def test_baseline_rejects_invalid_friendly_address_checksum(self) -> None:
        payload = self.complete_baseline()
        valid = friendly_address(raw_address(1))
        payload["contracts"]["master"]["address"] = valid[:-1] + ("A" if valid[-1] != "A" else "B")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "b10-pre.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "checksum"):
                load_baseline(path)

    def test_baseline_rejects_unsupported_contract(self) -> None:
        payload = self.complete_baseline()
        payload["contracts"]["unknown"] = payload["contracts"]["master"]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "b10-pre.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "unsupported contracts"):
                load_baseline(path)

    def test_baseline_rejects_malformed_fingerprint(self) -> None:
        payload = self.complete_baseline()
        payload["contracts"]["defi"]["code_hash"] = "not-a-hash"
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "b10-pre.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "code_hash"):
                load_baseline(path)

    def test_baseline_requires_last_transaction_lt(self) -> None:
        payload = self.complete_baseline()
        del payload["contracts"]["wallet"]["last_transaction_lt"]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "b10-pre.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "last_transaction_lt"):
                load_baseline(path)

    def test_compare_reports_balance_and_transaction_lt_deltas(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            baseline_path = Path(tmp) / "b10-pre.json"
            payload = self.complete_baseline()
            payload["contracts"]["master"].update(
                {"address": raw_address(1), "balance": 2, "last_transaction_lt": "100"}
            )
            baseline_path.write_text(json.dumps(payload), encoding="utf-8")
            after = {
                "address": raw_address(1),
                "state": "active",
                "code_hash": "a" * 64,
                "balance": 7,
                "last_transaction_lt": "115",
            }
            output = io.StringIO()
            args = SimpleNamespace(baseline=str(baseline_path), allow_unauthenticated=True)
            with (
                patch("scripts.b10_reconciliation.resolve_api_key", return_value=""),
                patch("scripts.b10_reconciliation.fingerprint", return_value=after),
                redirect_stdout(output),
            ):
                result = compare(args)
            self.assertEqual(result, 0)
            self.assertIn("Last tx LT before | Last tx LT after | Delta (LT)", output.getvalue())
            self.assertIn("| master | 2 | 7 | +5 | 100 | 115 | +15 |", output.getvalue())

    def test_compare_rejects_v1_baseline(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            baseline = Path(tmp) / "b10-pre.json"
            baseline.write_text(
                json.dumps(
                    {
                        "schema": "quasar-b10-reconciliation-v1",
                        "contracts": {"master": {"address": "kQTest"}},
                    }
                ),
                encoding="utf-8",
            )
            proc = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "compare",
                    "--baseline",
                    str(baseline),
                    "--allow-unauthenticated",
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn(SCHEMA, proc.stderr)

    def test_compare_rejects_incomplete_baseline(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            baseline = Path(tmp) / "b10-pre.json"
            baseline.write_text(
                json.dumps({"schema": SCHEMA, "contracts": {"master": {"address": "kQTest"}}}),
                encoding="utf-8",
            )
            proc = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "compare",
                    "--baseline",
                    str(baseline),
                    "--allow-unauthenticated",
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("wallet", proc.stderr)


if __name__ == "__main__":
    unittest.main()
