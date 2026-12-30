"""Регрессия реестра статуса компонентов (issue #598).

Тесты не подтверждают безопасность и не закрывают гейты. Они следят, чтобы
реестр оставался согласованным с репозиторием, не фабриковал on-chain статусы
и не пропускал mainnet-записи.
"""

from __future__ import annotations

import copy
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import check_component_status as registry

TODAY = date(2026, 12, 30)


def load() -> dict:
    return json.loads((ROOT / "docs/component-status.json").read_text(encoding="utf-8"))


class ComponentStatusTest(unittest.TestCase):
    def check_with(self, payload: dict) -> list[str]:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "component-status.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            return registry.check(registry_path=path, today=TODAY)

    def test_registry_is_consistent_with_repository(self) -> None:
        problems = registry.check(today=TODAY)
        self.assertEqual(problems, [], "реестр статусов расходится с репозиторием")

    def test_every_abi_snapshot_has_an_entry(self) -> None:
        entries = {entry["abi"] for entry in load()["components"]}
        snapshots = {
            path.relative_to(ROOT).as_posix() for path in (ROOT / "docs/abi").glob("*.json")
        }
        self.assertEqual(snapshots - entries, set(), "ABI-снимок без записи в реестре")

    def test_verified_status_is_never_claimed(self) -> None:
        for entry in load()["components"]:
            self.assertEqual(
                entry["statuses"]["verified"],
                "UNKNOWN",
                f"{entry['id']}: независимой проверки не было, статус не может быть подтверждён",
            )

    def test_unknown_is_kept_for_unconfirmed_targets(self) -> None:
        for entry in load()["components"]:
            deployment = entry.get("deployment")
            if deployment is None:
                self.assertEqual(
                    entry["statuses"]["testnet-active"],
                    "UNKNOWN",
                    f"{entry['id']}: deployment не подтверждён, статус обязан быть UNKNOWN",
                )

    def test_confirmed_testnet_active_requires_address_and_hash(self) -> None:
        payload = load()
        for entry in payload["components"]:
            if entry.get("deployment") is None:
                continue
            broken = copy.deepcopy(payload)
            for candidate in broken["components"]:
                if candidate["id"] == entry["id"]:
                    candidate["deployment"]["address"] = ""
            problems = self.check_with(broken)
            self.assertTrue(
                any("адрес отсутствует" in problem for problem in problems),
                f"{entry['id']}: пустой адрес должен ломать проверку",
            )
            return
        self.fail("в реестре нет ни одной deployment-записи")

    def test_missing_evidence_file_is_fail_closed(self) -> None:
        payload = load()
        broken = copy.deepcopy(payload)
        broken["components"][0]["statuses"]["built"] = "CONFIRMED"
        broken["components"][0]["boc"] = "tolk/build/synchronized/boc/QuasarMissing.boc"
        problems = self.check_with(broken)
        self.assertTrue(
            any("build-hashes.json" in problem for problem in problems),
            "отсутствующий BOC обязан ломать проверку",
        )

    def test_mainnet_record_is_rejected(self) -> None:
        payload = load()
        broken = copy.deepcopy(payload)
        for entry in broken["components"]:
            if entry.get("deployment"):
                entry["deployment"]["network"] = "mainnet"
                break
        problems = self.check_with(broken)
        self.assertTrue(
            any("mainnet" in problem.lower() for problem in problems),
            "mainnet-запись должна отклоняться, пока mainnet NO-GO",
        )

    def test_expired_review_deadline_is_rejected(self) -> None:
        payload = load()
        broken = copy.deepcopy(payload)
        broken["components"][0]["reviewBy"] = "2026-01-01"
        problems = self.check_with(broken)
        self.assertTrue(
            any("срок актуальности" in problem for problem in problems),
            "истёкший срок актуальности evidence должен ломать проверку",
        )

    def test_secret_like_field_is_rejected(self) -> None:
        payload = load()
        broken = copy.deepcopy(payload)
        broken["components"][0]["deployment"]["mnemonic"] = "test"
        problems = self.check_with(broken)
        self.assertTrue(
            any("секреты" in problem for problem in problems),
            "поле с секретом должно отклоняться",
        )

    def test_document_is_generated_from_registry(self) -> None:
        doc = (ROOT / "docs/COMPONENT_STATUS.md").read_text(encoding="utf-8")
        self.assertEqual(doc, registry.render(load()), "docs/COMPONENT_STATUS.md устарел")
        self.assertIn("`UNKNOWN`", doc)
        self.assertNotIn("gate закрыт", doc.lower())

    def test_documentation_points_to_the_registry(self) -> None:
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        roadmap = (ROOT / "docs/ROADMAP.md").read_text(encoding="utf-8")
        self.assertIn("docs/COMPONENT_STATUS.md", readme, "README не ссылается на реестр")
        self.assertIn("COMPONENT_STATUS.md", roadmap, "ROADMAP не ссылается на реестр")


if __name__ == "__main__":
    unittest.main()
