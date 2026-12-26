#!/usr/bin/env python3
"""Fail closed when the critical mutation report is missing or vacuous."""

from __future__ import annotations

import re
import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: assert_nonempty_mutation_report.py <mutation-log>", file=sys.stderr)
        return 2

    report_path = Path(sys.argv[1])
    try:
        report = report_path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        print(f"mutation report is unavailable: {exc}", file=sys.stderr)
        return 2

    counts = re.findall(r"(?m)^\s*Mutants:\s*(\d+)\s*$", report)
    if not counts:
        print(
            "mutation report has no final 'Mutants: N' summary; refusing a vacuous pass",
            file=sys.stderr,
        )
        return 1

    mutant_count = int(counts[-1])
    if mutant_count < 1:
        print(
            "critical mutation run discovered zero mutants; refusing a vacuous pass",
            file=sys.stderr,
        )
        return 1

    if "Mutation Score:" not in report:
        print("mutation report has no completed Mutation Score summary", file=sys.stderr)
        return 1

    if re.search(r"(?im)^\s*No mutation points found\.?\s*$", report):
        print("Acton reported no mutation points; refusing a vacuous pass", file=sys.stderr)
        return 1

    print(f"Non-vacuous critical mutation report verified: {mutant_count} mutant(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
