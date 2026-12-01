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
    """The path the release workflow zips.

    The workflow is read as text, not through a YAML parser: PyYAML is not a
    declared dependency of this project (it only arrives transitively, via
    ``uvicorn[standard]``), so importing it here would make the whole module
    fail the day that transitive dependency moves.

    Scanning the *whole* file for the single ``Compress-Archive`` is what keeps
    the assertion honest: a second archive added anywhere else — even above the
    real one, in another step, or in a comment — would make the count fail
    instead of quietly satisfying this test while asserting nothing.
    """
    matches = re.findall(
        r"Compress-Archive -Path (\S+)", WORKFLOW.read_text(encoding="utf-8")
    )

    assert len(matches) == 1, (
        "expected exactly one Compress-Archive in the release workflow, "
        f"found {len(matches)}"
    )
    return matches[0]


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


def test_the_notes_template_says_it_is_a_template():
    """The template reads like a finished release page except for its `vX.Y.Z`.

    A reader who "fixes" that to a concrete version breaks the invariant the test
    above pins, so the file has to say up front that it is a template.
    """
    head = NOTES.read_text(encoding="utf-8").lstrip().splitlines()[:1]

    assert head and head[0].startswith("<!--"), (
        "docs/release-notes.md must open with an HTML comment saying it is a "
        f"template, found: {head}"
    )
    assert "template" in head[0].lower(), head[0]
