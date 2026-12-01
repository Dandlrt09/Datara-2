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
"""

from __future__ import annotations

import sys
from pathlib import Path

#: The placeholder the template uses for the version.
PLACEHOLDER = "X.Y.Z"

_USAGE = (
    "render_release_notes: expected <template> <version> <output>. "
    "Usage: render_release_notes.py <template> <version> <output>"
)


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
