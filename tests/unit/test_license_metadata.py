"""The license is declared in more than one file, and drift between them is silent.

F8/S1 relicensed the repository from ``FSL-1.1-MIT`` to MIT, because SignPath
Foundation requires an OSI-approved license ("The project must use an OSI-approved
Open Source license without commercial dual-licensing"). Packaging metadata cannot
read the LICENSE file, so these tests keep the declarations honest and refuse a
half-applied relicensing.
"""

from __future__ import annotations

import json
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TERMS_DIR = ROOT / "web" / "src" / "content" / "terms"

LICENSE_ID = "MIT"


def test_pyproject_declares_the_license():
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))

    assert pyproject["project"]["license"] == LICENSE_ID


def test_npm_package_declares_the_license():
    package = json.loads((ROOT / "web" / "package.json").read_text(encoding="utf-8"))

    assert package["license"] == LICENSE_ID


def test_license_file_is_the_mit_text():
    text = (ROOT / "LICENSE").read_text(encoding="utf-8")

    assert "MIT License" in text
    assert "Permission is hereby granted, free of charge" in text


def test_license_file_drops_the_old_license():
    """A leftover FSL grant would contradict the MIT one it now ships with."""
    assert "Functional Source License" not in (ROOT / "LICENSE").read_text(encoding="utf-8")


def test_license_file_keeps_the_copyright_holder():
    text = (ROOT / "LICENSE").read_text(encoding="utf-8")

    assert "Copyright (c) 2026 Daniel (Datara)" in text


def test_readme_links_the_license_it_ships_under():
    """The README may mention the old license in the past tense: it records the
    relicensing of 01/12/2026. What it has to do is point at the MIT text the
    repository actually ships."""
    readme = (ROOT / "README.md").read_text(encoding="utf-8")

    assert "[MIT License](LICENSE)" in readme


def test_terms_of_use_state_the_license_the_repository_ships():
    """The terms are the text a person accepts, so they cannot announce a license
    the repository no longer ships. This is the guard that would have caught the
    relicensing leaving §3 behind."""
    for name in ("terms.es.md", "terms.en.md"):
        text = (TERMS_DIR / name).read_text(encoding="utf-8")

        assert "Functional Source License" not in text, name
        assert "MIT" in text, name
