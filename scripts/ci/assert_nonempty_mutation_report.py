#!/usr/bin/env python3
"""Fail closed when the critical mutation report is missing, vacuous, or uninformative."""

from __future__ import annotations

import re
import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) not in (2, 4) or (
        len(sys.argv) == 4 and sys.argv[2] != "--minimum-mutants"
    ):
        print(
            "usage: assert_nonempty_mutation_report.py <mutation-log> [--minimum-mutants N]",
            file=sys.stderr,
        )
        return 2

    minimum_mutants = int(sys.argv[3]) if len(sys.argv) == 4 else 10
    if minimum_mutants < 1:
        print("minimum mutant count must be positive", file=sys.stderr)
        return 2

    report_path = Path(sys.argv[1])
    try:
        report = report_path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        print(f"mutation report is unavailable: {exc}", file=sys.stderr)
        return 2

    counts = re.findall(r"(?m)^\s*Mutants:\s*(\d+)\s*$", report)
    if not counts:
        print("mutation report has no final 'Mutants: N' summary", file=sys.stderr)
        return 1

    scores = re.findall(
        r"(?m)^\s*[^A-Za-z\n]*Mutation Score\s*:?\s*(\d+(?:\.\d+)?)%\s*$",
        report,
    )
    if not scores:
        print("mutation report has no completed Mutation Score summary", file=sys.stderr)
        return 1

    mutant_count = int(counts[-1])
    if mutant_count < minimum_mutants:
        print(
            f"mutation report contains only {mutant_count} mutant(s); "
            f"at least {minimum_mutants} are required for an informative run",
            file=sys.stderr,
        )
        return 1

    records = re.findall(
        r"(?im)^\s*[^\n]*Mutation\s+\d+\s*/\s*\d+[^\n]*\b(KILLED|SURVIVED|TIMED OUT|COMPILE ERROR)\s*$",
        report,
    )
    if len(records) < mutant_count:
        print(
            f"mutation report summarizes {mutant_count} mutants but includes only "
            f"{len(records)} per-mutant outcome records",
            file=sys.stderr,
        )
        return 1

    survived = sum(status.upper() == "SURVIVED" for status in records)
    summary_survived = re.findall(r"(?m)^\s*[^\n]*Survived\s+(\d+)\s*$", report)
    if summary_survived and int(summary_survived[-1]) != survived:
        print("per-mutant survivor records do not match the summary count", file=sys.stderr)
        return 1

    if survived:
        survivor_section = report.split("Survived Mutants", 1)[-1]
        detail_blocks = re.findall(
            r"(?ms)^\s*[^\n]*Mutation\s+#\d+.*?^\s*Rule:.*?^\s*at\s+[^\n]+",
            survivor_section,
        )
        if len(detail_blocks) < survived:
            print(
                "survived-mutant inventory is incomplete: every survivor needs a rule and source location",
                file=sys.stderr,
            )
            return 1

    print(
        f"Informative critical mutation report verified: {mutant_count} mutant(s), "
        f"{survived} survivor(s), Mutation Score {scores[-1]}%"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
