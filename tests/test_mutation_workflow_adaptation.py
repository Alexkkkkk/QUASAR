"""Drift guard: the Acton test-helper adaptation must match in both mutation workflows.

`.github/workflows/security-depth.yml` and
`.github/workflows/mutation-phase-diagnostic.yml` both patch the pinned Acton
fork's `tests/integration/test_runner/mutate_tests.rs` before building it.

The diagnostic copy drifted: its stderr pattern read `String.from_utf8_lossy`
(single dot) instead of `String::from_utf8_lossy`, so the substitution matched
nothing and the step aborted with `got arg=1, stderr=0`
(run 53116096066, 2027-01-01) before any mutant was replayed.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW_DIR = ROOT / ".github" / "workflows"
MUTATION_WORKFLOWS = (
    WORKFLOW_DIR / "security-depth.yml",
    WORKFLOW_DIR / "mutation-phase-diagnostic.yml",
)

# The two substitutions the workflows perform on the fork's test helper.
ARG_PATTERN = r"(?m)^(\s*)\.arg\(&overrides_path\)$"
STDERR_PATTERN = r"(?m)^(\s*)let stderr = String::from_utf8_lossy\(&output\.stderr\);$"

FORK_SNIPPET = """\
    let output = project
        .acton()
        .test()
        .arg("--mutate-overrides-file")
        .arg(&overrides_path)
        .run()
        .failure();

    let stderr = String::from_utf8_lossy(&output.stderr);
"""


def adaptation_block(text: str) -> str:
    """Return the python heredoc that adapts the Acton test helpers."""
    for match in re.finditer(r"python3 - <<'PY'\n(.*?)\n\s*PY\b", text, re.DOTALL):
        if "mutate_tests.rs" in match.group(1):
            return match.group(1)
    raise AssertionError("no Acton test-helper adaptation block found")


def dedent_block(block: str) -> str:
    lines = block.splitlines()
    filled = [line for line in lines if line.strip()]
    if not filled:
        return ""
    pad = min(len(line) - len(line.lstrip(" ")) for line in filled)
    return "\n".join(line[pad:] if line.strip() else "" for line in lines).strip("\n")


class AdaptationParityTests(unittest.TestCase):
    def test_both_mutation_workflows_carry_the_same_adaptation(self):
        blocks = {
            path.name: dedent_block(adaptation_block(path.read_text(encoding="utf-8")))
            for path in MUTATION_WORKFLOWS
        }
        self.assertEqual(
            blocks["security-depth.yml"],
            blocks["mutation-phase-diagnostic.yml"],
            "the diagnostic and production adaptation blocks drifted apart",
        )

    def test_no_workflow_carries_the_single_dot_typo(self):
        for path in MUTATION_WORKFLOWS:
            text = path.read_text(encoding="utf-8")
            self.assertNotIn(
                "String.from_utf8_lossy",
                text,
                f"{path.name}: `String.from_utf8_lossy` can never match Rust source",
            )

    def test_substitutions_match_the_pinned_fork_source(self):
        arg_source, arg_count = re.subn(ARG_PATTERN, r"\1ARG", FORK_SNIPPET)
        stderr_source, stderr_count = re.subn(STDERR_PATTERN, r"\1STDERR", arg_source)
        self.assertEqual(arg_count, 1)
        self.assertEqual(stderr_count, 1)
        self.assertIn("ARG", arg_source)
        self.assertIn("STDERR", stderr_source)

    def test_single_dot_pattern_matches_nothing(self):
        _, count = re.subn(
            r"(?m)^(\s*)let stderr = String.from_utf8_lossy\(&output\.stderr\);$",
            r"\1STDERR",
            FORK_SNIPPET,
        )
        self.assertEqual(count, 0, "the drifted pattern silently skipped the edit")

    def test_workflows_expect_exactly_one_edit_each(self):
        for path in MUTATION_WORKFLOWS:
            text = path.read_text(encoding="utf-8")
            self.assertIn("if arg_count != 1 or stderr_count != 1", text)
            self.assertIn('raise SystemExit(f"expected one test-helper compatibility edit', text)


if __name__ == "__main__":
    unittest.main()
