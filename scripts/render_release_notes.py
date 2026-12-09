#!/usr/bin/env python3
"""Render the release-notes template into the notes the workflow publishes.

The published release page has to show the real version number, but
``docs/release-notes.md`` is a checked-in template: it says ``X.Y.Z`` wherever the
version belongs. The release workflow substitutes that placeholder before
creating the Release.

This lives in a script, not in a shell one-liner inside the workflow, so it can be
tested (``tests/unit/test_render_release_notes.py``). Usage:

    render_release_notes.py <template> <version> <output>

Every ``X.Y.Z`` in the template is replaced with ``<version>``. A missing or
unreadable template exits ``2`` and writes nothing, so a broken run cannot publish
a half-rendered page. A template that carries no ``X.Y.Z`` placeholder exits ``2``
as well: renaming or mangling the template must fail the step instead of
publishing unrendered notes and leaving the workflow green.

The page also has to say *what changed*. That lives in ``CHANGELOG.md`` at the
repository root, derived from the template's own location (``docs/`` sits one
level below the root), never from a hardcoded path. When the changelog carries a
section for the requested version its body is prepended to the notes under a
clear heading, so publishing a release no longer means editing the page by hand.

Backwards compatibility: with no ``CHANGELOG.md`` present the output is exactly
what this script produced before the changelog existed. Fail closed: a changelog
that exists but carries no section for the requested version exits ``2``, names
the version and writes nothing, so a version cannot silently publish a release
page with no changelog. The version match is exact — a section for ``0.2.23`` is
not a section for ``0.2.2``, and ``[Unreleased]`` never satisfies a release.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

#: The placeholder the template uses for the version.
PLACEHOLDER = "X.Y.Z"

#: The changelog file, relative to the repository root.
CHANGELOG_NAME = "CHANGELOG.md"

#: The heading the extracted changelog section is published under.
CHANGELOG_HEADING = "## What changed in {version}"

#: Matches a Keep a Changelog section heading: ``## [<version>] - <date>``.
_SECTION_RE = re.compile(r"^##[ \t]+\[([^\]]+)\][ \t]*(?:-[ \t]*.*)?$")

#: Matches the start of the next level-2 heading; ``###`` is not a match.
_NEXT_SECTION_RE = re.compile(r"^##(?!#)(?:\s|$)")

_USAGE = (
    "render_release_notes: expected <template> <version> <output>. "
    "Usage: render_release_notes.py <template> <version> <output>"
)


def changelog_for(template_path: Path) -> Path:
    """Return the changelog that sits at the repository root the template lives in.

    The real template is ``docs/release-notes.md``, so two levels up from the file
    is the root the changelog belongs to. Derived from the template's own location,
    never a hardcoded absolute path, so a checkout anywhere works.
    """
    return template_path.parent.parent / CHANGELOG_NAME


def extract_section(changelog_text: str, version: str) -> str | None:
    """Return the body of ``version``'s changelog section, or ``None``.

    The match is exact: the bracketed version must equal ``version`` character for
    character, so ``0.2.2`` is not found inside ``0.2.23`` or ``[Unreleased]``.
    """
    lines = changelog_text.splitlines()
    start = None
    for index, line in enumerate(lines):
        match = _SECTION_RE.match(line)
        if match is not None and match.group(1) == version:
            start = index + 1
            break
    if start is None:
        return None

    end = len(lines)
    for index in range(start, len(lines)):
        if _NEXT_SECTION_RE.match(lines[index]):
            end = index
            break

    return "\n".join(lines[start:end]).strip("\n")


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(f"{_USAGE} (got {len(argv)} argument(s))", file=sys.stderr)
        return 2

    template_path = Path(argv[0])
    version = argv[1]
    output_path = Path(argv[2])

    try:
        text = template_path.read_text(encoding="utf-8")
    except OSError as exc:
        print(
            f"render_release_notes: cannot read template {template_path}: {exc}",
            file=sys.stderr,
        )
        return 2

    if PLACEHOLDER not in text:
        print(
            f"render_release_notes: template {template_path} has no "
            f"{PLACEHOLDER!r} placeholder; refusing to write unrendered notes",
            file=sys.stderr,
        )
        return 2

    rendered = text.replace(PLACEHOLDER, version)

    changelog_path = changelog_for(template_path)
    if changelog_path.exists():
        try:
            changelog_text = changelog_path.read_text(encoding="utf-8")
        except OSError as exc:
            print(
                f"render_release_notes: cannot read changelog "
                f"{changelog_path}: {exc}",
                file=sys.stderr,
            )
            return 2

        section = extract_section(changelog_text, version)
        if section is None:
            print(
                f"render_release_notes: changelog {changelog_path} has no section "
                f"for version {version}; refusing to write notes",
                file=sys.stderr,
            )
            return 2

        heading = CHANGELOG_HEADING.format(version=version)
        rendered = f"{heading}\n\n{section}\n\n---\n\n{rendered}"

    try:
        output_path.write_text(rendered, encoding="utf-8")
    except OSError as exc:
        print(
            f"render_release_notes: cannot write {output_path}: {exc}",
            file=sys.stderr,
        )
        return 2

    print(f"render_release_notes: wrote {output_path} for version {version}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
