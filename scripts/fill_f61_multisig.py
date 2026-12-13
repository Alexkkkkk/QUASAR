#!/usr/bin/env python3
"""Одна команда для пути (a): проверить четыре кошелька в сети и записать решение.

Принимает адреса четырёх ролей, перечитывает состояние каждого счёта из сети,
считает фактический `code_hash` из BOC кода и **только если** каждый адрес
действительно является активным мультисиг-кошельком с ненулевым балансом —
переключает `docs/gate6/signer-enforcement.json` на `EXTERNAL_MULTISIG`.

Если хотя бы один адрес не подтверждается, файл не меняется (fail-closed):
выдумать мультисиг этот скрипт не может, он умеет только подтверждать.

    python3 scripts/fill_f61_multisig.py \\
        --owner    EQ... \\
        --guardian EQ... \\
        --treasury EQ... \\
        --oracle   EQ...

    python3 scripts/fill_f61_multisig.py --owner ... --dry-run   # только показать

После записи автоматически прогоняются:
`check_f61_decided.py`, `check_signer_policy_roles.py`, `verify_f61_live.py`.
"""

from __future__ import annotations

import argparse
import datetime
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DECISION_FILE = ROOT / "docs" / "gate6" / "signer-enforcement.json"
LIVE_SCRIPT = ROOT / "scripts" / "verify_f61_live.py"
ROLE_FLAGS = (
    ("owner/admin", "owner"),
    ("emergency guardian", "guardian"),
    ("treasury", "treasury"),
    ("AI oracle", "oracle"),
)


def load_live():
    spec = importlib.util.spec_from_file_location("verify_f61_live", LIVE_SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def probe(live, role: str, address: str) -> dict:
    """Прочитать факты о счёте и отказаться, если это не мультисиг-кошелёк."""
    info = live.account(address)
    status = str(info.get("status") or "").lower()
    if status != "active":
        raise live.CheckFailed(
            f"{role}: {address} имеет статус {status or 'unknown'}, нужен active"
        )
    try:
        balance = int(info.get("balance") or 0)
    except (TypeError, ValueError) as exc:
        raise live.CheckFailed(f"{role}: нечитаемый баланс: {exc}") from exc
    if balance <= 0:
        raise live.CheckFailed(f"{role}: {address} с балансом 0 — незадеплоенный адрес не кастодия")

    answering: list[str] = []
    for method in live.MULTISIG_METHODS:
        try:
            response = live.run_method(address, method)
        except live.CheckFailed:
            continue
        if int(response.get("exit_code", -1)) == 0 and response.get("stack"):
            answering.append(method)
    if not answering:
        raise live.CheckFailed(
            f"{role}: {address} не отвечает ни одним из методов "
            f"{', '.join(live.MULTISIG_METHODS)} — это не мультисиг (EOA, jetton-мастер "
            "или коллекция не принимаются)"
        )

    code = str(info.get("code") or "")
    if not code:
        raise live.CheckFailed(f"{role}: {address} не отдаёт код")
    digest = live.code_hash_from_code(code)
    return {
        "address": address,
        "status": status,
        "balance": balance,
        "methods": answering,
        "code_hash": digest,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--owner", required=True, help="адрес мультисига owner/admin (3-of-5)")
    parser.add_argument("--guardian", required=True, help="адрес мультисига guardian (2-of-3)")
    parser.add_argument("--treasury", required=True, help="адрес мультисига treasury (2-of-3)")
    parser.add_argument("--oracle", required=True, help="адрес кошелька AI oracle (1 подписант)")
    parser.add_argument(
        "--kind", default="multisig", help="значение kind для записи (по умолчанию multisig)"
    )
    parser.add_argument("--decided-by", default="Alexkkkkk", help="кто фиксирует решение")
    parser.add_argument("--file", type=Path, default=DECISION_FILE)
    parser.add_argument(
        "--dry-run", action="store_true", help="показать результат, не записывая файл"
    )
    args = parser.parse_args()

    supplied = {
        "owner/admin": args.owner.strip(),
        "emergency guardian": args.guardian.strip(),
        "treasury": args.treasury.strip(),
        "AI oracle": args.oracle.strip(),
    }
    for role, address in supplied.items():
        if not address:
            print(f"::error::{role}: адрес не передан", file=sys.stderr)
            return 1
    duplicates = {a for a in supplied.values() if list(supplied.values()).count(a) > 1}
    if duplicates:
        print(
            "::error::адреса ролей должны различаться (политика §2.2): "
            + ", ".join(sorted(duplicates)),
            file=sys.stderr,
        )
        return 1

    live = load_live()
    observed: dict[str, dict] = {}
    errors: list[str] = []
    for role, address in supplied.items():
        try:
            observed[role] = probe(live, role, address)
        except live.CheckFailed as exc:
            errors.append(str(exc))
        else:
            print(
                f"[ok] {role}: {address} active, баланс {observed[role]['balance']}, "
                f"методы {', '.join(observed[role]['methods'])}, "
                f"code_hash {observed[role]['code_hash']}"
            )

    if errors:
        for err in errors:
            print(f"::error::путь (a) не записан: {err}", file=sys.stderr)
        print(
            "[fill] файл не изменён: сначала должны существовать четыре подтверждённых "
            "мультисиг-кошелька",
            file=sys.stderr,
        )
        return 1

    data = json.loads(args.file.read_text(encoding="utf-8"))
    roles = data.get("roles") if isinstance(data.get("roles"), dict) else {}
    now = datetime.datetime.now(datetime.UTC).replace(microsecond=0)
    data["decision"] = "EXTERNAL_MULTISIG"
    data["decided_by"] = args.decided_by
    data["decided_at"] = now.isoformat().replace("+00:00", "Z")
    data["rationale"] = (
        "F-6.1 (a): каждая роль управляется внешним мультисиг-кошельком. Адреса и code_hash "
        "подтверждены по сети скриптом scripts/fill_f61_multisig.py: счёт active, баланс > 0, "
        "отвечают мультисиг-методы, хеш кода совпадает с BOC, адреса ролей различаются. "
        "Пороги 3-of-5 / 2-of-3 / 1+ротация исполняются кошельком, вне Tolk-контрактов; "
        "Gate 6 остаётся OPEN — HUMAN до чтения порогов из сети и фиксации кастодии."
    )
    for role, _flag in ROLE_FLAGS:
        record = roles.get(role) if isinstance(roles.get(role), dict) else {}
        record["address"] = observed[role]["address"]
        record["kind"] = args.kind
        record["code_hash"] = observed[role]["code_hash"]
        record.setdefault("threshold", "")
        roles[role] = record
    data["roles"] = roles

    rendered = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if args.dry_run:
        print("[fill] --dry-run: файл не записан, содержимое ниже")
        print(rendered)
        return 0

    args.file.write_text(rendered, encoding="utf-8")
    print(f"[fill] записано: {args.file.relative_to(ROOT)} (decision=EXTERNAL_MULTISIG)")

    gates = (
        ("check_f61_decided.py", [sys.executable, "scripts/check_f61_decided.py"]),
        ("check_signer_policy_roles.py", [sys.executable, "scripts/check_signer_policy_roles.py"]),
        ("verify_f61_live.py", [sys.executable, "scripts/verify_f61_live.py"]),
    )
    failed = False
    for name, command in gates:
        completed = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)
        tail = (completed.stdout or completed.stderr).strip().splitlines()
        print(f"[gate] {name}: exit {completed.returncode} — {tail[-1] if tail else ''}")
        if completed.returncode != 0:
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
