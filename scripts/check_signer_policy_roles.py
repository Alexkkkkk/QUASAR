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
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTRACTS = ROOT / "tolk" / "contracts"
POLICY = ROOT / "docs" / "SIGNER_MULTISIG_POLICY.md"
OUT = ROOT / "docs" / "GATE6_ROLE_MATRIX.md"
ENFORCEMENT = ROOT / "docs" / "gate6" / "signer-enforcement.json"

# Решения по F-6.1. Ни одно из них не закрывает Gate 6 — он закрывается только
# развёрнутыми мультисигами и чтением порогов из сети.
DECISIONS: dict[str, str] = {
    "PENDING": "решение не принято — Gate 6 не закрывается ни одним деплоем",
    "EXTERNAL_MULTISIG": "(a) адрес роли принадлежит внешнему мультисиг-кошельку",
    "NOT_ENFORCED": "(b) политика не исполняется контрактами и помечена как таковая",
}
ENFORCED_ROLES: tuple[str, ...] = ("owner/admin", "emergency guardian", "treasury", "AI oracle")
SIGNER_PATTERNS = (r"\bmultisig\b", r"\bthreshold\b", r"\bsignature\b")
ECONOMIC_MARKERS = (
    "buyback",
    "burn",
    "cooldown",
    "pool",
    "fee",
    "limit",
    "percent",
    "price",
    "reserve",
)
EOA_KINDS = {"", "eoa", "single", "single-key", "wallet-v4-single"}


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


def classify(line: str, window: str) -> str:
    """Отнести совпадение к классу: подпись / экономический лимит / не разобрано.

    Смотрим строку и её окно: `threshold: coins` внутри структуры buyback — это
    экономический лимит, а имя поля само по себе этого не показывает.
    """
    low = line.lower()
    if "signature" in low or "bits512" in low:
        return "crypto"
    if any(marker in low for marker in ECONOMIC_MARKERS):
        return "economic"
    if any(marker in window.lower() for marker in ECONOMIC_MARKERS):
        return "economic"
    return "signer"


def threshold_enforcement() -> tuple[list[str], list[str], list[str]]:
    """Классифицировать совпадения `multisig`/`threshold`/`signature` в контрактах.

    Ожидание F-6.1: класс `signer` пуст — порогов набора подписантов в Tolk нет.
    Экономические лимиты buyback и поле `signature` кадра оракула порогами не являются.
    """
    buckets: dict[str, list[str]] = {"signer": [], "economic": [], "crypto": []}
    for path in sorted(CONTRACTS.glob("*.tolk")):
        text = read(path)
        file_lines = text.splitlines()
        for pattern in SIGNER_PATTERNS:
            for match in re.finditer(pattern, text):
                line_no = text.count("\n", 0, match.start()) + 1
                line = file_lines[line_no - 1] if line_no else ""
                window = "\n".join(file_lines[max(0, line_no - 7) : line_no + 6])
                buckets[classify(line, window)].append(f"{path.name}:{line_no}:{match.group(0)}")
    return buckets["signer"], buckets["economic"], buckets["crypto"]


def load_enforcement() -> dict:
    """Машиночитаемое решение по F-6.1 (`docs/gate6/signer-enforcement.json`)."""
    if not ENFORCEMENT.exists():
        return {"decision": "MISSING", "roles": {}}
    return json.loads(ENFORCEMENT.read_text(encoding="utf-8"))


def validate_enforcement(data: dict) -> list[str]:
    """Проверить решение F-6.1.

    При выборе пути (a) проверка fail-closed: адрес роли обязателен, тип не EOA,
    code_hash записан, адреса ролей различаются (политика §2.2). При PENDING и (b)
    адреса не требуются — требовать их значило бы выдумать мультисиг.
    """
    errors: list[str] = []
    decision = str(data.get("decision") or "MISSING").upper()
    if decision not in DECISIONS:
        errors.append(
            "docs/gate6/signer-enforcement.json: решение "
            f"{decision!r} не распознано; ожидается одно из {', '.join(DECISIONS)}"
        )
    roles = data.get("roles") or {}
    for role in ENFORCED_ROLES:
        spec = roles.get(role)
        if not isinstance(spec, dict):
            errors.append(f"signer-enforcement: нет записи для роли {role}")
            continue
        if not str(spec.get("threshold") or "").strip():
            errors.append(f"signer-enforcement: {role} без ожидаемого порога политики")
    if decision != "EXTERNAL_MULTISIG":
        return errors

    seen: dict[str, str] = {}
    for role in ENFORCED_ROLES:
        spec = roles.get(role) or {}
        address = str(spec.get("address") or "").strip()
        kind = str(spec.get("kind") or "").strip().lower()
        code_hash = str(spec.get("code_hash") or "").strip()
        if not address:
            errors.append(f"[a] {role}: адрес мультисига не записан")
        if kind in EOA_KINDS:
            errors.append(
                f"[a] {role}: kind={kind or '—'} — путь (a) требует мультисиг-кошелёк, EOA запрещён"
            )
        if not re.fullmatch(r"[0-9a-fA-F]{64}", code_hash):
            errors.append(f"[a] {role}: code_hash должен быть 64 hex (фактический код кошелька)")
        if address and address in seen:
            errors.append(
                f"[a] {role}: адрес совпадает с {seen[address]} — нарушено разделение "
                "обязанностей (политика §2.2)"
            )
        elif address:
            seen[address] = role
    return errors


