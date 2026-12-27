from __future__ import annotations

import subprocess
import sys
from pathlib import Path

SCRIPT = (
    Path(__file__).resolve().parents[1] / "scripts" / "ci" / "assert_nonempty_mutation_report.py"
)


def run_guard(tmp_path: Path, report: str, *args: str) -> subprocess.CompletedProcess[str]:
    report_path = tmp_path / "mutation.log"
    report_path.write_text(report, encoding="utf-8")
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(report_path), *args],
        capture_output=True,
        check=False,
        text=True,
    )


def report_with_outcomes(*, survivor_count: int = 1, inventory: bool = True) -> str:
    outcomes = [
        f"Mutation {index} / 10 — {'SURVIVED' if index > 9 - survivor_count else 'KILLED'}"
        for index in range(1, 11)
    ]
    lines = [
        "Changed: 1",
        "Mutants: 10",
        *outcomes,
        "Total mutants        10",
        f"  Killed               {10 - survivor_count}",
        f"  Survived             {survivor_count}",
        "  Timed out            0",
        "  Compile errors       0",
        "  ◆ Mutation Score       90.0%",
    ]
    if survivor_count and inventory:
        lines.extend(
            [
                "Survived Mutants",
                "Mutation #10",
                "Rule: replace comparison operator",
                "at tolk/contracts/QuasarMaster.tolk:123",
            ]
        )
    return "\n".join(lines) + "\n"


def test_nonempty_mutation_report_with_inventory_passes(tmp_path: Path) -> None:
    result = run_guard(tmp_path, report_with_outcomes())
    assert result.returncode == 0
    assert "10 mutant(s)" in result.stdout
    assert "1 survivor(s)" in result.stdout
    assert "Mutation Score 90.0%" in result.stdout


def test_acton_summary_without_per_mutant_records_fails_closed(tmp_path: Path) -> None:
    report = (
        "Changed: 1\nMutants: 10\nTotal mutants 10\n"
        "Killed 9\nSurvived 1\n◆ Mutation Score 90.0%\n"
    )
    result = run_guard(tmp_path, report)
    assert result.returncode == 1
    assert "per-mutant outcome records" in result.stderr


def test_report_below_minimum_mutant_count_fails(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        "Changed: 1\nMutants: 2\nMutation Score: 50.0%\n",
    )
    assert result.returncode == 1
    assert "at least 10" in result.stderr


def test_zero_mutants_fail_and_allow_empty_is_not_supported(tmp_path: Path) -> None:
    report = "Changed: 0\nMutants: 0\nMutation Score: 0.0%\nNo mutation points found.\n"
    result = run_guard(tmp_path, report)
    assert result.returncode == 1
    assert "only 0 mutant(s)" in result.stderr

    legacy = run_guard(tmp_path, report, "--allow-empty")
    assert legacy.returncode == 2
    assert "usage:" in legacy.stderr


def test_survivor_summary_must_match_per_mutant_records(tmp_path: Path) -> None:
    report = report_with_outcomes().replace("Survived             1", "Survived             2")
    result = run_guard(tmp_path, report)
    assert result.returncode == 1
    assert "do not match" in result.stderr


def test_every_survivor_requires_rule_and_source_location(tmp_path: Path) -> None:
    result = run_guard(tmp_path, report_with_outcomes(inventory=False))
    assert result.returncode == 1
    assert "inventory is incomplete" in result.stderr


def test_missing_mutation_score_fails_closed(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        "Changed: 1\nMutants: 10\n" + "\n".join(
            f"Mutation {index} / 10 — KILLED" for index in range(1, 11)
        ) + "\n",
    )
    assert result.returncode == 1
    assert "Mutation Score" in result.stderr
