"""Цикл самовосстановления: проверить → починить → перепроверить → откат.

Один прогон (`round`) состоит из четырёх шагов:

1. **Наблюдение** — прогоняются гейты профиля, собираются падения.
2. **Детерминированный ремонт** — фиксеры из :mod:`scripts.selfheal.fixers`
   (ruff, форматирование, гигиена текста) для тех категорий, что упали.
3. **LLM-ремонт** — если после шага 2 что-то ещё красное и локальная модель
   доступна, модель получает компактный контекст (гейт, вывод, файлы) и
   возвращает полные файлы; слой применяет только безопасные пути.
4. **Верификация** — гейты перезапускаются. Изменения принимаются, только если
   число красных гейтов уменьшилось; иначе — откат к снапшоту.

Цикл останавливается, когда всё зелёное, когда перестало улучшаться, когда
исчерпан `max_rounds` или когда сработал сторож на количество правок.
Ни одной попытки выйти в сеть, кроме локальной модели на loopback.
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, field
from pathlib import Path

from .fixers import fixers_for, is_protected
from .gates import Gate, GateResult, default_gates, run_gate
from .llm import LLMUnavailable, LocalLLM
from .patcher import TreeSnapshot, apply_patches, parse_patches

CATEGORY_BY_GATE = {
    "python-tests": "test",
    "ts-tests": "test",
    "ruff-check": "lint",
    "ruff-format": "format",
    "ts-typecheck": "types",
    "security-check": "security",
}

SYSTEM_PROMPT = """Ты — инженер по надёжности в репозитории QUASAR (TON jetton на Tolk + TypeScript + Python 3.12).
Твоя задача: довести упавшую проверку до зелёного состояния, изменив минимальный набор файлов.

