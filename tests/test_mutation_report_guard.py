from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

SCRIPT = (
    Path(__file__).resolve().parents[1] / "scripts" / "ci" / "assert_nonempty_mutation_report.py"
)


def event(kind: str, **fields: object) -> dict[str, object]:
    return {"event": kind, **fields}


def session_events(
    *,
    contract: str = "QuasarMaster",
    statuses: tuple[str, ...] = (
        "killed",
        "killed",
        "survived",
        "compile_error",
        "killed",
        "killed",
        "killed",
        "killed",
        "killed",
        "killed",
    ),
) -> list[dict[str, object]]:
    selected = list(range(1, len(statuses) + 1))
    records = []
    for mutant_id, status in zip(selected, statuses, strict=True):
        record: dict[str, object] = {
            "id": mutant_id,
            "status": status,
            "rule_name": "replace_operator",
            "source_path": f"contracts/{contract}.tolk",
            "line": 123,
            "column": 4,
        }
        records.append(
            event(
                "mutation_completed",
                session_id="session-test",
                record=record,
                completed_at="2026-12-27T00:00:00Z",
            )
        )
    counts = {
        name: statuses.count(name) for name in ("killed", "survived", "compile_error", "timed_out")
    }
    denominator = counts["killed"] + counts["survived"]
    score = counts["killed"] / denominator * 100 if denominator else 0.0
    return [
        event(
            "session_started",
            session_id="session-test",
            contract_id=contract,
            source_path=f"contracts/{contract}.tolk",
            selected_ids=selected,
            created_at="2026-12-27T00:00:00Z",
        ),
        *records,
        event(
            "session_finished",
            session_id="session-test",
            total_mutants=len(statuses),
            killed=counts["killed"],
            survived=counts["survived"],
            compile_errors=counts["compile_error"],
            timed_out=counts["timed_out"],
            mutation_score=score,
            minimum_percent=10.0,
            threshold_failed=False,
            exit_code=0,
            finished_at="2026-12-27T00:01:00Z",
        ),
    ]


def run_guard(
    tmp_path: Path, events: list[dict[str, object]], *args: str
) -> subprocess.CompletedProcess[str]:
    path = tmp_path / "session.jsonl"
    path.write_text("\n".join(json.dumps(item) for item in events) + "\n", encoding="utf-8")
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(path), *args],
        capture_output=True,
        check=False,
        text=True,
    )


def test_complete_acton_jsonl_inventory_passes(tmp_path: Path) -> None:
    result = run_guard(tmp_path, session_events())
    assert result.returncode == 0, result.stderr
    assert "10 mutants" in result.stdout
    assert "killed=8, survived=1, compile_error=1, timed_out=0" in result.stdout


def test_defi_contract_session_passes_when_explicitly_selected(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        session_events(contract="QuasarDeFi"),
        "--contract",
        "QuasarDeFi",
    )
    assert result.returncode == 0, result.stderr
    assert "10 mutants" in result.stdout


def test_wrong_contract_session_fails_closed(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        session_events(contract="QuasarDeFi"),
    )
    assert result.returncode == 1
    assert "QuasarMaster.tolk" in result.stderr


def test_missing_completion_fails_closed(tmp_path: Path) -> None:
    events = session_events()
    events.pop(-2)
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "inventory mismatch" in result.stderr


def test_duplicate_mutation_id_fails_closed(tmp_path: Path) -> None:
    events = session_events()
    events[2]["record"]["id"] = 1  # type: ignore[index]
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "duplicate mutation record IDs" in result.stderr


def test_duplicate_selected_id_fails_closed(tmp_path: Path) -> None:
    events = session_events()
    events[0]["selected_ids"][-1] = 1  # type: ignore[index]
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "selected_ids contains duplicate IDs" in result.stderr


def test_missing_finish_event_fails_closed(tmp_path: Path) -> None:
    result = run_guard(tmp_path, session_events()[:-1])
    assert result.returncode == 1
    assert "exactly one session_finished" in result.stderr


def test_score_mismatch_fails_closed(tmp_path: Path) -> None:
    events = session_events()
    events[-1]["mutation_score"] = 100.0
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "score mismatch" in result.stderr


def test_four_category_reconciliation_mismatch_fails_closed(tmp_path: Path) -> None:
    events = session_events()
    events[-1]["compile_errors"] = 0
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "compile_errors" in result.stderr


def test_no_coverage_is_not_a_native_acton_status(tmp_path: Path) -> None:
    events = session_events()
    events[1]["record"]["status"] = "no_coverage"  # type: ignore[index]
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "unsupported status" in result.stderr


def test_survivor_requires_rule_and_source_location(tmp_path: Path) -> None:
    events = session_events()
    events[3]["record"]["rule_name"] = ""  # type: ignore[index]
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "has no rule_name" in result.stderr


def test_timed_out_mutant_makes_run_inconclusive(tmp_path: Path) -> None:
    result = run_guard(
        tmp_path,
        session_events(
            statuses=(
                "killed",
                "killed",
                "survived",
                "compile_error",
                "timed_out",
                "killed",
                "killed",
                "killed",
                "killed",
                "killed",
            )
        ),
    )
    assert result.returncode == 1
    assert "timed-out mutant" in result.stderr


def test_minimum_mutant_count_is_enforced(tmp_path: Path) -> None:
    result = run_guard(tmp_path, session_events(statuses=("killed",) * 5))
    assert result.returncode == 1
    assert "at least 10" in result.stderr


def test_mutation_threshold_cannot_be_weakened_in_session(tmp_path: Path) -> None:
    events = session_events()
    events[-1]["minimum_percent"] = 0.0
    result = run_guard(tmp_path, events)
    assert result.returncode == 1
    assert "required 10.0%" in result.stderr
