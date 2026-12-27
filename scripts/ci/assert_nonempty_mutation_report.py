#!/usr/bin/env python3
"""Fail closed when the critical mutation report is missing or vacuous."""

from __future__ import annotations

import re
import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "--allow-empty"):
        print(
            "usage: assert_nonempty_mutation_report.py <mutation-log> [--allow-empty]",
            file=sys.stderr,
        )
        return 2

    allow_empty = len(sys.argv) == 3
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

    # Acton 1.2.1 prints a column-aligned "Mutation Score       18.0%"
    # summary (without a colon); accept both that canonical format and the
    # colon-delimited format used by older report fixtures.
    score_pattern = r"(?m)^\s*Mutation Score\s*:?\s*(\d+(?:\.\d+)?)%\s*$"
    scores = re.findall(score_pattern, report)
    if not scores:
        print("mutation report has no completed Mutation Score summary", file=sys.stderr)
        return 1

    mutant_count = int(counts[-1])
    if mutant_count < 1:
        empty_scope = (
            re.search(r"(?m)^\s*Changed:\s*0\s*$", report) is not None
            and re.search(
                r"(?im)^\s*No mutation points found\.?\s*$",
                report,
            )
            is not None
        )
        if allow_empty and empty_scope:
            print(
                "No QuasarMaster source diff in this change; mutation scope is not applicable.",
            )
            return 0
        print(
            "critical mutation run discovered zero mutants; refusing a vacuous pass",
            file=sys.stderr,
        )
        return 1

    if re.search(r"(?im)^\s*No mutation points found\.?\s*$", report):
        print("Acton reported no mutation points; refusing a vacuous pass", file=sys.stderr)
        return 1

    print(
        f"Non-vacuous critical mutation report verified: {mutant_count} mutant(s), "
        f"Mutation Score {scores[-1]}%"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
