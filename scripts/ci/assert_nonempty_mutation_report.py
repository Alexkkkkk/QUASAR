#!/usr/bin/env python3
"""Validate Acton's append-only mutation-session JSONL as the source of truth."""

from __future__ import annotations

import json
import math
import sys
from collections import Counter
from pathlib import Path

STATUSES = {"killed", "survived", "compile_error", "timed_out"}
MINIMUM_MUTATION_SCORE = 10.0


def fail(message: str) -> int:
    print(f"mutation session rejected: {message}", file=sys.stderr)
    return 1


def main() -> int:
    if len(sys.argv) < 2:
        print(
            "usage: assert_nonempty_mutation_report.py <session.jsonl> [--minimum-mutants N] [--contract NAME]",
            file=sys.stderr,
        )
        return 2
    path_arg = sys.argv[1]
    minimum = 10
    contract = "QuasarMaster"
    index = 2
    while index < len(sys.argv):
        option = sys.argv[index]
        if option == "--minimum-mutants" and index + 1 < len(sys.argv):
            try:
                minimum = int(sys.argv[index + 1])
            except ValueError:
                print("minimum mutant count must be an integer", file=sys.stderr)
                return 2
            index += 2
        elif option == "--contract" and index + 1 < len(sys.argv):
            contract = sys.argv[index + 1]
            if contract not in {"QuasarMaster", "QuasarDeFi"}:
                print("contract must be QuasarMaster or QuasarDeFi", file=sys.stderr)
                return 2
            index += 2
        else:
            print("invalid mutation validator arguments", file=sys.stderr)
            return 2
    if minimum < 1:
        print("minimum mutant count must be positive", file=sys.stderr)
        return 2

    path = Path(path_arg)
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        return fail(f"cannot read JSONL file: {exc}")
    if not lines:
        return fail("empty JSONL file")

    events = []
    for number, line in enumerate(lines, 1):
        if not line.strip():
            return fail(f"blank line at {number}")
        try:
            event = json.loads(line)
        except json.JSONDecodeError as exc:
            return fail(f"invalid JSON on line {number}: {exc}")
        if not isinstance(event, dict) or not isinstance(event.get("event"), str):
            return fail(f"line {number} is not a mutation session event")
        events.append(event)

    starts = [e for e in events if e["event"] == "session_started"]
    finishes = [e for e in events if e["event"] == "session_finished"]
    completions = [e for e in events if e["event"] == "mutation_completed"]
    if len(starts) != 1:
        return fail(f"expected exactly one session_started event, got {len(starts)}")
    if len(finishes) != 1:
        return fail(f"expected exactly one session_finished event, got {len(finishes)}")
    if len(starts) + len(finishes) + len(completions) != len(events):
        return fail("unknown event type present")

    start, finish = starts[0], finishes[0]
    session_id = start.get("session_id")
    if not isinstance(session_id, str) or not session_id:
        return fail("session_started has no session_id")
    if any(e.get("session_id") != session_id for e in events):
        return fail("events contain inconsistent session IDs")
    if events[0] is not start or events[-1] is not finish:
        return fail("session events are not ordered start -> completions -> finish")

    source_path = start.get("source_path")
    if not isinstance(source_path, str) or f"{contract}.tolk" not in source_path:
        return fail(f"session source is not {contract}.tolk: {source_path!r}")
    if start.get("contract_id") != contract:
        return fail(f"session contract_id does not match {contract}: {start.get('contract_id')!r}")

    selected = start.get("selected_ids")
    if not isinstance(selected, list) or not selected:
        return fail("selected_ids is missing or empty")
    if any(type(item) is not int or item <= 0 for item in selected):
        return fail("selected_ids contains an invalid ID")
    if len(selected) != len(set(selected)):
        return fail("selected_ids contains duplicate IDs")
    if len(selected) < minimum:
        return fail(f"only {len(selected)} selected mutant(s); at least {minimum} required")

    records = []
    for event in completions:
        record = event.get("record")
        if not isinstance(record, dict):
            return fail("mutation_completed event has no record object")
        records.append(record)
    ids = [record.get("id") for record in records]
    if any(type(item) is not int or item <= 0 for item in ids):
        return fail("mutation record contains an invalid ID")
    if len(ids) != len(set(ids)):
        return fail("duplicate mutation record IDs")
    selected_set, actual_set = set(selected), set(ids)
    if actual_set != selected_set:
        missing = sorted(selected_set - actual_set)
        unexpected = sorted(actual_set - selected_set)
        return fail(f"inventory mismatch; missing={missing[:10]}, unexpected={unexpected[:10]}")

    counts = Counter()
    for record in records:
        status = record.get("status")
        if status not in STATUSES:
            return fail(f"unsupported status {status!r}; expected one of {sorted(STATUSES)}")
        counts[status] += 1
        if status == "survived":
            if not isinstance(record.get("rule_name"), str) or not record["rule_name"].strip():
                return fail(f"survivor {record['id']} has no rule_name")
            if not isinstance(record.get("source_path"), str) or not record["source_path"].strip():
                return fail(f"survivor {record['id']} has no source_path")
            if type(record.get("line")) is not int or record["line"] < 1:
                return fail(f"survivor {record['id']} has no valid line")
            if type(record.get("column")) is not int or record["column"] < 1:
                return fail(f"survivor {record['id']} has no valid column")

    total = len(records)
    killed = counts["killed"]
    survived = counts["survived"]
    compile_errors = counts["compile_error"]
    timed_out = counts["timed_out"]
    if total != killed + survived + compile_errors + timed_out:
        return fail("four-category inventory does not reconcile")

    expected = {
        "total_mutants": total,
        "killed": killed,
        "survived": survived,
        "compile_errors": compile_errors,
        "timed_out": timed_out,
    }
    for field, value in expected.items():
        if type(finish.get(field)) is not int or finish[field] != value:
            return fail(
                f"session_finished {field}={finish.get(field)!r}, independently computed {value}"
            )

    denominator = killed + survived
    computed_score = (killed / denominator * 100.0) if denominator else 0.0
    published_score = finish.get("mutation_score")
    if not isinstance(published_score, (int, float)) or not math.isfinite(published_score):
        return fail("session_finished mutation_score is missing or invalid")
    if not math.isclose(float(published_score), computed_score, rel_tol=0.0, abs_tol=0.011):
        return fail(f"score mismatch: published={published_score}, computed={computed_score:.2f}")
    configured_minimum = finish.get("minimum_percent")
    if (
        not isinstance(configured_minimum, (int, float))
        or isinstance(configured_minimum, bool)
        or not math.isfinite(configured_minimum)
        or not math.isclose(
            float(configured_minimum), MINIMUM_MUTATION_SCORE, rel_tol=0.0, abs_tol=0.001
        )
    ):
        return fail(
            f"session minimum_percent={configured_minimum!r}; "
            f"required {MINIMUM_MUTATION_SCORE:.1f}%"
        )
    if finish.get("threshold_failed") is not False or finish.get("exit_code") != 0:
        return fail("Acton session reports a failed threshold or non-zero exit code")
    if timed_out:
        return fail(f"{timed_out} timed-out mutant(s) make this run inconclusive")

    print(
        f"Validated Acton JSONL: {total} mutants; killed={killed}, survived={survived}, "
        f"compile_error={compile_errors}, timed_out={timed_out}; score={computed_score:.2f}%"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
