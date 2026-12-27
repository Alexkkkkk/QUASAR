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


def test_nonempty_mutation_report_passes(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        "Changed: 1\\nMutants: 2\\nMutation Score: 50.0%\\n",
    )
    assert result.returncode == 0
    assert "2 mutant(s)" in result.stdout
    assert "Mutation Score 50.0%" in result.stdout


def test_acton_aligned_mutation_score_format_passes(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        "Changed: 1\\nMutants: 458\\n"
        "Total mutants        458\\n"
        "  Killed               72\\n"
        "  Survived             329\\n"
        "  Compile errors       57\\n"
        "  ◆ Mutation Score       18.0%\\n",
    )
    assert result.returncode == 0
    assert "458 mutant(s)" in result.stdout
    assert "Mutation Score 18.0%" in result.stdout


def test_zero_mutants_fail_without_empty_scope_permission(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        "Changed: 0\\nMutants: 0\\nMutation Score: 0.0%\\nNo mutation points found.\\n",
    )
    assert result.returncode == 1
    assert "zero mutants" in result.stderr


def test_empty_master_diff_is_explicitly_not_applicable(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        "Changed: 0\\nMutants: 0\\nMutation Score: 0.0%\\nNo mutation points found.\\n",
        "--allow-empty",
    )
    assert result.returncode == 0
    assert "not applicable" in result.stdout


def test_acton_unicode_empty_marker_is_accepted_only_for_empty_scope(tmp_path: Path) -> None:
    report = (
        "Changed: 0\\nMutants: 0\\n"
        "  ◆ Mutation Score       0.0%\\n"
        "○ No mutation points found.\\n"
    )
    denied = run_guard(tmp_path, report)
    assert denied.returncode == 1
    assert "zero mutants" in denied.stderr

    allowed = run_guard(tmp_path, report, "--allow-empty")
    assert allowed.returncode == 0
    assert "not applicable" in allowed.stdout


def test_allow_empty_does_not_hide_zero_mutants_for_changed_source(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        "Changed: 1\\nMutants: 0\\nMutation Score: 0.0%\\n",
        "--allow-empty",
    )
    assert result.returncode == 1
    assert "zero mutants" in result.stderr


def test_missing_mutation_score_fails_closed(tmp_path: Path) -> None:
    result = run_guard(tmp_path, "Changed: 1\\nMutants: 2\\n")
    assert result.returncode == 1
    assert "Mutation Score" in result.stderr
