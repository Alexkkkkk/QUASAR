#!/usr/bin/env python3
"""Проверка crosswalk Gate 8: B1-B10 <-> 16 granular scenario ID.

Машинный валидатор `scripts/testnet_rehearsal_check.ts` требует 16 ID, а
матрица и evidence-шаблон оперируют группами B1-B10. Без сверки эти два
представления расходятся, и Stage B нельзя ни принять, ни проверить.

Проверка читает список REQUIRED_SCENARIOS прямо из TypeScript-исходника и
сверяет с `docs/gate8/scenario-crosswalk.json`:
  * набор ID совпадает ровно (без лишних и без пропусков);
  * категория happy/failure/bounce совпадает;
  * каждая группа B5-B10 покрыта хотя бы одним ID;
  * ни один сценарий не помечен PASS (evidence не фабрикуется).

Использование:
    python3 scripts/check_gate8_crosswalk.py
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VALIDATOR = ROOT / "scripts" / "testnet_rehearsal_check.ts"
CROSSWALK = ROOT / "docs" / "gate8" / "scenario-crosswalk.json"

REQUIRED_GROUPS = ("B5", "B6", "B7", "B8", "B9", "B10")
HEADER_GROUPS = ("B1", "B2", "B3", "B4")
SCENARIO_RE = re.compile(
    r'\[\s*"([a-z0-9-]+)"\s*,\s*(?:"([A-Za-z]+)"|(CANONICAL_MASTER_TARGET))\s*,\s*"(happy|failure|bounce)"\s*\]'
)


def validator_scenarios() -> dict[str, tuple[str, str]]:
    text = VALIDATOR.read_text(encoding="utf-8")
    body = text.split("REQUIRED_SCENARIOS", 1)[1].split("] as const", 1)[0]
    scenarios: dict[str, tuple[str, str]] = {}
    for sid, literal_contract, canonical_contract, category in SCENARIO_RE.findall(body):
        contract = literal_contract or ("QuasarMasterCore" if canonical_contract else "")
        scenarios[sid] = (contract, category)
    return scenarios


def load_crosswalk() -> dict:
    return json.loads(CROSSWALK.read_text(encoding="utf-8"))


def check() -> list[str]:
    errors: list[str] = []
    expected = validator_scenarios()
    data = load_crosswalk()

    if len(expected) != 16:
        errors.append(f"в валидаторе ожидалось 16 сценариев, распознано {len(expected)}")

    scenarios = data.get("scenarios", [])
    ids = [item.get("id") for item in scenarios]
    if len(ids) != len(set(ids)):
        errors.append("в crosswalk повторяются scenario id")

    missing = sorted(set(expected) - set(ids))
    extra = sorted(set(ids) - set(expected))
    if missing:
        errors.append(f"в crosswalk нет сценариев: {', '.join(missing)}")
    if extra:
        errors.append(f"в crosswalk лишние сценарии: {', '.join(extra)}")

    for item in scenarios:
        sid = item.get("id")
        if sid not in expected:
            continue
        contract, category = expected[sid]
        if item.get("category") != category:
            errors.append(f"{sid}: категория {item.get('category')} != {category}")
        target = item.get("targetContract")
        if contract != "all" and target != contract:
            errors.append(f"{sid}: targetContract {target} != {contract}")
        if not item.get("rationale"):
            errors.append(f"{sid}: нет обоснования маппинга")
        if str(item.get("status", "PENDING")).upper() == "PASS":
            errors.append(f"{sid}: crosswalk не может содержать PASS без evidence")

    groups = {item.get("bGroup") for item in scenarios}
    cross = {item.get("bGroup") for item in data.get("crossCutting", [])}
    for group in REQUIRED_GROUPS:
        if group not in groups and group not in cross:
            errors.append(f"группа {group} не покрыта ни одним сценарием")

    for group in data.get("groups", []):
        if group.get("id") in HEADER_GROUPS and group.get("scenarios"):
            errors.append(f"{group['id']}: deployment/state-группа не должна содержать scenario id")
        if group.get("id") in REQUIRED_GROUPS and group.get("status") == "PASS":
            errors.append(f"{group['id']}: статус PASS без on-chain evidence")

    return errors


def main() -> int:
    errors = check()
    if errors:
        for err in errors:
            print(f"[gate8-crosswalk] FAIL: {err}", file=sys.stderr)
        return 1
    expected = validator_scenarios()
    print(
        f"[gate8-crosswalk] PASS: {len(expected)} scenario id, группы B5-B10 покрыты, PASS-записей нет"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
