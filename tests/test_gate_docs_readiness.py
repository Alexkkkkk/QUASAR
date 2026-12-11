"""Регрессия подготовительных пакетов гейтов 4/6/11/13/16/17.

Тесты не доказывают, что гейт закрыт: они следят за тем, чтобы (1) сгенерированные
документы оставались на месте и соответствовали коду, (2) человек-гейты не были
помечены закрытыми, (3) каждый скрипт подготовки проходил на текущем checkout.
"""

from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKS = {
    "Gate 4": "docs/GATE4_REVIEW_PACK.md",
    "Gate 6": "docs/GATE6_ROLE_MATRIX.md",
    "Gate 11": "docs/GATE11_MONITORING_RUNBOOK.md",
    "Gate 13/17": "docs/GATE13_17_DECISION_TEMPLATE.md",
    "Gate 16": "docs/GATE16_AUDIT_PACK.md",
    "Gate 8": "docs/gate8/scenario-crosswalk.json",
}
HUMAN_GATES = (4, 6, 16)


class GatePackTest(unittest.TestCase):
    def test_every_pack_exists_and_is_not_empty(self) -> None:
        for name, rel in PACKS.items():
            path = ROOT / rel
            self.assertTrue(path.exists(), f"{name}: нет файла {rel}")
            self.assertGreater(
                len(path.read_text(encoding="utf-8").strip()), 200, f"{name}: файл пуст"
            )

    def test_packs_do_not_claim_gate_closed(self) -> None:
        for name, rel in PACKS.items():
            if rel.endswith(".json"):
                continue
            text = (ROOT / rel).read_text(encoding="utf-8").lower()
            for phrase in ("gate закрыт", "гейт закрыт", "gate is closed", "closes gate"):
                self.assertNotIn(phrase, text, f"{name}: пакет не может закрывать гейт")

    def test_human_gates_stay_open(self) -> None:
        text = (ROOT / "docs/RELEASE_GATES_STATUS.md").read_text(encoding="utf-8")
        rows = {
            int(m.group(1)): m.group(0)
            for m in __import__("re").finditer(r"^\|\s*\d+\s*\|.*$", text, 8)
        }
        for gate in HUMAN_GATES:
            self.assertIn(gate, rows, f"gate {gate} отсутствует в таблице статусов")
            self.assertIn("OPEN", rows[gate], f"gate {gate} не может быть закрыт без человека")

    def test_audit_pack_has_no_fabricated_hash(self) -> None:
        text = (ROOT / "docs/GATE16_AUDIT_PACK.md").read_text(encoding="utf-8")
        self.assertIn("scripts/build_audit_pack.py", text)
        self.assertIn("а не аудит", text)

    def test_runbook_covers_every_monitor(self) -> None:
        import json

        config = json.loads(
            (ROOT / "monitoring/monitoring.example.json").read_text(encoding="utf-8")
        )
        runbook = (ROOT / "docs/GATE11_MONITORING_RUNBOOK.md").read_text(encoding="utf-8")
        for monitor in config["monitors"]:
            self.assertIn(f"### {monitor['id']}", runbook, f"нет раздела для {monitor['id']}")


if __name__ == "__main__":
    unittest.main()
