"""Регрессия подготовительных пакетов гейтов 4/6/11/13/16/17.

Тесты не доказывают, что гейт закрыт. Они следят за тем, чтобы
сгенерированные документы оставались на месте, соответствовали коду и не
объявляли человеческий гейт закрытым.
"""

from __future__ import annotations

import json
import re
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
HUMAN_GATES = (4, 6)
ROW_RE = re.compile(r"^\|\s*(\d+)\s*\|.*$", re.MULTILINE)


class GatePackTest(unittest.TestCase):
    def test_every_pack_exists_and_is_not_empty(self) -> None:
        for name, rel in PACKS.items():
            path = ROOT / rel
            self.assertTrue(path.exists(), f"{name}: нет файла {rel}")
            body = path.read_text(encoding="utf-8").strip()
            self.assertGreater(len(body), 200, f"{name}: файл пуст")

    def test_packs_do_not_claim_gate_closed(self) -> None:
        for name, rel in PACKS.items():
            if rel.endswith(".json"):
                continue
            text = (ROOT / rel).read_text(encoding="utf-8").lower()
            for phrase in ("gate закрыт", "гейт закрыт", "gate is closed", "closes gate"):
                self.assertNotIn(phrase, text, f"{name}: пакет не может закрывать гейт")

    def test_human_gates_stay_open(self) -> None:
        text = (ROOT / "docs/RELEASE_GATES_STATUS.md").read_text(encoding="utf-8")
        rows = {int(m.group(1)): m.group(0) for m in ROW_RE.finditer(text)}
        for gate in HUMAN_GATES:
            self.assertIn(gate, rows, f"gate {gate} отсутствует в таблице статусов")
            self.assertIn("OPEN", rows[gate], f"gate {gate} не может быть закрыт без человека")

    def test_waived_gate16_is_not_closed_or_a_release_prerequisite(self) -> None:
        text = (ROOT / "docs/RELEASE_GATES_STATUS.md").read_text(encoding="utf-8")
        rows = {int(m.group(1)): m.group(0) for m in ROW_RE.finditer(text)}
        self.assertIn(16, rows)
        self.assertIn("WAIVED — OWNER POLICY", rows[16])
        self.assertNotIn("CLOSED", rows[16])
        self.assertIn("Gate 4", rows[16])

    def test_audit_pack_states_its_own_limits(self) -> None:
        text = (ROOT / "docs/GATE16_AUDIT_PACK.md").read_text(encoding="utf-8")
        self.assertIn("scripts/build_audit_pack.py", text)
        self.assertIn("архивный индекс", text)
        self.assertIn("а не аудит", text)
        generator = (ROOT / "scripts/build_audit_pack.py").read_text(encoding="utf-8")
        self.assertIn("# Gate 16 — архивный пакет", generator)

    def test_runbook_covers_every_monitor(self) -> None:
        config = json.loads(
            (ROOT / "monitoring/monitoring.example.json").read_text(encoding="utf-8")
        )
        runbook = (ROOT / "docs/GATE11_MONITORING_RUNBOOK.md").read_text(encoding="utf-8")
        for monitor in config["monitors"]:
            self.assertIn(f"### {monitor['id']}", runbook, f"нет раздела для {monitor['id']}")


if __name__ == "__main__":
    unittest.main()
