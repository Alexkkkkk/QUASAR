"""Тесты self-heal слоя: патчи, защищённые пути, фиксеры, откат и цикл.

Все тесты работают офлайн и без модели: сетевые площадки не опрашиваются,
`LocalLLM(backend="none")` гарантирует детерминированный режим.
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.selfheal.fixers import WhitespaceFixer, is_protected
from scripts.selfheal.gates import Gate, extract_details, run_gate
from scripts.selfheal.llm import LocalLLM, is_loopback
from scripts.selfheal.loop import SelfHealLoop
from scripts.selfheal.patcher import TreeSnapshot, apply_patches, parse_patches

CHECK_TRAILING = (
    "import pathlib,sys\n"
    "text = pathlib.Path('scripts/sample.py').read_text(encoding='utf-8')\n"
    "bad = [line for line in text.splitlines() if line != line.rstrip()]\n"
    "sys.exit(1 if bad or not text.endswith('\\n') else 0)\n"
)


class ProtectedPathTests(unittest.TestCase):
    def test_contracts_and_workflows_are_protected(self) -> None:
        for path in (
            "tolk/contracts/QuasarMaster.tolk",
            ".github/workflows/ci.yml",
            "scripts/deploy_testnet.ts",
            "scripts/security_check.ts",
            "package.json",
            "package-lock.json",
            ".env",
            "docs/ai/failure_patterns.md",
        ):
            with self.subTest(path=path):
                self.assertTrue(is_protected(path))

    def test_regular_sources_are_editable(self) -> None:
        for path in ("scripts/selfheal/loop.py", "tests/test_selfheal.py", ".env.example"):
            with self.subTest(path=path):
                self.assertFalse(is_protected(path))


class PatchParsingTests(unittest.TestCase):
    def test_parses_multiple_blocks(self) -> None:
        answer = (
            "вот правка\n"
            "<<<FILE scripts/a.py>>>\nprint('a')\n<<<END>>>\n"
            "<<<FILE tests/test_b.py>>>\ndef test_b():\n    assert True\n<<<END>>>\n"
        )
        patches, rejected = parse_patches(answer)
        self.assertEqual([patch.path for patch in patches], ["scripts/a.py", "tests/test_b.py"])
        self.assertTrue(patches[0].content.endswith("\n"))
        self.assertEqual(rejected, [])

    def test_rejects_protected_and_escaping_paths(self) -> None:
        answer = (
            "<<<FILE .github/workflows/ci.yml>>>\non: push\n<<<END>>>\n"
            "<<<FILE ../../etc/passwd>>>\nroot\n<<<END>>>\n"
            "<<<FILE /etc/hosts>>>\n127.0.0.1\n<<<END>>>\n"
            "<<<FILE assets/logo.png>>>\nbinary\n<<<END>>>\n"
        )
        patches, rejected = parse_patches(answer)
        self.assertEqual(patches, [])
        self.assertEqual(len(rejected), 4)
        reasons = " ".join(reason for _, reason in rejected)
        self.assertIn("защищённый путь", reasons)

    def test_apply_writes_only_inside_root(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            patches, _ = parse_patches("<<<FILE scripts/ok.py>>>\nX = 1\n<<<END>>>\n")
            report = apply_patches(root, patches)
            self.assertEqual(report.changed_files, ["scripts/ok.py"])
            self.assertEqual((root / "scripts" / "ok.py").read_text(encoding="utf-8"), "X = 1\n")


class WhitespaceFixerTests(unittest.TestCase):
    def test_strips_trailing_spaces_and_crlf(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "scripts" / "sample.py"
            target.parent.mkdir(parents=True)
            target.write_bytes(b"A = 1  \r\nB = 2\r\n")
            outcome = WhitespaceFixer().run(root)
            self.assertTrue(outcome.applied)
            self.assertEqual(outcome.changed, ["scripts/sample.py"])
            self.assertEqual(target.read_bytes(), b"A = 1\nB = 2\n")

    def test_idempotent_on_clean_tree(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "tests" / "clean.py"
            target.parent.mkdir(parents=True)
            target.write_text("A = 1\n", encoding="utf-8")
            self.assertFalse(WhitespaceFixer().run(root).applied)


class SnapshotTests(unittest.TestCase):
    def test_restores_previous_content(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            workdir = root / ".selfheal"
            target = root / "scripts" / "sample.py"
            target.parent.mkdir(parents=True)
            target.write_text("ORIGINAL = True\n", encoding="utf-8")
            snapshot = TreeSnapshot(root, workdir / "backup")
            self.assertEqual(snapshot.capture(), 1)
            target.write_text("BROKEN = \n", encoding="utf-8")
            restored = snapshot.restore(["scripts/sample.py"])
            self.assertEqual(restored, ["scripts/sample.py"])
            self.assertEqual(target.read_text(encoding="utf-8"), "ORIGINAL = True\n")


class LocalModelTests(unittest.TestCase):
    def test_loopback_policy(self) -> None:
        self.assertTrue(is_loopback("http://127.0.0.1:11434"))
        self.assertTrue(is_loopback("http://localhost:8080/v1"))
        self.assertFalse(is_loopback("https://api.openai.com"))
        self.assertFalse(is_loopback("http://10.0.0.5:11434"))

    def test_disabled_backend_reports_unavailable(self) -> None:
        llm = LocalLLM(backend="none")
        self.assertIsNone(llm.probe())
        self.assertFalse(llm.available())
        self.assertEqual(llm.describe()["backend"], "none")


class GateTests(unittest.TestCase):
    def test_failing_gate_reports_details(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            script = "import sys\nprint('FAIL: demo breakage')\nsys.exit(3)\n"
            gate = Gate("demo", (sys.executable, "-c", script), "test")
            result = run_gate(gate, root)
            self.assertEqual(result.exit_code, 3)
            self.assertFalse(result.ok)
            self.assertIn("FAIL: demo breakage", result.details)

    def test_skipped_gate_is_not_a_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            gate = Gate("needs-node-modules", ("npx", "tsc"), "types", 60, ("node_modules",))
            result = run_gate(gate, Path(tmp))
            self.assertEqual(result.signal, "skipped")
            self.assertTrue(result.ok)

    def test_extract_details_ignores_noise(self) -> None:
        from scripts.selfheal.gates import GateResult

        gate = Gate("x", ("true",), "test")
        result = GateResult(gate, 1, "ok line\nFAIL: real problem\nnoise", "")
        self.assertEqual(extract_details(result), ["FAIL: real problem"])


class SelfHealLoopTests(unittest.TestCase):
    def test_loop_fixes_whitespace_until_green(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "scripts" / "sample.py"
            target.parent.mkdir(parents=True)
            target.write_text("A = 1 \nB = 2\n", encoding="utf-8")
            gate = Gate("trailing-space", (sys.executable, "-c", CHECK_TRAILING), "format")
            loop = SelfHealLoop(
                root=root,
                profile="quick",
                max_rounds=2,
                llm=LocalLLM(backend="none"),
                gates=[gate],
                workdir=root / ".selfheal",
            )
            report = loop.run()
            self.assertTrue(report.green, report.to_markdown())
            self.assertEqual(target.read_text(encoding="utf-8"), "A = 1\nB = 2\n")
            self.assertTrue(report.rounds and report.rounds[0].accepted)
            saved = loop.save_report(report)
            self.assertTrue(saved.exists())

    def test_loop_rolls_back_when_no_progress(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "scripts" / "sample.py"
            target.parent.mkdir(parents=True)
            target.write_text("VALUE = 1\n", encoding="utf-8")
            gate = Gate("always-red", (sys.executable, "-c", "raise SystemExit(1)"), "test")
            loop = SelfHealLoop(
                root=root,
                profile="quick",
                max_rounds=1,
                llm=LocalLLM(backend="none"),
                gates=[gate],
                workdir=root / ".selfheal",
            )
            report = loop.run()
            self.assertFalse(report.green)
            self.assertFalse(report.rounds[0].accepted)
            self.assertEqual(target.read_text(encoding="utf-8"), "VALUE = 1\n")


if __name__ == "__main__":
    unittest.main()
