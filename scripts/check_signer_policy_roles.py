#!/usr/bin/env python3
"""Сверка политики подписантов (Gate 6) с фактическими ролями в Tolk-контрактах.

Проверка читает `docs/SIGNER_MULTISIG_POLICY.md` и `tolk/contracts/*.tolk`,
строит матрицу «роль -> слот в контракте -> операция -> порог из политики» и
падает, если ожидаемая возможность отсутствует в коде.

Что проверка НЕ делает: не подтверждает, что мультисиг развёрнут, не читает
сеть и не создаёт ключи. Пороги мультисига живут вне контрактов, поэтому
их исполнение остаётся человеческим гейтом (Gate 6).

Использование:
    python3 scripts/check_signer_policy_roles.py
    python3 scripts/check_signer_policy_roles.py --write
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTRACTS = ROOT / "tolk" / "contracts"
POLICY = ROOT / "docs" / "SIGNER_MULTISIG_POLICY.md"
OUT = ROOT / "docs" / "GATE6_ROLE_MATRIX.md"

# Ожидаемые возможности: (роль, контракт, regex слота, regex операции, описание)
EXPECTED: tuple[tuple[str, str, str, str, str], ...] = (
    (
        "owner/admin",
        "QuasarMaster.tolk",
        r"\bowner\b",
        r"\b(ProposeOwner|AcceptOwner)\b",
        "смена владельца идёт через двухшаговую передачу ProposeOwner -> AcceptOwner",
    ),
    (
        "owner/admin",
        "QuasarAdminTimelock.tolk",
        r"\badmin\b",
        r"\bQueueAdminCall\b",
        "привилегированный вызов ставится в очередь timelock",
    ),
    (
        "emergency guardian",
        "QuasarMaster.tolk",
        r"\bguardian\b",
        r"\bGuardianPause\b",
        "guardian может ставить паузу отдельной операцией",
    ),
    (
        "treasury",
        "QuasarMaster.tolk",
        r"\btreasury\b",
        r"\btreasuryPayout",
        "казна получает выплаты, админ-вызовов не подписывает",
    ),
    (
        "AI oracle",
        "QuasarMaster.tolk",
        r"\boracleAddress\b",
        r"\bAi\w+",
        "оракул подаёт сигналы, админ-прав нет",
    ),
    (
        "AI oracle (отзыв)",
        "QuasarMaster.tolk",
        r"\bOwnerOverride\b",
        r"\bOwnerOverride\b",
        "подписанные действия оракула обратимы владельцем",
    ),
)

# Пороги из политики (docs/SIGNER_MULTISIG_POLICY.md §1).
POLICY_THRESHOLDS: dict[str, str] = {
    "owner/admin": "3-of-5, вызовы только через timelock, delay >= 259200 c",
    "emergency guardian": "2-of-3, отдельный набор ключей, пауза/отмена без mint и вывода",
    "treasury": "2-of-3, только приём, без админ-вызовов",
    "AI oracle": "1 подписант, ротация <= 90 дней, лимиты в контракте",
    "testnet deployer": "один ключ, вне репозитория, выводится из эксплуатации",
}


@dataclass
class Hit:
    role: str
    contract: str
    slot: str
    slot_line: int | None
    op: str
    op_line: int | None
    note: str


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def find(text: str, pattern: str) -> tuple[str, int | None]:
    """Вернуть первое совпадение и номер строки (1-based)."""
    match = re.search(pattern, text)
    if match is None:
        return "", None
    line = text.count("\n", 0, match.start()) + 1
    return match.group(0), line


def policy_thresholds() -> set[str]:
    """Роли, реально перечисленные в таблице политики."""
    if not POLICY.exists():
        return set()
    found: set[str] = set()
    for line in read(POLICY).splitlines():
        if not line.startswith("|"):
            continue
        for key in POLICY_THRESHOLDS:
            head = key.split(" (")[0]
            if head.lower() in line.lower():
                found.add(key)
    return found


def build() -> tuple[list[Hit], list[str]]:
    hits: list[Hit] = []
    errors: list[str] = []
    for role, name, slot_re, op_re, note in EXPECTED:
        path = CONTRACTS / name
        if not path.exists():
            errors.append(f"нет контракта {name} для роли {role}")
            continue
        text = read(path)
        slot, slot_line = find(text, slot_re)
        op, op_line = find(text, op_re)
        if not slot:
            errors.append(f"{name}: не найден слот роли {role} ({slot_re})")
        if not op:
            errors.append(f"{name}: не найдена операция для роли {role} ({op_re})")
        hits.append(Hit(role, name, slot or "—", slot_line, op or "—", op_line, note))
    return hits, errors


def threshold_enforcement() -> tuple[bool, str]:
    """Пороги мультисига ищутся в контрактах: ожидается отсутствие."""
    patterns = (r"\bmultisig\b", r"\bthreshold\b", r"\bsignature\b")
    hits: list[str] = []
    for path in sorted(CONTRACTS.glob("*.tolk")):
        text = read(path)
        for pattern in patterns:
            for match in re.finditer(pattern, text):
                line = text.count("\n", 0, match.start()) + 1
                hits.append(f"{path.name}:{line}:{match.group(0)}")
    return bool(hits), ", ".join(hits[:6]) if hits else "нет совпадений"


def render(hits: list[Hit], errors: list[str], enforcement: tuple[bool, str]) -> str:
    found, sample = enforcement
    lines = [
        "# Gate 6 — матрица ролей: политика против кода",
        "",
        "> Файл сгенерирован `scripts/check_signer_policy_roles.py --write`.",
        "> Он фиксирует наличие ролей и операций в исходниках и **не** подтверждает",
        "> развёрнутый мультисиг, пороги on-chain или владение ключами. Gate 6",
        "> остаётся `OPEN — HUMAN`.",
        "",
        "## 1. Роли и операции",
        "",
        "| Роль | Контракт | Слот | Операция | Требование политики | Примечание |",
        "|---|---|---|---|---|---|",
    ]
    for hit in hits:
        slot = f"`{hit.slot}`" + (f" (L{hit.slot_line})" if hit.slot_line else "")
        op = f"`{hit.op}`" + (f" (L{hit.op_line})" if hit.op_line else "")
        requirement = POLICY_THRESHOLDS.get(hit.role, "—")
        lines.append(
            f"| {hit.role} | `{hit.contract}` | {slot} | {op} | {requirement} | {hit.note} |"
        )
    lines += [
        "",
        "## 2. Где исполняются пороги",
        "",
        f"Совпадения по `multisig` / `threshold` / `signature` в `tolk/contracts/`: {sample}.",
        "",
        (
            "**F-6.1 (medium, by design):** в контрактах нет логики порогов. Роль — "
            "один адрес, поэтому 3-of-5, 2-of-3 и 1+ротация обеспечиваются кошельком-"
            "мультисигом снаружи контракта. Политика §1 должна читаться как требование "
            "к типу адреса в слоте, а не как проверка внутри Tolk. Расхождением кода "
            "это не является, но должно быть зафиксировано в evidence pack §4."
            if not found
            else "**F-6.1 (изменено):** найдены совпадения в контрактах — проверить "
            "вручную, относятся ли они к порогам подписантов или к экономическим "
            "лимитам (buyback / veto)."
        ),
        "",
        "## 3. Сверка с политикой",
        "",
        f"Роли, найденные в таблице `docs/SIGNER_MULTISIG_POLICY.md`: "
        f"{', '.join(sorted(policy_thresholds())) or 'таблица не прочитана'}.",
        "",
        "## 4. Результат машинной проверки",
        "",
        (
            "- PASS: все ожидаемые слоты и операции присутствуют."
            if not errors
            else "- FAIL:\n" + "\n".join(f"  - {err}" for err in errors)
        ),
        "",
        "## 5. Что остаётся человеку (Gate 6)",
        "",
        "- [ ] Развернуть мультисиги owner/admin 3-of-5, guardian 2-of-3, treasury 2-of-3.",
        "- [ ] Подтвердить пороги чтением сети и записать адреса в evidence pack §4.",
        "- [ ] Провести pause drill силами guardian на testnet.",
        "- [ ] Зафиксировать `get_min_delay() >= 259200`.",
        "- Ключи и мнемоники в репозиторий не попадают никогда (политика §2.1).",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="записать docs/GATE6_ROLE_MATRIX.md")
    args = parser.parse_args()

    hits, errors = build()
    enforcement = threshold_enforcement()
    report = render(hits, errors, enforcement)

    if args.write:
        OUT.write_text(report, encoding="utf-8")
        print(f"[gate6] отчёт записан: {OUT.relative_to(ROOT)}")

    print(report if not args.write else f"[gate6] строк матрицы: {len(hits)}")
    if errors:
        for err in errors:
            print(f"[gate6] FAIL: {err}", file=sys.stderr)
        return 1
    print(f"[gate6] PASS: ролей проверено {len(hits)}, расхождений с политикой нет")
    return 0


if __name__ == "__main__":
    sys.exit(main())
