"""The application version has exactly one authority: ``server.version``.

The number is unavoidable in packaging metadata that cannot read it at runtime:
``pyproject.toml`` belongs to the distribution and ``web/package.json`` to npm.
A frozen build cannot read ``pyproject.toml`` at all, so those two copies are
*checked against* the authority instead of being it. Without this test the three
declarations drift silently and a release ships a version nobody agrees on.
"""

from __future__ import annotations

import json
import tomllib
from pathlib import Path

from server.version import APP_VERSION

ROOT = Path(__file__).resolve().parents[2]


def test_pyproject_declares_the_authoritative_version():
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))

    assert pyproject["project"]["version"] == APP_VERSION


def test_npm_package_declares_the_authoritative_version():
    package = json.loads((ROOT / "web" / "package.json").read_text(encoding="utf-8"))

    assert package["version"] == APP_VERSION


def test_version_is_a_plain_release_version():
    """The release pipeline tags ``v{APP_VERSION}``; a stray suffix (a local
    build marker, a git hash) would produce a tag nobody can parse."""
    parts = APP_VERSION.split(".")

    assert len(parts) == 3
    assert all(part.isdigit() for part in parts)
