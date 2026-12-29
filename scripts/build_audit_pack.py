#!/usr/bin/env python3
"""Собрать audit-ready индекс для Gate 16 из фактов репозитория.

Источники: git HEAD, `tolk/Acton.toml`, `docs/build-hashes.json`,
`docs/abi/*.json`, `website/deployment.json`, таблица гейтов и code hashes из
`docs/TESTNET_REHEARSAL_EVIDENCE.md`.

Скрипт ничего не заявляет о безопасности кода. Он фиксирует, что именно
аудитор получает, и сколько пунктов остаётся открытыми.

Использование:
    python3 scripts/build_audit_pack.py
    python3 scripts/build_audit_pack.py --write
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "GATE16_AUDIT_PACK.md"


def head() -> str:
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True, stderr=subprocess.DEVNULL
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def acton_pin() -> str:
    path = ROOT / "tolk" / "Acton.toml"
    if not path.exists():
        return "unknown"
    match = re.search(r'acton\s*=\s*"([^"]+)"', path.read_text(encoding="utf-8"))
    return match.group(1) if match else "unknown"


def build_hashes() -> list[tuple[str, str]]:
    path = ROOT / "docs" / "build-hashes.json"
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    return [(item["file"], item["sha256"]) for item in data.get("artifacts", [])]


def abi_snapshots() -> list[str]:
    return sorted(p.name for p in (ROOT / "docs" / "abi").glob("*.json"))


def open_gates() -> tuple[int, int]:
    path = ROOT / "docs" / "RELEASE_GATES_STATUS.md"
    if not path.exists():
        return (0, 0)
    text = path.read_text(encoding="utf-8")
    rows = [line for line in text.splitlines() if re.match(r"^\|\s*\d+\s*\|", line)]
    opened = [line for line in rows if "OPEN" in line]
    return (len(rows), len(opened))


def code_hashes() -> list[tuple[str, str]]:
    path = ROOT / "docs" / "TESTNET_REHEARSAL_EVIDENCE.md"
    if not path.exists():
        return []
    text = path.read_text(encoding="utf-8")
    pairs: list[tuple[str, str]] = []
    for line in text.splitlines():
        if not line.startswith("| `Quasar"):
            continue
        cells = [cell.strip().strip("`") for cell in line.strip("|").split("|")]
        if len(cells) >= 2 and re.fullmatch(r"[0-9a-f]{64}", cells[1]):
            pairs.append((cells[0], cells[1]))
    return pairs


def deployment() -> dict[str, str]:
    path = ROOT / "website" / "deployment.json"
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))

    def walk(node: object, prefix: str = "") -> dict[str, str]:
        flat: dict[str, str] = {}
        if isinstance(node, dict):
            for key, value in node.items():
                flat.update(walk(value, f"{prefix}.{key}" if prefix else key))
        elif isinstance(node, str) and node.startswith(("kQ", "0Q", "EQ")):
            flat[prefix] = node
        return flat

    return walk(data)


def f61_decision() -> str:
    """Решение по F-6.1 из `docs/gate6/signer-enforcement.json` — без домыслов."""
    path = ROOT / "docs" / "gate6" / "signer-enforcement.json"
    if not path.exists():
        return "MISSING"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return "UNPARSEABLE"
    return str(data.get("decision") or "MISSING").upper()


def render() -> str:
    total, opened = open_gates()
    hashes = build_hashes()
    codes = code_hashes()
    deploy = deployment()
    lines = [
        "# Gate 16 — архивный пакет (внешний аудит снят владельцем)",
        "",
        "> Архивный индекс фактов, не аудит и не активный release gate. Владелец",
        "> permanently waived внешний независимый аудит; Gate 16 не требуется для",
        "> выпуска. Внутреннее security review (Gate 4) остаётся обязательным.",
        "",
        "## 1. Идентификация сборки",
        "",
        "| Поле | Значение |",
        "|---|---|",
        f"| Коммит (на момент генерации) | `{head()}` |",
        f"| Toolchain | Tolk / Acton `{acton_pin()}` |",
        "| Версия проекта | `3.0.0` (см. `package.json`) |",
        "| Сеть | testnet; mainnet-адресов нет |",
        f"| Гейтов в таблице | {total}, из них открыто | {opened} |",
        "",
        "## 2. Артефакты с хэшами",
        "",
        f"Всего файлов в `docs/build-hashes.json`: {len(hashes)}.",
        "",
        "| Артефакт | SHA-256 |",
        "|---|---|",
    ]
    for name, digest in hashes:
        lines.append(f"| `{name}` | `{digest}` |")

    lines += [
        "",
        "## 3. ABI-снимки",
        "",
        f"`docs/abi/`: {len(abi_snapshots())} файлов — "
        + ", ".join(f"`{name}`" for name in abi_snapshots())
        + ". Проверка: `npm run abi:verify`.",
        "",
        "## 4. Code hash: локально и on-chain",
        "",
        "| Контракт | `Cell.hash()` |",
        "|---|---|",
    ]
    for name, digest in codes:
        lines.append(f"| `{name}` | `{digest}` |")
    if not codes:
        lines.append("| — | не найдено |")

    lines += [
        "",
        "Метод: representation hash корневой ячейки, не SHA-256 файла BOC "
        "(`docs/BUILD_HASH_METHOD.md`).",
        "",
        "## 5. Опубликованные testnet-адреса",
        "",
        "| Ключ | Адрес |",
        "|---|---|",
    ]
    for key, value in sorted(deploy.items()):
        lines.append(f"| `{key}` | `{value}` |")
    if not deploy:
        lines.append("| — | `website/deployment.json` не найден |")

    lines += [
        "",
        "## 6. Область аудита (предлагаемая)",
        "",
        "- `tolk/contracts/QuasarMasterCore.tolk`, `QuasarMaster.tolk`, `QuasarCommon.tolk`,",
        "  `QuasarWallet.tolk`, `QuasarDeFi.tolk`, `QuasarAdminTimelock.tolk`,",
        "  `QuasarMasterRecords.tolk`, `QuasarStakingModule.tolk`, `QuasarVestingModule.tolk`,",
        "  `QuasarReferralModule.tolk`.",
        "- Генерация wrapper/ABI: `scripts/acton_abi.py`, `scripts/acton_custom_packunpack.mjs`.",
        "- Off-chain: `scripts/ai_oracle.ts`, `website/tonconnect.js`.",
        "- Модель угроз: админ-путь через timelock, guardian pause, оракул с обратимыми",
        "  действиями, bounce-бухгалтерия, reserve invariant CPMM.",
        "",
        "## 7. Архивные вопросы (не являются планом обязательного аудита)",
        "",
        "1. Пороги мультисига не исполняются в контрактах — роль это один адрес "
        "(`docs/GATE6_ROLE_MATRIX.md`). Решение о способе исполнения "
        "(внешний мультисиг / политика не enforced) на момент генерации: "
        f"`{f61_decision()}` (`docs/gate6/signer-enforcement.json`). Оценить риск и "
        "достаточность внешнего мультисига.",
        "2. Расхождение маркировки `3.0.0` (проект) и Acton `1.2.1` (toolchain) — "
        "требуется письменное уточнение, что именно означает версия.",
        "3. `customPackUnpack`-патч генератора wrapper — проверить fail-closed поведение.",
        "4. B5–B10 не выполнены on-chain: аудит кода не заменяет rehearsal.",
        "5. Независимая проверка `Cell.hash()` против on-chain — воспроизвести, "
        "не доверять записанной таблице.",
        "",
        "## 8. Архивный перечень материалов",
        "",
        "- Этот файл и `docs/build-hashes.json` на одном коммите.",
        "- `docs/SECURITY_TECHNICAL_SPECIFICATION.md`, `WHITEPAPER.md`.",
        "- `docs/SIGNER_MULTISIG_POLICY.md`, `docs/MONITORING_SPEC.md`.",
        "- Список findings: `docs/GATE4_REVIEW_PACK.md` §3 (заполняется reviewer).",
        "",
        "## 9. Границы",
        "",
        "- Отчёта об аудите здесь нет и он не подменяется этим индексом.",
        "- Gate 16 имеет статус `WAIVED — OWNER POLICY`, а не `CLOSED`.",
        "- Отсутствие аудита должно оставаться публично раскрытым; этот индекс не "
        "является аудитом, security sign-off или подтверждением безопасности.",
        "- Сборка индекса остаётся архивной и не закрывает никаких security gates.",
        """
        "готовность пакета, а не пройденный аудит. Gate 16 остаётся `OPEN — HUMAN`.",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="записать docs/GATE16_AUDIT_PACK.md")
    args = parser.parse_args()

    report = render()
    if args.write:
        OUT.write_text(report, encoding="utf-8")
        print(f"[gate16] пакет записан: {OUT.relative_to(ROOT)}")

    total, opened = open_gates()
    print(
        f"[gate16] коммит {head()[:12]}, Acton {acton_pin()}, "
        f"артефактов {len(build_hashes())}, ABI {len(abi_snapshots())}, "
        f"гейтов открыто {opened}/{total}"
    )
    print("[gate16] архивный индекс собран; независимый аудит снят владельцем")
    return 0


if __name__ == "__main__":
    sys.exit(main())
