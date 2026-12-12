"""F-6.1: путь (a) проверяется по сети, а не по форме записи.

Тесты фиксируют дыру, найденную в `check_f61_decided.py`: он принимает любой
непустой `address` и любые 64 hex в `code_hash`. `scripts/verify_f61_live.py`
закрывает её, перечитывая состояние счёта из сети и пересчитывая хеш кода.

Сетевые тесты помечаются `skip` при недоступности публичного endpoint: они
проверяют реальность, и выдумывать её вместо сети нельзя.
"""

from __future__ import annotations

import copy
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

LIVE_PATH = ROOT / "scripts" / "verify_f61_live.py"
spec = importlib.util.spec_from_file_location("verify_f61_live", LIVE_PATH)
assert spec and spec.loader
live = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = live
spec.loader.exec_module(live)

BYPASS_HASH = "a" * 64
USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"
V4_WALLET = "UQCZ10Eh8IJ5sFC6JKn-YralMF45Bk5fkNT6SqTHSIRGxfQv"
THRESHOLDS = {
    "owner/admin": "3-of-5",
    "emergency guardian": "2-of-3",
    "treasury": "2-of-3",
    "AI oracle": "1 signer + rotation <= 90d",
}


def bypass_matrix() -> dict:
    """Ровно та подстановка, которая проходила офлайн-проверку формы."""
    roles = {}
    for index, (role, threshold) in enumerate(THRESHOLDS.items()):
        roles[role] = {
            "address": f"EQFAKE{index}",
            "kind": "multisig",
            "code_hash": BYPASS_HASH,
            "threshold": threshold,
        }
    return {"decision": "EXTERNAL_MULTISIG", "roles": roles}


def single_address_matrix(address: str, kind: str = "multisig") -> dict:
    roles = {
        role: {
            "address": f"{address}#{index}" if index else address,
            "kind": kind,
            "code_hash": BYPASS_HASH,
            "threshold": threshold,
        }
        for index, (role, threshold) in enumerate(THRESHOLDS.items())
    }
    return {"decision": "EXTERNAL_MULTISIG", "roles": roles}


def network_available() -> bool:
    try:
        live.account(USDT_MASTER)
    except live.CheckFailed:
        return False
    return True


class OfflineContractTest(unittest.TestCase):
    """Логика без сети: инъекция транспорта вместо реальных вызовов."""

    def test_pending_and_not_enforced_need_no_network(self) -> None:
        for decision in ("PENDING", "NOT_ENFORCED"):
            data = {"decision": decision, "roles": {}}
            self.assertEqual(live.verify(data), ([], []))

    def test_eoa_kind_rejected_before_any_request(self) -> None:
        original = live.account
        live.account = lambda address: self.fail("network must not be touched for an EOA kind")
        try:
            data = single_address_matrix(V4_WALLET, kind="eoa")
            _, errors = live.verify(data)
        finally:
            live.account = original
        self.assertTrue(any("not a multisig" in error for error in errors), errors)

    def test_unfunded_placeholder_rejected(self) -> None:
        original = live.account
        original_method = live.run_method
        live.account = lambda address: {"status": "active", "balance": "0", "code": "te6cckE="}
        live.run_method = lambda address, method: {"exit_code": 0, "stack": [{"type": "num"}]}
        try:
            _, errors = live.verify(single_address_matrix(V4_WALLET))
        finally:
            live.account = original
            live.run_method = original_method
        self.assertTrue(any("balance is 0" in error for error in errors), errors)

    def test_inactive_account_rejected(self) -> None:
        original_account = live.account
        live.account = lambda address: {"status": "uninit", "balance": "100", "code": ""}
        try:
            _, errors = live.verify(single_address_matrix(V4_WALLET))
        finally:
            live.account = original_account
        self.assertTrue(any("uninit" in error for error in errors), errors)

    def test_duplicate_address_fails_closed(self) -> None:
        original_account = live.account
        live.account = lambda address: {"status": "uninit", "balance": "0", "code": ""}
        try:
            data = single_address_matrix(V4_WALLET)
            for role in data["roles"]:
                data["roles"][role]["address"] = V4_WALLET
            _, errors = live.verify(data)
        finally:
            live.account = original_account
        self.assertTrue(any("duplicates" in error for error in errors), errors)


@unittest.skipUnless(network_available(), "public TON endpoint is unreachable")
class LiveBypassTest(unittest.TestCase):
    """Регрессия на реальной сети: старые способы пройти проверку больше не проходят."""

    def test_fake_addresses_with_fake_hash_fail(self) -> None:
        observed, errors = live.verify(copy.deepcopy(bypass_matrix()))
        self.assertEqual(observed, [])
        self.assertTrue(errors, "подстановка EQFAKE* + 'a'*64 не должна проходить")

    def test_usdt_master_is_not_a_multisig_wallet(self) -> None:
        _, errors = live.verify(single_address_matrix(USDT_MASTER))
        self.assertTrue(
            any("not a multisig" in error or "balance" in error for error in errors), errors
        )

    def test_v4_wallet_is_rejected(self) -> None:
        _, errors = live.verify(single_address_matrix(V4_WALLET))
        self.assertTrue(
            any("not a multisig" in error or "balance is 0" in error for error in errors), errors
        )

    def test_live_code_hash_differs_from_placeholder(self) -> None:
        info = live.account(USDT_MASTER)
        digest = live.code_hash_from_code(str(info["code"]))
        self.assertEqual(len(digest), 64)
        self.assertNotEqual(digest, BYPASS_HASH)
        # Хеш обязан быть воспроизводимым: тот же вход — тот же хеш.
        self.assertEqual(digest, live.code_hash_from_code(str(info["code"])))


if __name__ == "__main__":
    unittest.main()
