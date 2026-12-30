#!/usr/bin/env python3
"""Единый реестр статуса компонентов QUASAR (issue #598).

Проверка read-only: не обращается к сети, не требует ключей, не отправляет
транзакций. Она сверяет `docs/component-status.json` с тем, что реально лежит
в репозитории, и падает fail-closed на любом пробеле.

Что проверяется:
  * схема записи и допустимые значения статусов (только CONFIRMED / UNKNOWN);
  * статус CONFIRMED подкреплён файлом: исходник, ABI-снимок, BOC-артефакт,
    Acton-сьюит;
  * `testnet-active` CONFIRMED невозможен без сети, адреса, code hash,
    времени наблюдения и ссылки на evidence;
  * mainnet-записей быть не может: mainnet остаётся NO-GO;
  * каждый ABI-снимок из `docs/abi/` имеет явную запись в реестре;
  * `verified` не может быть CONFIRMED: независимой проверки не было;
  * срок актуальности (`reviewBy`) не истёк;
  * в записи нет секретов и полей вида mnemonic/seed/private key.

Использование:
    python3 scripts/check_component_status.py
    python3 scripts/check_component_status.py --write   # перерендерить doc
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = ROOT / "docs" / "component-status.json"
ABI_DIR = ROOT / "docs" / "abi"
HASHES = ROOT / "docs" / "build-hashes.json"
DOC = ROOT / "docs" / "COMPONENT_STATUS.md"

STATUS_ORDER = ("source", "built", "tested", "testnet-active", "verified")
ALLOWED_VALUES = {"CONFIRMED", "UNKNOWN"}
REQUIRED_FIELDS = ("id", "source", "abi", "boc", "test", "statuses", "owner", "reviewBy")
FORBIDDEN_KEY_PARTS = ("mnemonic", "seed", "private", "secret", "apikey", "api_key")
HASH_RE = re.compile(r"^[0-9a-f]{64}$")
ADDRESS_RE = re.compile(r"^[A-Za-z0-9_-]{48}$")


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def parse_day(value: str) -> date:
    return date.fromisoformat(value[:10])


def check(
    registry_path: Path = REGISTRY,
    abi_dir: Path = ABI_DIR,
    hashes_path: Path = HASHES,
    today: date | None = None,
) -> list[str]:
    """Вернуть список проблем. Пустой список — реестр согласован."""
    problems: list[str] = []
    today = today or date.today()

    if not registry_path.exists():
        return [f"нет файла реестра: {registry_path}"]
    try:
        registry = load_json(registry_path)
    except json.JSONDecodeError as exc:
        return [f"реестр не парсится как JSON: {exc}"]

    if registry.get("schemaVersion") != 1:
        problems.append("schemaVersion должен быть равен 1")

    components = registry.get("components")
    if not isinstance(components, list) or not components:
        problems.append("components должен быть непустым списком")
        return problems

    hashes: set[str] = set()
    if not hashes_path.exists():
        problems.append(f"нет файла хэшей: {hashes_path}")
    else:
        payload = load_json(hashes_path)
        hashes = {entry["file"] for entry in payload.get("artifacts", []) if "file" in entry}

    seen_ids: set[str] = set()
    seen_abi: set[str] = set()

    for entry in components:
        cid = entry.get("id", "<без id>")
        for field in REQUIRED_FIELDS:
            if field not in entry or entry[field] in (None, "", {}, []):
                problems.append(f"{cid}: отсутствует обязательное поле {field}")

        if cid in seen_ids:
            problems.append(f"{cid}: дублирующийся id")
        seen_ids.add(cid)

        statuses = entry.get("statuses") or {}
        for key in STATUS_ORDER:
            if key not in statuses:
                problems.append(f"{cid}: нет статуса {key}")
                continue
            value = statuses[key]
            if value not in ALLOWED_VALUES:
                problems.append(
                    f"{cid}: статус {key} = {value!r}, допустимо только {ALLOWED_VALUES}"
                )
            if value == "CONFIRMED":
                problems.extend(_confirm_evidence(cid, key, entry, hashes))

        if statuses.get("verified") == "CONFIRMED":
            problems.append(
                f"{cid}: verified не может быть CONFIRMED — независимой проверки не было"
            )

        abi_rel = entry.get("abi")
        if abi_rel:
            seen_abi.add(abi_rel)
            if not (ROOT / abi_rel).exists():
                problems.append(f"{cid}: нет ABI-снимка {abi_rel}")
        for rel in (entry.get("source"), entry.get("test")):
            if rel and not (ROOT / rel).exists():
                problems.append(f"{cid}: нет файла {rel}")

        if cid and entry.get("reviewBy"):
            try:
                if parse_day(entry["reviewBy"]) < today:
                    problems.append(
                        f"{cid}: срок актуальности evidence истёк ({entry['reviewBy']})"
                    )
            except ValueError:
                problems.append(f"{cid}: reviewBy не дата ISO: {entry['reviewBy']!r}")

        for key in _all_keys(entry):
            lowered = key.lower()
            if any(part in lowered for part in FORBIDDEN_KEY_PARTS):
                problems.append(f"{cid}: подозрительное поле {key} — секреты в реестре запрещены")

        deployment = entry.get("deployment")
        if deployment:
            problems.extend(_check_deployment(cid, deployment, entry))

    if abi_dir.exists():
        for snapshot in sorted(abi_dir.glob("*.json")):
            rel = snapshot.relative_to(ROOT).as_posix()
            if rel not in seen_abi:
                problems.append(f"ABI-снимок {rel} не имеет записи в реестре")

    return problems


def _all_keys(node: object) -> list[str]:
    keys: list[str] = []
    if isinstance(node, dict):
        for key, value in node.items():
            keys.append(str(key))
            keys.extend(_all_keys(value))
    elif isinstance(node, list):
        for item in node:
            keys.extend(_all_keys(item))
    return keys


def _confirm_evidence(cid: str, key: str, entry: dict, hashes: set[str]) -> list[str]:
    problems: list[str] = []
    if key == "source" and not (ROOT / str(entry.get("source"))).exists():
        problems.append(f"{cid}: source CONFIRMED без файла {entry.get('source')}")
    if key == "built" and entry.get("boc") not in hashes:
        problems.append(
            f"{cid}: built CONFIRMED, но {entry.get('boc')} нет в docs/build-hashes.json"
        )
    if key == "tested" and not (ROOT / str(entry.get("test"))).exists():
        problems.append(f"{cid}: tested CONFIRMED без Acton-сьюита {entry.get('test')}")
    if key == "testnet-active" and not entry.get("deployment"):
        problems.append(f"{cid}: testnet-active CONFIRMED без deployment-записи")
    return problems


def _check_deployment(cid: str, deployment: dict, entry: dict) -> list[str]:
    problems: list[str] = []
    network = deployment.get("network")
    if network == "mainnet":
        problems.append(f"{cid}: mainnet-запись запрещена — mainnet остаётся NO-GO")
    if network not in ("testnet", "mainnet"):
        problems.append(f"{cid}: network должен быть testnet или mainnet, получено {network!r}")

    address = deployment.get("address") or ""
    if not ADDRESS_RE.match(address):
        problems.append(f"{cid}: адрес отсутствует или некорректен")

    code_hash = deployment.get("codeHash") or ""
    if not HASH_RE.match(code_hash):
        problems.append(f"{cid}: codeHash должен быть 64 hex-символами")

    if not deployment.get("observedAt"):
        problems.append(f"{cid}: нет observedAt — время наблюдения обязательно")
    else:
        try:
            parse_day(str(deployment["observedAt"]))
        except ValueError:
            problems.append(f"{cid}: observedAt не дата ISO: {deployment['observedAt']!r}")

    evidence = deployment.get("evidence")
    if not evidence or not (ROOT / str(evidence)).exists():
        problems.append(f"{cid}: deployment не ссылается на существующий evidence-файл")
    if entry.get("statuses", {}).get("testnet-active") != "CONFIRMED":
        problems.append(f"{cid}: deployment заполнен, но статус testnet-active не CONFIRMED")
    return problems


def render(registry: dict) -> str:
    lines = [
        "# Статус компонентов QUASAR",
        "",
        "> Сгенерировано `scripts/check_component_status.py --write` из",
        "> `docs/component-status.json`. Это не аудит и не security sign-off.",
        "> Всё, что не подтверждено файлом или on-chain evidence, помечено `UNKNOWN`.",
        "",
        "Статусы: " + ", ".join(f"`{name}`" for name in STATUS_ORDER) + ".",
        "",
        "| Компонент | source | built | tested | testnet-active | verified | Адрес (testnet) |",
        "|---|---|---|---|---|---|---|",
    ]
    for entry in registry["components"]:
        statuses = entry["statuses"]
        address = (entry.get("deployment") or {}).get("address") or "—"
        if address != "—":
            address = f"`{address}`"
        lines.append(
            "| `{}` | {} | {} | {} | {} | {} | {} |".format(
                entry["id"],
                statuses["source"],
                statuses["built"],
                statuses["tested"],
                statuses["testnet-active"],
                statuses["verified"],
                address,
            )
        )

    lines += [
        "",
        "## Подтверждённые testnet-записи",
        "",
        "| Компонент | Сеть | Адрес | `Cell.hash()` | Транзакция | Наблюдение | Срок |",
        "|---|---|---|---|---|---|---|",
    ]
    for entry in registry["components"]:
        deployment = entry.get("deployment")
        if not deployment:
            continue
        lines.append(
            "| `{}` | {} | `{}` | `{}` | {} | {} | {} |".format(
                entry["id"],
                deployment["network"],
                deployment["address"],
                deployment["codeHash"],
                f"`{deployment['txHash']}`" if deployment.get("txHash") else "не записана",
                deployment["observedAt"],
                entry.get("reviewBy", "—"),
            )
        )

    lines += ["", "## Компоненты без on-chain подтверждения", ""]
    for entry in registry["components"]:
        if entry.get("deployment"):
            continue
        lines.append(
            f"- `{entry['id']}` — testnet-active `{entry['statuses']['testnet-active']}`: "
            f"{entry.get('role', '')}".rstrip()
        )

    limits = [
        (entry["id"], limit)
        for entry in registry["components"]
        for limit in entry.get("limits", [])
    ]
    if limits:
        lines += ["", "## Ограничения evidence", ""]
        lines += [f"- `{cid}`: {limit}" for cid, limit in limits]

    lines += [
        "",
        "## Как обновлять",
        "",
        "1. Изменить `docs/component-status.json` (статус, адрес, code hash, `observedAt`).",
        "2. Запустить `python3 scripts/check_component_status.py --write`.",
        "3. Закоммитить оба файла вместе: реестр и сгенерированный документ.",
        "",
        "Проверка запускается без сети и без ключей; mainnet-записи запрещены,",
        "пока mainnet остаётся NO-GO.",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--write", action="store_true", help="перерендерить docs/COMPONENT_STATUS.md"
    )
    parser.add_argument("--registry", default=str(REGISTRY), help="путь к реестру")
    args = parser.parse_args()

    registry_path = Path(args.registry)
    problems = check(registry_path)
    for problem in problems:
        print(f"[component-status] {problem}", file=sys.stderr)

    if args.write and not problems:
        registry = load_json(registry_path)
        DOC.write_text(render(registry), encoding="utf-8")
        print(f"[component-status] документ записан: {DOC.relative_to(ROOT)}")

    if problems:
        print(f"[component-status] FAIL: проблем — {len(problems)}", file=sys.stderr)
        return 1
    total = len(load_json(registry_path)["components"])
    print(f"[component-status] OK: компонентов {total}, пробелов нет")
    return 0


if __name__ == "__main__":
    sys.exit(main())