Жёсткие правила:
1. Не меняй файлы, которые тебе не показаны, и не придумывай новые модули без нужды.
2. Запрещены пути: tolk/contracts/**, .github/**, package.json, package-lock.json,
   scripts/deploy*, scripts/security_check.ts, docs/ai/**, любые .env*.
3. Не удаляй и не ослабляй проверки (assert), не подменяй тесты заглушками.
4. Не добавляй сетевые вызовы, секреты, API-ключи и комментарии-обещания.
5. Меняй только то, что действительно приводит к падению, сохраняя стиль файла.

Формат ответа — только блоки, без пояснений вокруг:

<<<FILE относительный/путь/файла.py>>>
<полное новое содержимое файла>
<<<END>>>
"""


@dataclass
class RoundRecord:
    index: int
    failed_before: list[str]
    failed_after: list[str]
    actions: list[dict] = field(default_factory=list)
    accepted: bool = False
    note: str = ""

    def as_dict(self) -> dict:
        return {
            "round": self.index,
            "failed_before": self.failed_before,
            "failed_after": self.failed_after,
            "accepted": self.accepted,
            "note": self.note,
            "actions": self.actions,
        }


@dataclass
class SelfHealReport:
    profile: str
    rounds: list[RoundRecord] = field(default_factory=list)
    initial: list[dict] = field(default_factory=list)
    final: list[dict] = field(default_factory=list)
    model: dict = field(default_factory=dict)
    green: bool = False
    duration_s: float = 0.0

    def as_dict(self) -> dict:
        return {
            "profile": self.profile,
            "green": self.green,
            "duration_s": round(self.duration_s, 2),
            "model": self.model,
            "initial": self.initial,
            "final": self.final,
            "rounds": [record.as_dict() for record in self.rounds],
        }

    def to_markdown(self) -> str:
        lines = [
            "# QUASAR self-heal отчёт",
            "",
            f"- профиль: `{self.profile}`",
            f"- модель: `{self.model.get('backend', 'none')}` / `{self.model.get('model', '—')}`",
            f"- итог: {'зелёный' if self.green else 'остались падения'}",
            f"- время: {round(self.duration_s, 1)} c",
            "",
            "| раунд | падало до | падало после | принят | действие |",
            "| --- | --- | --- | --- | --- |",
        ]
        for record in self.rounds:
            action = "; ".join(item.get("fixer") or item.get("step", "") for item in record.actions)
            lines.append(
                f"| {record.index} | {', '.join(record.failed_before) or '—'} | "
                f"{', '.join(record.failed_after) or '—'} | "
                f"{'да' if record.accepted else 'нет'} | {action or '—'} |"
            )
        return "\n".join(lines) + "\n"


class SelfHealLoop:
    def __init__(
        self,
        root: Path,
        profile: str = "quick",
        max_rounds: int = 5,
        llm: LocalLLM | None = None,
        gates: list[Gate] | None = None,
        workdir: Path | None = None,
        max_context_files: int = 4,
    ) -> None:
        self.root = root.resolve()
        self.profile = profile
        self.max_rounds = max_rounds
        self.llm = llm if llm is not None else LocalLLM()
        self.gates = gates if gates is not None else default_gates(self.root, profile)
        self.workdir = workdir or (self.root / ".selfheal")
        self.max_context_files = max_context_files
        self.snapshot = TreeSnapshot(self.root, self.workdir / "backup")
        self.last_results: list[GateResult] = []

    # ------------------------------------------------------------------ gates

    def run_all(self) -> list[GateResult]:
        self.last_results = [run_gate(gate, self.root) for gate in self.gates]
        return self.last_results

    def failed_names(self) -> list[str]:
        return [result.gate.name for result in self.last_results if not result.ok]

    # ------------------------------------------------------------------- loop

    def run(self) -> SelfHealReport:
        started = time.monotonic()
        report = SelfHealReport(profile=self.profile)
        model = self.llm.probe()
        report.model = (
            model.as_dict()
            if model is not None
            else {
                "backend": "none",
                "model": "",
                "status": "unavailable",
                "detail": self.llm.last_error,
            }
        )
        self.workdir.mkdir(parents=True, exist_ok=True)
        self.snapshot.capture()

        self.run_all()
        report.initial = [result.as_dict() for result in self.last_results]
        baseline = len(self.failed_names())

        for index in range(1, self.max_rounds + 1):
            failed = [result for result in self.last_results if not result.ok]
            if not failed:
                break
            record = RoundRecord(index, [result.gate.name for result in failed], [])

            before_files = self._dirty_files()
            self._deterministic_pass(failed, record)
            self._llm_pass(failed, record)

            self.run_all()
            after = self.failed_names()
            record.failed_after = after
            if len(after) < baseline:
                record.accepted = True
                record.note = "число красных гейтов уменьшилось"
                baseline = len(after)
            else:
                restored = self.snapshot.restore(sorted(self._dirty_files() - before_files) or None)
                record.note = f"откат: {', '.join(restored[:5]) or 'файлы не менялись'}"
                self.last_results = self.run_all()
                record.failed_after = self.failed_names()
            report.rounds.append(record)
            if record.accepted and not record.failed_after:
                break

        # Финальный откат неисправленных правок, чтобы дерево осталось рабочим.
        if self.failed_names():
            changed = self._dirty_files()
            if changed:
                self.snapshot.restore(changed)
                self.run_all()

        report.final = [result.as_dict() for result in self.last_results]
        report.green = not self.failed_names()
        report.duration_s = time.monotonic() - started
        return report

    # ------------------------------------------------------------ strategies

    def _deterministic_pass(self, failed: list[GateResult], record: RoundRecord) -> None:
        categories = {
            CATEGORY_BY_GATE.get(result.gate.name, result.gate.category) for result in failed
        }
        for fixer in fixers_for(categories):
            outcome = fixer.run(self.root)
            record.actions.append(
                {
                    "step": "deterministic",
                    "fixer": fixer.name,
                    "changed": outcome.changed,
                    "notes": outcome.notes,
                }
            )

    def _llm_pass(self, failed: list[GateResult], record: RoundRecord) -> None:
        if self.llm.info is None:
            record.actions.append({"step": "llm", "skipped": "локальная модель недоступна"})
            return
        prompt = self._build_prompt(failed)
        try:
            answer = self.llm.complete(SYSTEM_PROMPT, prompt)
        except LLMUnavailable as exc:
            record.actions.append({"step": "llm", "skipped": str(exc)})
            return
        patches, rejected = parse_patches(answer)
        report = apply_patches(self.root, patches)
        record.actions.append(
            {
                "step": "llm",
                "model": self.llm.info.model,
                "applied": report.changed_files,
                "rejected": [
                    {"path": path, "reason": reason} for path, reason in report.rejected + rejected
                ],
                "raw_bytes": len(answer.encode("utf-8")),
            }
        )

    def _build_prompt(self, failed: list[GateResult]) -> str:
        parts = ["Падают следующие проверки. Почини их.\n"]
        for result in failed[:3]:
            output = (result.stdout + "\n" + result.stderr).strip()
            parts.append(
                f"## Гейт `{result.gate.name}` (exit {result.exit_code})\n"
                f"```\n{output[-4000:]}\n```\n"
            )
        for rel_path in self._context_files(failed):
            try:
                text = (self.root / rel_path).read_text(encoding="utf-8")
            except (UnicodeDecodeError, OSError):
                continue
            parts.append(f"## Файл `{rel_path}`\n```\n{text[:6000]}\n```\n")
        parts.append(
            "Верни полные файлы в формате <<<FILE path>>> ... <<<END>>>. "
            "Меняй только то, что нужно для прохождения проверки."
        )
        return "\n".join(parts)

    def _context_files(self, failed: list[GateResult]) -> list[str]:
        """Файлы, упомянутые в выводе упавших гейтов (без защищённых путей)."""
        found: list[str] = []
        pattern = re.compile(
            r"((?:scripts|tests|integrations|website|tolk/tests)/[\w./-]+\.(?:py|ts|mjs|js|tolk))"
        )
        for result in failed:
            for match in pattern.finditer(result.stdout + "\n" + result.stderr):
                rel = match.group(1)
                if rel in found or is_protected(rel) or not (self.root / rel).is_file():
                    continue
                found.append(rel)
                if len(found) >= self.max_context_files:
                    return found
        return found

    # ---------------------------------------------------------------- helpers

    def _dirty_files(self) -> set[str]:
        from .fixers import _git_changed  # локальный импорт: избегаем цикла

        return _git_changed(self.root)

    def save_report(self, report: SelfHealReport) -> Path:
        self.workdir.mkdir(parents=True, exist_ok=True)
        payload = self.workdir / "report.json"
        payload.write_text(
            json.dumps(report.as_dict(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        (self.workdir / "report.md").write_text(report.to_markdown(), encoding="utf-8")
        return payload
