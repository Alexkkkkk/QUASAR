#!/usr/bin/env python3
"""Готовность Gate 11: каждый монитор из конфига имеет раздел runbook.

Проверка статическая: она не разворачивает мониторинг и не доставляет алерты.
Она ловит дрейф «монитор есть в конфиге, а порядка действий для него нет» —
именно это ломает alarm drill.

Использование:
    python3 scripts/monitoring_drill_readiness.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "monitoring" / "monitoring.example.json"
RUNBOOK = ROOT / "docs" / "GATE11_MONITORING_RUNBOOK.md"

REQUIRED_FIELDS = ("Триггер:", "Первое действие:", "Доказательство drill:")


def monitors() -> list[str]:
    data = json.loads(CONFIG.read_text(encoding="utf-8"))
    return [item["id"] for item in data.get("monitors", [])]


def sections() -> dict[str, str]:
    text = RUNBOOK.read_text(encoding="utf-8")
    result: dict[str, str] = {}
    current: str | None = None
    buffer: list[str] = []
    for line in text.splitlines():
        if line.startswith("### "):
            if current:
                result[current] = "\n".join(buffer)
            current = line[4:].strip()
            buffer = []
        elif current:
            buffer.append(line)
    if current:
        result[current] = "\n".join(buffer)
    return result


def main() -> int:
    errors: list[str] = []
    ids = monitors()
    found = sections()

    for monitor_id in ids:
        body = found.get(monitor_id)
        if body is None:
            errors.append(f"нет раздела runbook для монитора {monitor_id}")
            continue
        for field in REQUIRED_FIELDS:
            if field not in body:
                errors.append(f"{monitor_id}: отсутствует поле «{field}»")

    for extra in sorted(set(found) - set(ids)):
        errors.append(f"раздел {extra} не соответствует ни одному монитору")

    if "## 3. Drill-прогон" not in RUNBOOK.read_text(encoding="utf-8"):
        errors.append("нет раздела drill-прогона")

    if errors:
        for err in errors:
            print(f"[gate11] FAIL: {err}", file=sys.stderr)
        return 1

    print(
        f"[gate11] structural check PASS — мониторов {len(ids)}, у каждого есть "
        "триггер, действие и доказательство; gate 11 остаётся OPEN (human)"
    )
    print(
        "[gate11] напоминание: развёртывание мониторинга и доставка алертов — "
        "гейт оператора, этот PASS его не закрывает"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
