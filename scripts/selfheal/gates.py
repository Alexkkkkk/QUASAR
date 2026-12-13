"""Проверки (gates), которые self-heal слой прогоняет и чинит.

Гейт — это обычная команда репозитория. Слой не придумывает свои проверки: он
берёт те, что уже объявлены в `package.json` / `pyproject.toml`, поэтому «зелёный»
результат означает именно то, что требует CI.

Профили:

* ``quick`` — Python-тесты, ruff check, ruff format --check (секунды, работает без
  сети и без `npm ci`);
* ``full`` — quick + prettier/tsc/ts-тесты, только если `node_modules` установлен.
"""

from __future__ import annotations

import shutil
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path

PROFILES = ("quick", "full")


@dataclass(frozen=True)
class Gate:
    name: str
    argv: tuple[str, ...]
    category: str
    timeout: int = 300
    requires: tuple[str, ...] = ()


@dataclass
class GateResult:
    gate: Gate
    exit_code: int
    stdout: str
    stderr: str
    duration: float = 0.0
    signal: str = ""
    details: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return self.exit_code == 0

    def as_dict(self) -> dict:
        return {
            "gate": self.gate.name,
            "category": self.gate.category,
            "exit_code": self.exit_code,
            "duration_s": round(self.duration, 2),
            "signal": self.signal,
            "details": self.details,
        }


def _python(root: Path) -> str:
    for candidate in (root / ".venv" / "bin" / "python", None):
        if candidate is None:
            return "python3"
        if candidate.exists():
            return str(candidate)
    return "python3"


def default_gates(root: Path, profile: str = "quick") -> list[Gate]:
    """Собрать список гейтов для профиля."""
    if profile not in PROFILES:
        raise ValueError(f"unknown profile {profile!r}; expected one of {PROFILES}")
    py = _python(root)
    gates = [
        Gate(
            "python-tests",
            (py, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"),
            "test",
        ),
        Gate("ruff-check", (py, "-m", "ruff", "check", "scripts", "tests"), "lint"),
        Gate("ruff-format", (py, "-m", "ruff", "format", "--check", "scripts", "tests"), "format"),
    ]
    if profile == "full":
        gates.extend(
            [
                Gate("ts-typecheck", ("npx", "tsc", "--noEmit"), "types", 600, ("node_modules",)),
                Gate(
                    "ts-tests",
                    ("node", "--import", "tsx", "--test", "tests/ai_oracle.test.ts"),
                    "test",
                    600,
                    ("node_modules",),
                ),
                Gate(
                    "security-check",
                    ("npx", "tsx", "scripts/security_check.ts"),
                    "security",
                    300,
                    ("node_modules",),
                ),
            ]
        )
    return gates


def gate_available(gate: Gate, root: Path) -> tuple[bool, str]:
    """Проверить, можно ли запускать гейт в этом окружении."""
    for requirement in gate.requires:
        if not (root / requirement).exists():
            return False, f"нет {requirement} (нужен npm ci)"
    binary = gate.argv[0]
    if binary in {"python3", "node", "npx"}:
        if shutil.which(binary) is None:
            return False, f"{binary} не найден в PATH"
        return True, ""
    if Path(binary).exists() or shutil.which(binary):
        return True, ""
    return False, f"{binary} не найден"


def run_gate(gate: Gate, root: Path) -> GateResult:
    """Запустить гейт и вернуть результат с разобранным сигналом."""
    available, reason = gate_available(gate, root)
    if not available:
        return GateResult(gate, 0, "", "", 0.0, "skipped", [reason])
    started = time.monotonic()
    try:
        completed = subprocess.run(
            list(gate.argv),
            cwd=root,
            capture_output=True,
            text=True,
            timeout=gate.timeout,
            check=False,
        )
        result = GateResult(
            gate,
            completed.returncode,
            completed.stdout,
            completed.stderr,
            time.monotonic() - started,
        )
    except subprocess.TimeoutExpired:
        result = GateResult(gate, 124, "", f"timeout {gate.timeout}s", time.monotonic() - started)
    except OSError as exc:
        result = GateResult(
            gate, 127, "", f"{type(exc).__name__}: {exc}", time.monotonic() - started
        )
    result.details = extract_details(result)
    result.signal = classify(result)
    return result


SIGNATURES = (
    ("test", ("FAIL:", "ERROR:", "Ran ", "FAILED (", "AssertionError", "not ok")),
    ("format", ("would be reformatted", "would reformat", "Formatted", "needs formatting")),
    ("lint", ("ruff", "F401", "E7", "unused import", "isort")),
    ("types", ("error TS", "TS2", "TS7")),
    ("timeout", ("timeout",)),
    ("environment", ("command not found", "No module named", "ENOENT", "Permission denied")),
)


def classify(result: GateResult) -> str:
    """Грубая категория отказа — по ней выбираются фиксеры."""
    if result.signal == "skipped":
        return "skipped"
    if result.ok:
        return "ok"
    text = f"{result.stdout}\n{result.stderr}".lower()
    for name, needles in SIGNATURES:
        if any(needle.lower() in text for needle in needles):
            return name
    if result.exit_code == 124:
        return "timeout"
    return "unknown"


def extract_details(result: GateResult) -> list[str]:
    """Вытащить значимые строки из вывода гейта (без шума)."""
    text = f"{result.stdout}\n{result.stderr}"
    interesting = []
    for raw in text.splitlines():
        line = raw.rstrip()
        if not line.strip():
            continue
        stripped = line.strip()
        if (
            stripped.startswith(
                ("FAIL:", "ERROR:", "FAILED ", "::error", "error TS", "SyntaxError", "Traceback")
            )
            or stripped.startswith(("E   ", "E  "))
            or stripped.startswith("E ")
            or (".py:" in stripped and (":" in stripped.split(".py:")[1][:6]))
            or stripped.startswith(("would be reformatted", "would reformat"))
        ):
            interesting.append(stripped[:400])
        if len(interesting) >= 40:
            break
    return interesting