def render(
    hits: list[Hit],
    errors: list[str],
    enforcement: tuple[list[str], list[str], list[str]],
    enforcement_data: dict,
) -> str:
    signer, economic, crypto = enforcement
    decision = str(enforcement_data.get("decision") or "MISSING").upper()
    decision_line = DECISIONS.get(decision, "решение не распознано")
    pending = decision != "EXTERNAL_MULTISIG"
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
        "Классификация совпадений `multisig` / `threshold` / `signature` в `tolk/contracts/`:",
        "",
        "| Класс | Совпадений | Что это |",
        "|---|---|---|",
        f"| Порог набора подписантов | {len(signer)} | исполнение N-of-M внутри контракта |",
        f"| Экономический лимит | {len(economic)} | `buybackThreshold`, `cooldown`, `burnPercent` — лимиты buyback, не подписанты |",
        f"| Криптографическая подпись | {len(crypto)} | поле `signature` кадра оракула, не набор ключей |",
        "",
        (
            "**F-6.1 (fact):** порогов набора подписантов в контрактах нет. Роль — один "
            "адрес, поэтому 3-of-5 / 2-of-3 / 1+ротация исполняются только кошельком-"
            "мультисигом снаружи контракта. Деплоем это не исправляется."
            if not signer
            else "**F-6.1 (unclassified):** найдены совпадения класса «порог подписантов» "
            "— разметить вручную и обновить классификатор."
        ),
        "",
        "### 2.1 Исполнение мультисига: решение (a) / (b)",
        "",
        "| Поле | Значение |",
        "|---|---|",
        f"| Решение | `{decision}` — {decision_line} |",
        "| Источник | `docs/gate6/signer-enforcement.json` |",
        "| (a) `EXTERNAL_MULTISIG` | адрес роли = мультисиг-кошелёк; проверка требует `address`, `kind != EOA`, `code_hash` и уникальность адресов |",
        "| (b) `NOT_ENFORCED` | `SIGNER_MULTISIG_POLICY.md` помечена как не исполняемая контрактами |",
        (
            "| Проверка адресов | NOT RUN — решение PENDING; при выборе (a) проверка "
            "падает fail-closed без адресов |"
            if pending
            else "| Проверка адресов | RUN — см. §4 |"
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
            "- structural check PASS (слоты и операции присутствуют) — **гейт 6 при этом "
            "остаётся OPEN — HUMAN**; PASS здесь не означает закрытие гейта."
            if not errors
            else "- FAIL:\n" + "\n".join(f"  - {err}" for err in errors)
        ),
        f"- решение F-6.1: `{decision}`",
        "",
        "## 5. Что остаётся человеку (Gate 6)",
        "",
        "- [ ] Принять решение F-6.1: (a) внешний мультисиг или (b) политика не "
        "enforced — записать в `docs/gate6/signer-enforcement.json`.",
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
    enforcement_data = load_enforcement()
    errors = errors + validate_enforcement(enforcement_data)
    if enforcement[0]:
        errors.append(
            "в контрактах найдены совпадения класса «порог подписантов» — "
            f"разметить: {', '.join(enforcement[0][:4])}"
        )
    report = render(hits, errors, enforcement, enforcement_data)

    if args.write:
        OUT.write_text(report, encoding="utf-8")
        print(f"[gate6] отчёт записан: {OUT.relative_to(ROOT)}")

    print(report if not args.write else f"[gate6] строк матрицы: {len(hits)}")
    if errors:
        for err in errors:
            print(f"[gate6] FAIL: {err}", file=sys.stderr)
        return 1
    decision = str(enforcement_data.get("decision") or "MISSING").upper()
    print(
        f"[gate6] structural check PASS — ролей {len(hits)}, "
        f"порогов подписантов в Tolk {len(enforcement[0])}, решение F-6.1 {decision}; "
        "gate 6 остаётся OPEN (human)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
