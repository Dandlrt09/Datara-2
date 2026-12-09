"""The release-notes renderer substitutes the version and refuses a missing template.

The published release page has to show the real version number, but
``docs/release-notes.md`` is a checked-in template that says ``X.Y.Z`` wherever
the version belongs. The workflow used to do that substitution inline in
PowerShell, where it could not be tested and wrote a root-level
``release-notes.md`` that shared its basename with the template. It now calls
``scripts/render_release_notes.py``, driven here through its public interface:
argv in, exit code and streams out, files on disk.

When a changelog sits at the repository root the renderer prepends the requested
version's section to the rendered notes. Here that changelog is a fixture under
the test's own ``tmp_path``, so the cases never touch the repository's real one.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "render_release_notes.py"
TEMPLATE = ROOT / "docs" / "release-notes.md"

#: Stands in for whatever version the workflow passes in.
_VERSION = "9.9.9"

#: A changelog fixture with distinct bodies, a prefix-colliding neighbour
#: (``0.2.23``) and an ``Unreleased`` section that must never match a version.
_CHANGELOG = """# Changelog

## [Unreleased]

### Fixed

- The unreleased body.

## [0.2.2] - 2026-12-09

### Fixed

- The 0.2.2 body.

## [0.2.23] - 2026-12-10

### Fixed

- The 0.2.23 body.
"""


def run_render(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        capture_output=True,
        text=True,
    )


def write_template(tmp_path, body: str = "release notes for X.Y.Z\n"):
    """Lay the template out the way the repository does: ``docs/release-notes.md``."""
    docs = tmp_path / "docs"
    docs.mkdir()
    template = docs / "release-notes.md"
    template.write_text(body, encoding="utf-8")
    return template


def write_changelog(tmp_path, text: str = _CHANGELOG):
    changelog = tmp_path / "CHANGELOG.md"
    changelog.write_text(text, encoding="utf-8")
    return changelog


def test_substitutes_the_version_at_every_placeholder(tmp_path):
    template = tmp_path / "notes.md"
    template.write_text(
        "tag vX.Y.Z\nzip datara-X.Y.Z-windows-x64.zip\nplain X.Y.Z\n",
        encoding="utf-8",
    )
    output = tmp_path / "rendered.md"

    result = run_render(str(template), _VERSION, str(output))

    assert result.returncode == 0, result.stderr
    rendered = output.read_text(encoding="utf-8")
    assert "X.Y.Z" not in rendered
    assert rendered.count(_VERSION) == 3


def test_no_placeholder_survives_in_the_real_template(tmp_path):
    """The real template renders with no leftover placeholder.

    The real template is copied into an isolated ``docs/`` directory: rendering it
    in place now also looks up the repository's ``CHANGELOG.md``, which carries no
    section for ``9.9.9`` because that is not a release. The assertions are the
    same; only the location is isolated from the changelog.
    """
    template = write_template(tmp_path, TEMPLATE.read_text(encoding="utf-8"))
    output = tmp_path / "rendered.md"

    result = run_render(str(template), _VERSION, str(output))

    assert result.returncode == 0, result.stderr
    rendered = output.read_text(encoding="utf-8")
    assert "X.Y.Z" not in rendered
    assert f"datara-{_VERSION}-windows-x64.zip" in rendered


def test_writes_to_the_path_it_is_given(tmp_path):
    template = tmp_path / "template.md"
    template.write_text("vX.Y.Z", encoding="utf-8")
    output = tmp_path / "rendered.md"

    result = run_render(str(template), _VERSION, str(output))

    assert result.returncode == 0, result.stderr
    assert output.read_text(encoding="utf-8") == f"v{_VERSION}"
    # The template is an input: rendering must not rewrite it in place.
    assert template.read_text(encoding="utf-8") == "vX.Y.Z"


def test_missing_template_fails_loudly_and_writes_nothing(tmp_path):
    absent = tmp_path / "absent.md"
    output = tmp_path / "rendered.md"

    result = run_render(str(absent), _VERSION, str(output))

    assert result.returncode != 0
    assert "absent.md" in result.stderr
    assert not output.exists()


def test_a_template_without_a_placeholder_fails_loudly(tmp_path):
    """A renamed or mangled template must not publish as unrendered notes.

    Exiting 0 here would let the workflow publish a page that still says
    ``X.Y.Z`` (or, worse, whatever replaced it) with nothing on the page or in
    the logs to say the substitution never happened.
    """
    template = tmp_path / "mangled.md"
    template.write_text("release notes with no version marker\n", encoding="utf-8")
    output = tmp_path / "rendered.md"

    result = run_render(str(template), _VERSION, str(output))

    assert result.returncode != 0
    assert template.name in result.stderr
    assert "X.Y.Z" in result.stderr
    assert not output.exists()


def test_the_requested_section_is_prepended_to_the_notes(tmp_path):
    body = "## Downloads\n\nzip datara-X.Y.Z-windows-x64.zip\n"
    template = write_template(tmp_path, body)
    write_changelog(tmp_path)
    output = tmp_path / "rendered.md"

    result = run_render(str(template), "0.2.2", str(output))

    assert result.returncode == 0, result.stderr
    rendered = output.read_text(encoding="utf-8")
    assert rendered.startswith("## What changed")
    assert "The 0.2.2 body." in rendered
    assert "zip datara-0.2.2-windows-x64.zip" in rendered
    # The changelog comes before the template's own content.
    assert rendered.index("The 0.2.2 body.") < rendered.index("## Downloads")


def test_a_missing_version_fails_closed_and_writes_nothing(tmp_path):
    template = write_template(tmp_path)
    write_changelog(tmp_path)  # Has 0.2.2 and 0.2.23, not 0.2.3.
    output = tmp_path / "rendered.md"

    result = run_render(str(template), "0.2.3", str(output))

    assert result.returncode == 2
    assert "0.2.3" in result.stderr
    assert not output.exists()


def test_an_absent_changelog_keeps_the_output_byte_for_byte(tmp_path):
    body = "tag vX.Y.Z\nzip datara-X.Y.Z-windows-x64.zip\nplain X.Y.Z\n"
    template = write_template(tmp_path, body)
    output = tmp_path / "rendered.md"

    result = run_render(str(template), _VERSION, str(output))

    assert result.returncode == 0, result.stderr
    assert output.read_text(encoding="utf-8") == body.replace("X.Y.Z", _VERSION)


def test_a_prefix_colliding_or_unreleased_section_is_not_picked_up(tmp_path):
    template = write_template(tmp_path)
    write_changelog(tmp_path)
    output = tmp_path / "rendered.md"

    result = run_render(str(template), "0.2.2", str(output))

    assert result.returncode == 0, result.stderr
    rendered = output.read_text(encoding="utf-8")
    assert "The 0.2.2 body." in rendered
    assert "The 0.2.23 body." not in rendered
    assert "The unreleased body." not in rendered
