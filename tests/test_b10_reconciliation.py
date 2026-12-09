"""Fail-closed guarantees of scripts/b10_reconciliation.py (B10 evidence tool).

These tests are offline: they never touch the network. They pin the local
code-hash semantics and the coverage/schema guards added after the 2026-12-09
live verification found that toncenter v3 ``addressInformation`` does not
return a ``code_hash`` field, which made the hard check vacuous.
"""

from __future__ import annotations

import base64
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SCRIPT = REPO / "scripts" / "b10_reconciliation.py"

sys.path.insert(0, str(REPO))

from scripts.b10_reconciliation import (
    REQUIRED_CONTRACTS,
    SCHEMA,
    code_hash_from_boc64,
    contracts_from_env,
    load_baseline,
    parse_fingerprint,
)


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
        info = {"code": base64.b64encode(boc).decode(), "code_hash": "deadbeef", "balance": "7"}
        fp = parse_fingerprint("kQTest", info)
        self.assertEqual(fp["code_hash"], hashlib.sha256(boc).hexdigest())
        self.assertNotEqual(fp["code_hash"], "deadbeef")
        self.assertEqual(fp["balance"], 7)
        self.assertEqual(fp["state"], "active")

    def test_fingerprint_without_code_is_uninitialised(self) -> None:
        fp = parse_fingerprint("kQTest", {"code": "", "balance": "0"})
        self.assertEqual(fp["state"], "uninitialised")
        self.assertEqual(fp["code_hash"], "")


class CoverageGuardTests(unittest.TestCase):
    def run_capture(self, env_extra: dict[str, str]) -> subprocess.CompletedProcess:
        import os

        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("MASTER_", "QSR_", "DEFI_", "TIMELOCK_"))
        }
        env.update(env_extra)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "b10-pre.json"
            proc = subprocess.run(
                [sys.executable, str(SCRIPT), "capture", "--out", str(out)],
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


class SchemaGuardTests(unittest.TestCase):
    def complete_baseline(self) -> dict:
        return {
            "schema": SCHEMA,
            "contracts": {
                name: {
                    "address": f"kQ{name}",
                    "state": "active",
                    "code_hash": "a" * 64,
                    "balance": 0,
                }
                for name in REQUIRED_CONTRACTS
            },
        }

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
                [sys.executable, str(SCRIPT), "compare", "--baseline", str(baseline)],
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
                [sys.executable, str(SCRIPT), "compare", "--baseline", str(baseline)],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("wallet", proc.stderr)


if __name__ == "__main__":
    unittest.main()
