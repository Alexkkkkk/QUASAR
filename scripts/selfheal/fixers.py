"""Детерминированные фиксеры — работают без модели и без ключей.

Каждый фиксер объявляет, к каким категориям отказа он применим, и возвращает
`FixOutcome` со списком изменённых файлов. Фиксер идемпотентен: повторный запуск
на уже исправленном дереве не даёт изменений.

Границы (совпадают с `AGENTS.md` раздела 3): контракты `tolk/contracts/**`,
`.github/**`, корневые `package.json` / `package-lock.json`, деплой-скрипты,
`security_check.ts`, `hub_audit.ts`, `sync_action_pins.ts`, любые `.env*`
(кроме `.env.example`), `*.lock.json`, `deployment.json` и `docs/ai/**`
не переписываются ни одним фиксером.
"""

from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

TEXT_SUFFIXES = frozenset(
    {
        ".py",
        ".ts",
        ".mjs",
        ".js",
        ".json",
        ".md",
        ".tolk",
        ".yml",
        ".yaml",
        ".sh",
        ".toml",
        ".css",
        ".html",
    }
)

DENY_PATTERNS = (
    "tolk/contracts/",
    ".github/",
    "scripts/deploy",
    "scripts/security_check.ts",
    "scripts/check_deployment.ts",
    "scripts/hub_audit.ts",
    "scripts/sync_action_pins.ts",
    "docs/ai/",
    "AGENTS.md",
    "GEMINI.md",
    ".github/copilot-instructions.md",
    "action_pins.lock.json",
    "build-hashes.json",
    "deployment.json",
)

DENY_EXACT = ("package.json", "package-lock.json")


def is_protected(rel_path: str) -> bool:
    """True, если путь запрещён к автоматической правке."""
    normalized = rel_path.replace("\\", "/")
    while normalized.startswith("./"):
        normalized = normalized[2:]
    normalized = normalized.lstrip("/")
    if normalized in DENY_EXACT:
        return True
    if normalized.startswith(".env") and normalized != ".env.example":
        return True
    return any(pattern in normalized for pattern in DENY_PATTERNS)


@dataclass
class FixOutcome:
    fixer: str
    applied: bool
    changed: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "fixer": self.fixer,
            "applied": self.applied,
            "changed": self.changed,
            "notes": self.notes,
        }


def _git_changed(root: Path) -> set[str]:
    """Файлы, изменённые относительно HEAD (включая неотслеживаемые)."""
    try:
        completed = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=root,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return set()
    changed = set()
    for line in completed.stdout.splitlines():
        if len(line) < 4:
            continue
        path = line[3:].strip()
        if " -> " in path:
            path = path.split(" -> ", 1)[1]
        changed.add(path.strip().strip('"'))
    return changed


def changed_since(root: Path, before: set[str]) -> list[str]:
    return sorted(_git_changed(root) - before)


class Fixer:
    """Базовый фиксер."""

    name = "fixer"
    categories: tuple[str, ...] = ()

    def applies(self, categories: set[str]) -> bool:
        return bool(categories.intersection(self.categories))

    def run(self, root: Path) -> FixOutcome:  # pragma: no cover - abstract
        raise NotImplementedError


class RuffFixer(Fixer):
    """`ruff check --fix` + `ruff format` для scripts/ и tests/."""

    name = "ruff-autofix"
    categories = ("lint", "format")

    def __init__(self, python: str | None = None) -> None:
        self.python = python or sys.executable or "python3"

    def run(self, root: Path) -> FixOutcome:
        before = _git_changed(root)
        commands = (
            [self.python, "-m", "ruff", "check", "--fix", "scripts", "tests"],
            [self.python, "-m", "ruff", "format", "scripts", "tests"],
        )
        notes = []
        for argv in commands:
            completed = subprocess.run(
                argv, cwd=root, capture_output=True, text=True, timeout=300, check=False
            )
            tail = (completed.stdout + completed.stderr).strip().splitlines()[-3:]
            notes.extend(line for line in tail if line)
        changed = [path for path in changed_since(root, before) if not is_protected(path)]
        return FixOutcome(self.name, bool(changed), changed, notes)


class WhitespaceFixer(Fixer):
    """Убирает хвостовые пробелы, CRLF и отсутствие финального перевода строки."""

    name = "whitespace-hygiene"
    categories = ("format", "lint")

    SCAN_DIRS = ("scripts", "tests", "docs", "tolk/tests", "tolk/scripts")

    def run(self, root: Path) -> FixOutcome:
        changed: list[str] = []
        for directory in self.SCAN_DIRS:
            base = root / directory
            if not base.is_dir():
                continue
            for path in sorted(base.rglob("*")):
                if not path.is_file() or path.suffix not in TEXT_SUFFIXES:
                    continue
                rel = path.relative_to(root).as_posix()
                if is_protected(rel) or "__pycache__" in rel:
                    continue
                if self._fix_file(path):
                    changed.append(rel)
        return FixOutcome(self.name, bool(changed), changed)

    @staticmethod
    def _fix_file(path: Path) -> bool:
        try:
            original = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            return False
        text = original.replace("\r\n", "\n").replace("\r", "\n")
        lines = [line.rstrip() for line in text.split("\n")]
        cleaned = "\n".join(lines).rstrip("\n") + "\n"
        if cleaned == original:
            return False
        path.write_text(cleaned, encoding="utf-8")
        return True


class JsonFixer(Fixer):
    """Исправляет только форматирование JSON-снапшотов внутри scripts/."""

    name = "json-normalize"
    categories = ("format", "lint")

    def run(self, root: Path) -> FixOutcome:
        changed: list[str] = []
        notes: list[str] = []
        for path in sorted((root / "scripts").rglob("*.json")):
            rel = path.relative_to(root).as_posix()
            if is_protected(rel):
                continue
            try:
                raw = path.read_text(encoding="utf-8")
                data = json.loads(raw)
            except (UnicodeDecodeError, OSError, json.JSONDecodeError) as exc:
                notes.append(f"{rel}: {type(exc).__name__} — нужен разбор моделью")
                continue
            normalized = json.dumps(data, indent=2, ensure_ascii=False, sort_keys=False) + "\n"
            if normalized != raw:
                path.write_text(normalized, encoding="utf-8")
                changed.append(rel)
        return FixOutcome(self.name, bool(changed), changed, notes)


DEFAULT_FIXERS: tuple[Fixer, ...] = (RuffFixer(), WhitespaceFixer(), JsonFixer())


def fixers_for(categories: set[str]) -> list[Fixer]:
    return [fixer for fixer in DEFAULT_FIXERS if fixer.applies(categories)]
