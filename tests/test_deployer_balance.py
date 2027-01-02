"""Unit tests for the testnet broadcast deployer guard."""

from __future__ import annotations

import io
import json
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.check_deployer_balance import evaluate, extract_balance_nanoton, main

NANO = 1_000_000_000


class ExtractBalanceTests(unittest.TestCase):
    def test_nanoton_keys_are_passed_through(self) -> None:
        self.assertEqual(extract_balance_nanoton({"balance_nanoton": 123}), 123)

    def test_explicit_ton_balance_is_scaled(self) -> None:
        self.assertEqual(extract_balance_nanoton({"balance_ton": 7}), 7 * NANO)
        self.assertEqual(extract_balance_nanoton({"balanceTon": 0.25}), 250_000_000)

    def test_ambiguous_generic_balance_is_rejected(self) -> None:
        self.assertIsNone(extract_balance_nanoton({"balance": 7}))
        self.assertIsNone(extract_balance_nanoton({"balance": 4_000_000_000}))

    def test_missing_or_unparsable_balance_is_none(self) -> None:
        self.assertIsNone(extract_balance_nanoton({}))
        self.assertIsNone(extract_balance_nanoton({"balance_ton": "unknown"}))
        self.assertIsNone(extract_balance_nanoton({"balance_nanoton": True}))


class EvaluateTests(unittest.TestCase):
    def test_empty_wallet_list_fails(self) -> None:
        ok, message, _ = evaluate({"success": True, "wallets": []}, NANO)
        self.assertFalse(ok)
        self.assertIn("no wallet", message)

    def test_missing_wallets_key_fails(self) -> None:
        ok, _, _ = evaluate({"success": True}, NANO)
        self.assertFalse(ok)

    def test_acton_failure_fails(self) -> None:
        ok, message, _ = evaluate({"success": False, "error": "no key"}, NANO)
        self.assertFalse(ok)
        self.assertIn("no key", message)

    def test_low_balance_fails(self) -> None:
        ok, message, best = evaluate(
            {"success": True, "wallets": [{"name": "d", "balance_nanoton": 500}]}, NANO
        )
        self.assertFalse(ok)
        self.assertEqual(best, 500)
        self.assertIn("below the required", message)

    def test_sufficient_balance_passes(self) -> None:
        ok, _, best = evaluate({"success": True, "wallets": [{"balance_ton": 3}]}, 1 * NANO)
        self.assertTrue(ok)
        self.assertEqual(best, 3 * NANO)

    def test_unreadable_balances_fail(self) -> None:
        ok, message, _ = evaluate({"success": True, "wallets": [{"name": "d"}]}, NANO)
        self.assertFalse(ok)
        self.assertIn("missing", message)

    def test_best_wallet_wins(self) -> None:
        ok, _, best = evaluate(
            {
                "success": True,
                "wallets": [
                    {"name": "a", "balance_ton": 0.1},
                    {"name": "b", "balance_ton": 2.5},
                ],
            },
            NANO,
        )
        self.assertTrue(ok)
        self.assertEqual(best, 2.5 * NANO)


class CliTests(unittest.TestCase):
    def _run(self, payload: object, minimum: str = "1") -> int:
        original = sys.stdin
        sys.stdin = io.StringIO(json.dumps(payload))
        try:
            with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                return main(["--minimum-ton", minimum])
        finally:
            sys.stdin = original

    def test_cli_rejects_unfunded(self) -> None:
        self.assertEqual(self._run({"success": True, "wallets": []}), 1)

    def test_cli_accepts_funded(self) -> None:
        payload = {"success": True, "wallets": [{"balance_ton": 5}]}
        self.assertEqual(self._run(payload), 0)

    def test_cli_rejects_invalid_json(self) -> None:
        original = sys.stdin
        sys.stdin = io.StringIO("not json")
        try:
            with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                self.assertEqual(main(["--minimum-ton", "1"]), 1)
        finally:
            sys.stdin = original


if __name__ == "__main__":
    unittest.main()
