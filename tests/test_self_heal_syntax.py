"""Safety and syntax guards for the privileged Self-Heal automation."""

from __future__ import annotations

import importlib.util
import os
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / ".github" / "scripts" / "self_heal.py"
SPEC = importlib.util.spec_from_file_location("quasar_self_heal", SCRIPT)
SELF_HEAL = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SELF_HEAL)


class SelfHealSafetyTests(unittest.TestCase):
    def test_self_heal_script_compiles_without_execution(self):
        source = SCRIPT.read_text(encoding="utf-8")
        compile(source, str(SCRIPT), "exec")

    def test_diff_allowlist_accepts_regular_source_file(self):
        diff = "--- a/scripts/example.py\n+++ b/scripts/example.py\n@@ -1 +1 @@\n-old\n+new\n"
        self.assertEqual(SELF_HEAL.validate_diff(diff), (True, "ok"))

    def test_diff_rejects_path_traversal(self):
        diff = "--- a/../scripts/example.py\n+++ b/../scripts/example.py\n@@ -1 +1 @@\n-old\n+new\n"
        ok, reason = SELF_HEAL.validate_diff(diff)
        self.assertFalse(ok)
        self.assertIn("небезопасный путь", reason)

    def test_diff_rejects_workflow_and_contract_paths(self):
        for path in (".github/workflows/evil.yml", "tolk/contracts/Wallet.tolk"):
            with self.subTest(path=path):
                diff = f"--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-old\n+new\n"
                self.assertFalse(SELF_HEAL.validate_diff(diff)[0])

    def test_redaction_removes_known_and_common_tokens(self):
        previous = os.environ.get("AI_API_KEY")
        os.environ["AI_API_KEY"] = "quasar-test-secret-123456"
        try:
            sample = (
                "key=quasar-test-secret-123456 "
                "Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456 "
                "ghp_abcdefghijklmnopqrstuvwxyz123456"
            )
            redacted = SELF_HEAL.redact_sensitive(sample)
            self.assertNotIn("quasar-test-secret-123456", redacted)
            self.assertNotIn("abcdefghijklmnopqrstuvwxyz123456", redacted)
            self.assertNotIn("ghp_abcdefghijklmnopqrstuvwxyz123456", redacted)
        finally:
            if previous is None:
                os.environ.pop("AI_API_KEY", None)
            else:
                os.environ["AI_API_KEY"] = previous

    def test_candidate_python_syntax_is_checked_without_execution(self):
        with tempfile.TemporaryDirectory() as tmp:
            valid = Path(tmp) / "valid.py"
            valid.write_text("value = 1\n", encoding="utf-8")
            self.assertTrue(SELF_HEAL.validate_candidate_sources([str(valid)]))
            valid.write_text("def broken(:\n", encoding="utf-8")
            self.assertFalse(SELF_HEAL.validate_candidate_sources([str(valid)]))


if __name__ == "__main__":
    unittest.main()
