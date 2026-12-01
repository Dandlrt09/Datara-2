"""The release-notes renderer substitutes the version and refuses a missing template.

The published release page has to show the real version number, but
``docs/release-notes.md`` is a checked-in template that says ``X.Y.Z`` wherever
the version belongs. The workflow used to do that substitution inline in
PowerShell, where it could not be tested and wrote a root-level
``release-notes.md`` that shared its basename with the template. It now calls
``scripts/render_release_notes.py``, driven here through its public interface:
argv in, exit code and streams out, files on disk.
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


def run_render(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        capture_output=True,
        text=True,
    )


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
    output = tmp_path / "rendered.md"

    result = run_render(str(TEMPLATE), _VERSION, str(output))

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
