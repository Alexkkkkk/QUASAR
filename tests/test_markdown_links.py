from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from scripts.check_markdown_links import check_repository


class MarkdownLinkCheckTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "docs").mkdir()

    def tearDown(self) -> None:
        self.temp.cleanup()

    def write(self, relative: str, content: str) -> None:
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def test_valid_relative_file_and_heading_anchor(self) -> None:
        self.write("README.md", "[Guide](docs/guide.md#setup)\n")
        self.write("docs/guide.md", "# Setup\n")
        self.assertEqual(check_repository(self.root), [])

    def test_same_file_anchor_is_supported(self) -> None:
        self.write("README.md", "# Start\n[Jump](#start)\n")
        self.assertEqual(check_repository(self.root), [])

    def test_missing_local_file_is_reported(self) -> None:
        self.write("README.md", "[Missing](docs/missing.md)\n")
        problems = check_repository(self.root)
        self.assertEqual(len(problems), 1)
        self.assertIn("does not exist", problems[0].message)

    def test_missing_anchor_is_reported(self) -> None:
        self.write("README.md", "[Guide](docs/guide.md#missing)\n")
        self.write("docs/guide.md", "# Setup\n")
        problems = check_repository(self.root)
        self.assertEqual(len(problems), 1)
        self.assertEqual(problems[0].message, "anchor does not exist")

    def test_duplicate_heading_slugs_follow_github_suffixes(self) -> None:
        self.write("README.md", "[Second](guide.md#setup-1)\n")
        self.write("guide.md", "# Setup\n# Setup\n")
        self.assertEqual(check_repository(self.root), [])

    def test_html_ids_and_directory_readme_are_supported(self) -> None:
        self.write("README.md", "[API](api/#auth)\n")
        self.write("api/README.md", '<h2 id="auth">Auth</h2>\n')
        self.assertEqual(check_repository(self.root), [])

    def test_external_links_and_code_examples_are_ignored(self) -> None:
        fence = chr(96) * 3
        content = (
            "[External](https://example.com/x)\n"
            + fence
            + "md\n[Example](missing.md)\n"
            + fence
            + "\n"
            + chr(96)
            + "[inline](missing-inline.md)"
            + chr(96)
            + "\n"
        )
        self.write("README.md", content)
        self.assertEqual(check_repository(self.root), [])

    def test_repository_local_links_are_valid(self) -> None:
        repository_root = Path(__file__).resolve().parents[1]
        problems = check_repository(repository_root)
        self.maxDiff = None
        self.assertEqual(problems, [])

    def test_reference_links_are_checked(self) -> None:
        self.write(
            "README.md",
            "[Guide][local-guide]\n\n[local-guide]: docs/guide.md\n",
        )
        self.write("docs/guide.md", "# Guide\n")
        self.assertEqual(check_repository(self.root), [])


if __name__ == "__main__":
    unittest.main()
