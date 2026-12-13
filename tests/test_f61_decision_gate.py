"""Tests for the fail-closed F-6.1 decision gate."""

from __future__ import annotations

import copy
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODULE_PATH = ROOT / "scripts" / "check_f61_decided.py"
spec = importlib.util.spec_from_file_location("check_f61_decided", MODULE_PATH)
assert spec and spec.loader
f61 = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = f61
spec.loader.exec_module(f61)


HASH = "a" * 64


def external_multisig() -> dict:
    return {
        "decision": "EXTERNAL_MULTISIG",
        "roles": {
            role: {
                "address": f"EQ_{index}",
                "kind": "multisig",
                "code_hash": HASH,
                "threshold": threshold,
            }
            for index, (role, threshold) in enumerate(
                (
                    ("owner/admin", "3-of-5"),
                    ("emergency guardian", "2-of-3"),
                    ("treasury", "2-of-3"),
                    ("AI oracle", "1 signer + rotation <= 90d"),
                )
            )
        },
    }


class F61DecisionTest(unittest.TestCase):
    def test_pending_is_structurally_valid_but_not_mergeable(self) -> None:
        data = {
            "decision": "PENDING",
            "roles": {role: {"threshold": "recorded"} for role in f61.ROLES},
        }
        self.assertEqual(f61.validate_decision(data), [])

    def test_not_enforced_passes(self) -> None:
        data = {
            "decision": "NOT_ENFORCED",
            "roles": {role: {"threshold": "recorded"} for role in f61.ROLES},
        }
        self.assertEqual(f61.validate_decision(data), [])

    def test_external_multisig_passes(self) -> None:
        self.assertEqual(f61.validate_decision(external_multisig()), [])

    def test_unknown_decision_fails(self) -> None:
        data = copy.deepcopy(external_multisig())
        data["decision"] = "PROBABLY_FINE"
        self.assertTrue(f61.validate_decision(data))

    def test_pending_missing_role_fails(self) -> None:
        data = {
            "decision": "PENDING",
            "roles": {role: {"threshold": "recorded"} for role in f61.ROLES[:-1]},
        }
        self.assertTrue(any("AI oracle" in error for error in f61.validate_decision(data)))

    def test_external_eoa_fails_closed(self) -> None:
        data = external_multisig()
        data["roles"]["owner/admin"]["kind"] = "eoa"
        self.assertTrue(any("EOA" in error for error in f61.validate_decision(data)))

    def test_external_duplicate_or_bad_hash_fails_closed(self) -> None:
        data = external_multisig()
        data["roles"]["treasury"]["address"] = data["roles"]["owner/admin"]["address"]
        data["roles"]["AI oracle"]["code_hash"] = "not-a-hash"
        errors = f61.validate_decision(data)
        self.assertTrue(any("duplicates" in error for error in errors))
        self.assertTrue(any("code_hash" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
