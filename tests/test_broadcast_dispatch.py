"""Unit tests for the testnet broadcast dispatch guard."""

from __future__ import annotations

import io
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.check_broadcast_dispatch import check_dispatch, main, parse_allowlist

ALLOW = ["main", "ai/testnet-broadcast"]
OWNER = "0:" + "11" * 32


class ParseAllowlistTests(unittest.TestCase):
    def test_splits_and_strips(self) -> None:
        self.assertEqual(parse_allowlist(" main , ai/x , "), ["main", "ai/x"])

    def test_empty_string_gives_empty_list(self) -> None:
        self.assertEqual(parse_allowlist(""), [])


class CheckDispatchTests(unittest.TestCase):
    def test_valid_dispatch_has_no_problems(self) -> None:
        self.assertEqual(check_dispatch("main", ALLOW, OWNER, "1"), [])

    def test_second_allowed_branch_passes(self) -> None:
        self.assertEqual(check_dispatch("ai/testnet-broadcast", ALLOW, OWNER, "2.5"), [])

    def test_unknown_branch_is_rejected(self) -> None:
        problems = check_dispatch("feature/x", ALLOW, OWNER, "1")
        self.assertEqual(len(problems), 1)
        self.assertIn("not allowed from ref", problems[0])

    def test_empty_branch_is_rejected(self) -> None:
        problems = check_dispatch("", ALLOW, OWNER, "1")
        self.assertTrue(any("unknown" in p for p in problems))

    def test_empty_allowlist_rejects_everything(self) -> None:
        self.assertTrue(check_dispatch("main", [], OWNER, "1"))

    def test_missing_owner_is_rejected(self) -> None:
        problems = check_dispatch("main", ALLOW, "   ", "1")
        self.assertEqual(len(problems), 1)
        self.assertIn("owner_address", problems[0])

    def test_empty_min_balance_is_rejected(self) -> None:
        self.assertTrue(
            any("must not be empty" in p for p in check_dispatch("main", ALLOW, OWNER, ""))
        )

    def test_non_numeric_min_balance_is_rejected(self) -> None:
        problems = check_dispatch("main", ALLOW, OWNER, "lots")
        self.assertIn("must be a number", problems[0])

    def test_zero_and_negative_min_balance_are_rejected(self) -> None:
        for raw in ("0", "-1"):
            problems = check_dispatch("main", ALLOW, OWNER, raw)
            self.assertIn("greater than zero", problems[0], msg=raw)

    def test_multiple_problems_are_all_reported(self) -> None:
        problems = check_dispatch("nope", ALLOW, "", "")
        self.assertEqual(len(problems), 3)


class CliTests(unittest.TestCase):
    def _run(self, argv: list[str]) -> int:
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            return main(argv)

    def test_cli_accepts_allowed_dispatch(self) -> None:
        argv = [
            "--ref",
            "main",
            "--allowlist",
            "main,ai/x",
            "--owner-address",
            OWNER,
            "--min-balance",
            "1",
        ]
        self.assertEqual(self._run(argv), 0)

    def test_cli_rejects_blocked_dispatch(self) -> None:
        argv = [
            "--ref",
            "rel/x",
            "--allowlist",
            "main",
            "--owner-address",
            OWNER,
            "--min-balance",
            "1",
        ]
        self.assertEqual(self._run(argv), 1)

    def test_cli_rejects_missing_owner(self) -> None:
        argv = ["--ref", "main", "--allowlist", "main", "--owner-address", "", "--min-balance", "1"]
        self.assertEqual(self._run(argv), 1)


if __name__ == "__main__":
    unittest.main()
