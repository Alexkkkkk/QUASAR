"""Regression guards for the official TON Acton mutation runner integration.

Both mutation workflows must build the same pinned upstream TON Acton source.
The former QUASAR fork-specific test-helper patch must not return: the upstream
large-override transport fix is tested by the dedicated official-runner job.
"""

from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW_DIR = ROOT / ".github" / "workflows"
MUTATION_WORKFLOWS = (
    WORKFLOW_DIR / "security-depth.yml",
    WORKFLOW_DIR / "mutation-phase-diagnostic.yml",
    WORKFLOW_DIR / "acton-mutation-runner.yml",
)
OFFICIAL_REPOSITORY = "repository: ton-blockchain/acton"
OFFICIAL_COMMIT = "238b02c74ac4f8d05ef0c348b69fd49ce6edd5a1"
OFFICIAL_PATH = "path: .official-acton"


class OfficialActonMutationWorkflowTests(unittest.TestCase):
    def test_all_mutation_workflows_use_the_same_official_upstream_pin(self):
        for path in MUTATION_WORKFLOWS:
            with self.subTest(workflow=path.name):
                text = path.read_text(encoding="utf-8")
                self.assertIn(OFFICIAL_REPOSITORY, text)
                self.assertIn(f"ref: {OFFICIAL_COMMIT}", text)
                self.assertIn(OFFICIAL_PATH, text)
                self.assertIn("git remote get-url origin", text)
                self.assertIn('test "$(git rev-parse HEAD)" = "' + OFFICIAL_COMMIT + '"', text)

    def test_fork_specific_mutation_helper_patch_is_absent(self):
        for path in MUTATION_WORKFLOWS:
            with self.subTest(workflow=path.name):
                text = path.read_text(encoding="utf-8")
                self.assertNotIn(".quasar-acton", text)
                self.assertNotIn("mutate_tests.rs", text)
                self.assertNotIn("Acton test-helper adaptation", text)

    def test_official_large_override_regression_is_exercised(self):
        text = (WORKFLOW_DIR / "acton-mutation-runner.yml").read_text(encoding="utf-8")
        self.assertIn(
            "mutation_overrides_file_accepts_payload_larger_than_single_argv_limit",
            text,
        )
        self.assertIn("cargo test --locked --release --test integration_test", text)


if __name__ == "__main__":
    unittest.main()
