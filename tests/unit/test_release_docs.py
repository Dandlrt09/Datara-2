"""Release-documentation invariants that no ordinary test suite would notice.

Both were real defects found by review, not by a failing build: the zip layout the
docs promised did not match the command that builds the zip, and the release-notes
template carried a sentence that the workflow's own version substitution corrupted
on every published release. A green suite says nothing about either, so they are
pinned here as facts about the files.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"
NOTES = ROOT / "docs" / "release-notes.md"

#: Stands in for whatever version the workflow substitutes into the notes.
_VERSION = "9.9.9"


def _compress_path() -> str:
    match = re.search(
        r"Compress-Archive -Path (\S+)", WORKFLOW.read_text(encoding="utf-8")
    )
    assert match, "the release workflow no longer zips the build"
    return match.group(1)


def test_the_zip_puts_the_build_at_the_archive_root():
    """The docs tell the user to extract into an empty folder and run `datara.exe`.

    `Compress-Archive -Path <dir>` stores the directory itself as the archive root,
    so that instruction would be wrong (the executable would land in `datara/`).
    `<dir>/*` stores the contents at the root, which is what the docs promise.
    """
    path = _compress_path()

    assert path.endswith("/*"), (
        "docs/release-notes.md and docs/signing-policy.md promise the build is "
        "extracted straight into an empty folder, but without a wildcard the zip "
        f"nests it under datara/ (Compress-Archive -Path {path})"
    )


def test_the_release_notes_template_is_user_facing_after_substitution():
    """The workflow substitutes the version into the template before publishing,
    so a leftover `X.Y.Z` would be published verbatim — and a sentence *about* the
    substitution turns into nonsense the moment it runs."""
    substituted = NOTES.read_text(encoding="utf-8").replace("X.Y.Z", _VERSION)

    assert "X.Y.Z" not in substituted
    assert f"datara-{_VERSION}-windows-x64.zip" in substituted
    assert "substitut" not in substituted.lower()
