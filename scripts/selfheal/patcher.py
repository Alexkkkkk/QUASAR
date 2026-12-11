"""Безопасное применение правок и откат.

Здесь живёт вся «физика» изменения дерева:

* снапшот рабочего состояния (git stash-совместимый бэкап в каталог прогона);
* разбор ответа модели в структурированный патч;
* запись файлов с проверкой защищённых путей;
* откат к снапшоту, если проверки не позеленели.

Модель никогда не пишет напрямую: она возвращает блок вида

    <<<FILE path/to/file.py>>>
    ...полное содержимое...
    <<<END>>>

и слой сам решает, применять ли его. Любой путь, который проходит через
`fixers.is_protected`, отклоняется до записи на диск.
"""

from __future__ import annotations

import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from .fixers import TEXT_SUFFIXES, is_protected

FILE_BLOCK_RE = re.compile(
    r"<<<FILE\s+(?P<path>[^\n>]+?)\s*>>>\n(?P<body>.*?)(?:\n)?<<<END>>>",
    re.DOTALL,
)


class PatchRejected(RuntimeError):
    """Патч отклонён политикой (защищённый путь, размер, формат)."""


@dataclass
class Patch:
    path: str
    content: str

    def as_dict(self) -> dict:
        return {"path": self.path, "bytes": len(self.content.encode("utf-8"))}


@dataclass
class ApplyReport:
    applied: list[Patch] = field(default_factory=list)
    rejected: list[tuple[str, str]] = field(default_factory=list)

    @property
    def changed_files(self) -> list[str]:
        return [patch.path for patch in self.applied]

    def as_dict(self) -> dict:
        return {
            "applied": [patch.as_dict() for patch in self.applied],
            "rejected": [{"path": path, "reason": reason} for path, reason in self.rejected],
        }


def parse_patches(answer: str) -> tuple[list[Patch], list[tuple[str, str]]]:
    """Разобрать ответ модели. Возвращает (патчи, отклонённые)."""
    patches: list[Patch] = []
    rejected: list[tuple[str, str]] = []
    for match in FILE_BLOCK_RE.finditer(answer):
        raw_path = match.group("path").strip().strip("`\"'")
        body = match.group("body")
        normalized = raw_path.replace("\\", "/")
        while normalized.startswith("./"):
            normalized = normalized[2:]
        normalized = normalized.lstrip("/")
        if not normalized:
            rejected.append((raw_path, "пустой путь"))
            continue
        if normalized.startswith("/") or ".." in Path(normalized).parts:
            rejected.append((raw_path, "абсолютный путь или выход за пределы репозитория"))
            continue
        if is_protected(normalized):
            rejected.append((raw_path, "защищённый путь (AGENTS.md §3)"))
            continue
        if Path(normalized).suffix not in TEXT_SUFFIXES:
            rejected.append((raw_path, f"расширение {Path(normalized).suffix} не текстовое"))
            continue
        if len(body.encode("utf-8")) > 400_000:
            rejected.append((raw_path, "слишком большой файл (>400 KB)"))
            continue
        if not body.strip():
            rejected.append((raw_path, "пустое содержимое"))
            continue
        patches.append(Patch(normalized, body if body.endswith("\n") else body + "\n"))
    return patches, rejected


def apply_patches(root: Path, patches: list[Patch]) -> ApplyReport:
    report = ApplyReport()
    for patch in patches:
        target = (root / patch.path).resolve()
        try:
            target.relative_to(root.resolve())
        except ValueError:
            report.rejected.append((patch.path, "выход за пределы репозитория"))
            continue
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(patch.content, encoding="utf-8")
        except OSError as exc:
            report.rejected.append((patch.path, f"{type(exc).__name__}: {exc}"))
            continue
        report.applied.append(patch)
    return report


class TreeSnapshot:
    """Резервная копия дерева, к которой можно откатиться.

    Копируются только отслеживаемые и новые текстовые файлы вне `.git` и
    `node_modules` — этого достаточно, чтобы отменить правку модели, и дешевле,
    чем полный `git stash` (который может конфликтовать с чужими изменениями).
    """

    SKIP_DIRS = frozenset(
        {".git", "node_modules", "__pycache__", "build", "dist", ".venv", ".selfheal"}
    )

    def __init__(self, root: Path, backup_dir: Path) -> None:
        self.root = root
        self.backup_dir = backup_dir

    def capture(self) -> int:
        if self.backup_dir.exists():
            shutil.rmtree(self.backup_dir, ignore_errors=True)
        self.backup_dir.mkdir(parents=True, exist_ok=True)
        count = 0
        for path in self.root.rglob("*"):
            if not path.is_file():
                continue
            rel = path.relative_to(self.root)
            if set(rel.parts) & self.SKIP_DIRS:
                continue
            if path.suffix not in TEXT_SUFFIXES:
                continue
            target = self.backup_dir / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                shutil.copy2(path, target)
            except OSError:
                continue
            count += 1
        return count

    def restore(self, only: list[str] | None = None) -> list[str]:
        """Вернуть файлы из снапшота. `only` — ограничить список путей."""
        restored = []
        paths = (
            [self.backup_dir / name for name in only] if only else list(self.backup_dir.rglob("*"))
        )
        for backup in paths:
            if not backup.is_file():
                continue
            rel = backup.relative_to(self.backup_dir)
            target = self.root / rel
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(backup, target)
            except OSError:
                continue
            restored.append(rel.as_posix())
        return sorted(restored)
