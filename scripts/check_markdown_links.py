#!/usr/bin/env python3
"""Check repository-local Markdown links without network access."""

from __future__ import annotations

import argparse
import re
import sys
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote, urlsplit

SKIP_DIRS = {".git", ".next", ".venv", "build", "coverage", "dist", "node_modules", "vendor"}
BACKTICK = chr(96)

INLINE_LINK_RE = re.compile(r"!?(?:\[[^\]]*\])\((<[^>]+>|[^)\s]+)")
REFERENCE_DEF_RE = re.compile(r"^\s{0,3}\[([^\]]+)\]:\s*(<[^>]+>|\S+)", re.MULTILINE)
REFERENCE_USE_RE = re.compile(r"!?(?:\[[^\]]*\])\[([^\]]*)\]")
HTML_HREF_RE = re.compile(r"""\bhref\s*=\s*(["'])(.*?)\1""", re.IGNORECASE)
HTML_ID_RE = re.compile(r"""\b(?:id|name)\s*=\s*(["'])(.*?)\1""", re.IGNORECASE)
HEADING_RE = re.compile(r"^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$")
FENCE_RE = re.compile(r"^\s{0,3}(" + BACKTICK + r"{3,}|~{3,}).*$", re.MULTILINE)
INLINE_CODE_RE = re.compile("(" + BACKTICK + r"+)(.*?)\1")


@dataclass(frozen=True)
class Link:
    destination: str
    line: int


@dataclass(frozen=True)
class Problem:
    source: Path
    line: int
    destination: str
    message: str

    def __str__(self) -> str:
        return f"{self.source}:{self.line}: {self.message}: {self.destination}"


def _without_code_and_comments(content: str) -> str:
    lines = content.splitlines(keepends=True)
    kept: list[str] = []
    fence_char: str | None = None
    fence_size = 0

    for line in lines:
        match = FENCE_RE.match(line)
        if fence_char is None and match:
            fence = match.group(1)
            fence_char = fence[0]
            fence_size = len(fence)
            kept.append("\n")
            continue
        if fence_char is not None:
            marker = re.match(
                r"^\s{0,3}(" + re.escape(fence_char) + r"{" + str(fence_size) + r",})\s*$",
                line,
            )
            if marker:
                fence_char = None
                fence_size = 0
            kept.append("\n")
            continue
        kept.append(line)

    text = re.sub(r"<!--.*?-->", "", "".join(kept), flags=re.DOTALL)
    return INLINE_CODE_RE.sub("", text)


def _extract_links(content: str) -> list[Link]:
    text = _without_code_and_comments(content)
    links: list[Link] = []

    for pattern in (INLINE_LINK_RE, HTML_HREF_RE):
        for match in pattern.finditer(text):
            destination = match.group(match.lastindex or 1)
            if destination.startswith("<") and destination.endswith(">"):
                destination = destination[1:-1]
            line = text.count("\n", 0, match.start()) + 1
            links.append(Link(destination.strip(), line))

    definitions: dict[str, str] = {}
    for match in REFERENCE_DEF_RE.finditer(text):
        destination = match.group(2)
        if destination.startswith("<") and destination.endswith(">"):
            destination = destination[1:-1]
        definitions[match.group(1).strip().casefold()] = destination

    for match in REFERENCE_USE_RE.finditer(text):
        label = match.group(1).strip().casefold()
        if label and label in definitions:
            line = text.count("\n", 0, match.start()) + 1
            links.append(Link(definitions[label], line))

    return links


def _slugify(heading: str) -> str:
    heading = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", heading)
    heading = re.sub(r"<[^>]+>", "", heading)
    heading = INLINE_CODE_RE.sub(r"\2", heading)
    heading = heading.strip().lower()
    heading = re.sub(r"[^\w\- ]", "", heading, flags=re.UNICODE)
    heading = re.sub(r"\s+", "-", heading)
    return re.sub(r"-{2,}", "-", heading).strip("-")


def _anchors(path: Path) -> set[str]:
    anchors: set[str] = set()
    counts: defaultdict[str, int] = defaultdict(int)

    for line in path.read_text(encoding="utf-8").splitlines():
        heading = HEADING_RE.match(line)
        if heading:
            base = _slugify(heading.group(2))
            if base:
                count = counts[base]
                anchors.add(base if count == 0 else f"{base}-{count}")
                counts[base] += 1
        for match in HTML_ID_RE.finditer(line):
            value = match.group(2).strip()
            if value:
                anchors.add(value)

    return anchors


def _is_external(destination: str) -> bool:
    parsed = urlsplit(destination)
    return bool(parsed.scheme) or destination.startswith("//")


def _resolve_target(source: Path, raw_path: str, root: Path) -> Path:
    decoded = unquote(raw_path)
    if not decoded:
        target = source
    elif decoded.startswith("/"):
        target = root / decoded.lstrip("/")
    else:
        target = source.parent / decoded
    target = target.resolve()

    try:
        target.relative_to(root.resolve())
    except ValueError:
        raise ValueError("link resolves outside the repository") from None

    if target.is_dir():
        for name in ("README.md", "index.md"):
            candidate = target / name
            if candidate.is_file():
                return candidate
    return target


def check_repository(root: Path) -> list[Problem]:
    root = root.resolve()
    problems: list[Problem] = []
    markdown_files = sorted(
        path
        for path in root.rglob("*.md")
        if not any(part in SKIP_DIRS for part in path.relative_to(root).parts)
    )
    anchor_cache: dict[Path, set[str]] = {}

    for source in markdown_files:
        for link in _extract_links(source.read_text(encoding="utf-8")):
            destination = link.destination
            if not destination or _is_external(destination):
                continue

            parsed = urlsplit(destination)
            fragment = unquote(parsed.fragment).removeprefix("user-content-")
            try:
                target = _resolve_target(source, parsed.path, root)
            except ValueError as error:
                problems.append(
                    Problem(source.relative_to(root), link.line, destination, str(error))
                )
                continue

            if not target.exists():
                problems.append(
                    Problem(
                        source.relative_to(root),
                        link.line,
                        destination,
                        "local target does not exist",
                    )
                )
                continue

            if (
                fragment
                and target.is_file()
                and target.suffix.lower() in {".md", ".markdown", ".html", ".htm"}
            ):
                if target not in anchor_cache:
                    anchor_cache[target] = _anchors(target)
                anchors = anchor_cache[target]
                if fragment not in anchors and fragment.lower() not in {
                    anchor.lower() for anchor in anchors
                }:
                    problems.append(
                        Problem(
                            source.relative_to(root),
                            link.line,
                            destination,
                            "anchor does not exist",
                        )
                    )

    return problems


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Check local Markdown links and anchors without network access."
    )
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="repository root (defaults to the parent of scripts/)",
    )
    args = parser.parse_args()
    problems = check_repository(args.root)

    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        print(f"Found {len(problems)} broken local link(s).", file=sys.stderr)
        return 1

    print("All local Markdown links and anchors are valid.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
