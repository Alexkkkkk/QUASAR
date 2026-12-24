"""Syntax-only guard for the privileged Self-Heal automation."""

from pathlib import Path
import unittest


class SelfHealSyntaxTests(unittest.TestCase):
    def test_self_heal_script_compiles_without_execution(self):
        script = Path(__file__).resolve().parents[1] / ".github" / "scripts" / "self_heal.py"
        source = script.read_text(encoding="utf-8")
        compile(source, str(script), "exec")


if __name__ == "__main__":
    unittest.main()
