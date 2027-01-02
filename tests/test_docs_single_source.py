"""Единый источник истины для on-chain идентификаторов в документации.

README не дублирует адреса, code hash и deploy tx: они живут в
`docs/component-status.json` и `website/deployment.json`. Тесты ловят дрейф
человекочитаемой документации относительно реестров и `tolk/Acton.toml`.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HUMAN_DOCS = ("README.md", "README.en.md", "tolk/README.md")
HEX_RE = re.compile(r"\b[0-9a-f]{32,}\b")
ADDRESS_RE = re.compile(r"\b(?:kQ|0Q|EQ)[A-Za-z0-9_-]{20,}\b")
RU_NUMBERS = {8: "восемь", 9: "девять", 10: "десять", 11: "одиннадцать", 12: "двенадцать"}
EN_NUMBERS = {8: "eight", 9: "nine", 10: "ten", 11: "eleven", 12: "twelve"}


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def contract_count() -> int:
    body = read("tolk/Acton.toml")
    return len(re.findall(r"^\[contracts\.", body, flags=re.MULTILINE))


def acton_pin() -> str:
    match = re.search(r'acton\s*=\s*"([0-9.]+)"', read("tolk/Acton.toml"))
    assert match is not None, "tolk/Acton.toml: нет pins acton"
    return match.group(1)


class DocumentationSingleSourceTest(unittest.TestCase):
    def test_human_docs_have_no_onchain_identifiers(self) -> None:
        for rel in HUMAN_DOCS:
            body = read(rel)
            self.assertEqual(HEX_RE.findall(body), [], f"{rel}: хардкод hex-идентификатора")
            self.assertEqual(ADDRESS_RE.findall(body), [], f"{rel}: хардкод адреса")

    def test_readme_points_to_machine_registry(self) -> None:
        for rel in ("README.md", "README.en.md"):
            self.assertIn("docs/component-status.json", read(rel), f"{rel}: нет ссылки на реестр")

    def test_tolk_readme_matches_acton_pin(self) -> None:
        pin = acton_pin()
        body = read("tolk/README.md")
        self.assertIn(f"acton {pin}", body, "tolk/README.md: версия Acton расходится с Acton.toml")
        self.assertNotIn("1.2.1", body, "tolk/README.md: закреплён устаревший Acton")

    def test_target_count_is_not_stale_in_readme(self) -> None:
        count = contract_count()
        ru = read("README.md")
        en = read("README.en.md")
        self.assertIn(
            f"{RU_NUMBERS[count]} контрактных targets", ru, "README.md: число targets устарело"
        )
        self.assertIn(
            f"{EN_NUMBERS[count]} contract targets", en, "README.en.md: число targets устарело"
        )

    def test_rejected_proposal_carries_a_warning(self) -> None:
        body = read("docs/proposals/QUASAR_MASTER_TOLK_1_4_ACTON_TEST_SYNTHESIS.md")
        self.assertTrue(
            body.lstrip().startswith("> **ОТКЛОНЕНО"), "нет предупреждения об отклонении"
        )


if __name__ == "__main__":
    unittest.main()
