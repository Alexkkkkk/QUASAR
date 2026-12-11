"""F-6.1: решение «внешний мультисиг / не enforced» проверяется машиной.

Тесты фиксируют две вещи:
  * при `PENDING` скрипт не требует адресов — выдумывать мультисиг нельзя;
  * при выборе пути (a) проверка падает fail-closed на EOA, пустом адресе,
    отсутствующем `code_hash` и совпадающих адресах ролей (политика §2.2).

Ни один тест не закрывает Gate 6.
"""

from __future__ import annotations

import copy
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODULE_PATH = ROOT / "scripts" / "check_signer_policy_roles.py"

spec = importlib.util.spec_from_file_location("check_signer_policy_roles", MODULE_PATH)
assert spec and spec.loader
gate6 = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = gate6  # dataclasses resolves annotations via sys.modules
spec.loader.exec_module(gate6)

HASH = "a" * 64


def matrix() -> dict:
    """Валидная матрица пути (a): мультисиг-кошельки с разными адресами."""
    thresholds = {
        "owner/admin": "3-of-5",
        "emergency guardian": "2-of-3",
        "treasury": "2-of-3",
        "AI oracle": "1 signer + rotation <= 90d",
    }
    roles = {}
    for role, threshold in thresholds.items():
        slug = role.split("/")[0].split(" ")[-1].lower()
        roles[role] = {
            "address": f"EQ_{slug}",
            "kind": "multisig",
            "code_hash": HASH,
            "threshold": threshold,
        }
    return {"decision": "EXTERNAL_MULTISIG", "roles": roles}


class EnforcementDecisionTest(unittest.TestCase):
    def test_pending_decision_requires_no_addresses(self) -> None:
        data = {
            "decision": "PENDING",
            "roles": {
                role: {"address": None, "kind": None, "code_hash": None, "threshold": "x"}
                for role in gate6.ENFORCED_ROLES
            },
        }
        self.assertEqual(gate6.validate_enforcement(data), [])

    def test_not_enforced_requires_no_addresses(self) -> None:
        data = copy.deepcopy(matrix())
        data["decision"] = "NOT_ENFORCED"
        for spec_ in data["roles"].values():
            spec_.update(address=None, kind=None, code_hash=None)
        self.assertEqual(gate6.validate_enforcement(data), [])

    def test_unknown_decision_fails(self) -> None:
        data = copy.deepcopy(matrix())
        data["decision"] = "PROBABLY_FINE"
        errors = gate6.validate_enforcement(data)
        self.assertTrue(any("не распознано" in err for err in errors), errors)

    def test_missing_role_fails(self) -> None:
        data = copy.deepcopy(matrix())
        del data["roles"]["treasury"]
        errors = gate6.validate_enforcement(data)
        self.assertTrue(any("treasury" in err for err in errors), errors)

    def test_valid_external_multisig_passes(self) -> None:
        self.assertEqual(gate6.validate_enforcement(matrix()), [])

    def test_eoa_owner_fails_closed(self) -> None:
        data = copy.deepcopy(matrix())
        data["roles"]["owner/admin"]["kind"] = "eoa"
        errors = gate6.validate_enforcement(data)
        self.assertTrue(any("EOA" in err for err in errors), errors)

    def test_empty_address_fails_closed(self) -> None:
        data = copy.deepcopy(matrix())
        data["roles"]["emergency guardian"]["address"] = None
        errors = gate6.validate_enforcement(data)
        self.assertTrue(any("не записан" in err for err in errors), errors)

    def test_missing_code_hash_fails_closed(self) -> None:
        data = copy.deepcopy(matrix())
        data["roles"]["treasury"]["code_hash"] = "n/a"
        errors = gate6.validate_enforcement(data)
        self.assertTrue(any("code_hash" in err for err in errors), errors)

    def test_shared_address_breaks_separation_of_duties(self) -> None:
        data = copy.deepcopy(matrix())
        data["roles"]["treasury"]["address"] = data["roles"]["owner/admin"]["address"]
        errors = gate6.validate_enforcement(data)
        self.assertTrue(any("разделение" in err for err in errors), errors)

    def test_repository_matrix_is_parseable_and_still_open(self) -> None:
        data = gate6.load_enforcement()
        self.assertIn(str(data["decision"]).upper(), gate6.DECISIONS)
        self.assertEqual(gate6.validate_enforcement(data), [])


class EnforcementClassificationTest(unittest.TestCase):
    def test_economic_limits_are_not_signer_thresholds(self) -> None:
        signer, economic, crypto = gate6.threshold_enforcement()
        self.assertEqual(signer, [], "порог подписантов в Tolk не ожидается (F-6.1)")
        self.assertTrue(economic, "экономические лимиты buyback должны размечаться")
        self.assertTrue(crypto, "поле signature кадра оракула должно размечаться")


if __name__ == "__main__":
    unittest.main()
