"""Регрессия crosswalk Gate 8 и отсутствия фабрикованного evidence.

Тесты работают без сети и без node-зависимостей: проверяют, что crosswalk
покрывает ровно те 16 ID, которые требует машинный валидатор, и что ни один
сценарий не помечен PASS, пока on-chain прогон не выполнен.
"""

from __future__ import annotations

import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODULE_PATH = ROOT / "scripts" / "check_gate8_crosswalk.py"


def load_module():
    spec = importlib.util.spec_from_file_location("gate8_crosswalk", MODULE_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


class Gate8CrosswalkTest(unittest.TestCase):
    def setUp(self) -> None:
        self.module = load_module()

    def test_validator_has_16_scenarios(self) -> None:
        self.assertEqual(len(self.module.validator_scenarios()), 16)

    def test_crosswalk_is_consistent(self) -> None:
        self.assertEqual(self.module.check(), [])

    def test_every_group_covered(self) -> None:
        data = json.loads(self.module.CROSSWALK.read_text(encoding="utf-8"))
        groups = {item["bGroup"] for item in data["scenarios"]}
        groups |= {item["bGroup"] for item in data["crossCutting"]}
        for group in self.module.REQUIRED_GROUPS:
            self.assertIn(group, groups)

    def test_no_fabricated_pass(self) -> None:
        data = json.loads(self.module.CROSSWALK.read_text(encoding="utf-8"))
        for item in data["scenarios"]:
            self.assertNotIn("txHash", item)
            self.assertNotEqual(item.get("status", "PENDING"), "PASS")
        for group in data["groups"]:
            if group["id"] in self.module.REQUIRED_GROUPS:
                self.assertEqual(group["status"], "PENDING")

    def test_categories_match_validator(self) -> None:
        expected = self.module.validator_scenarios()
        data = json.loads(self.module.CROSSWALK.read_text(encoding="utf-8"))
        mapped = {item["id"]: item["category"] for item in data["scenarios"]}
        for scenario_id, (_, category) in expected.items():
            self.assertEqual(mapped[scenario_id], category)

    def test_master_scenarios_use_the_deployed_core_target(self) -> None:
        data = json.loads(self.module.CROSSWALK.read_text(encoding="utf-8"))
        targets = {
            item["id"]: item.get("targetContract")
            for item in data["scenarios"]
            if item["id"].startswith("master-")
        }
        self.assertEqual(set(targets.values()), {"QuasarMasterCore"})


if __name__ == "__main__":
    unittest.main()
