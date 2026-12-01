"""The release preflight refuses a tag that disagrees with the authority.

Cutting a release means pushing a tag, and GitHub Actions then publishes an
artifact under that tag's version. If the tag and ``server.version.APP_VERSION``
disagree, the release the world downloads announces a version nobody committed.
The preflight is a separate, testable script (``scripts/check_release_version.py``)
rather than a shell one-liner buried in the workflow, so this test drives it
through its public interface: argv in, exit code and streams out.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from server.version import APP_VERSION

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "check_release_version.py"
EXPECTED_TAG = f"v{APP_VERSION}"


def run_check(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        capture_output=True,
        text=True,
    )


def test_accepts_the_tag_that_matches_the_authority():
    result = run_check(EXPECTED_TAG)

    assert result.returncode == 0, result.stderr
    assert EXPECTED_TAG in result.stdout
    assert APP_VERSION in result.stdout


def test_rejects_a_mismatched_version_number():
    result = run_check("v9.9.9")

    assert result.returncode != 0
    assert "9.9.9" in result.stderr
    assert EXPECTED_TAG in result.stderr


def test_rejects_a_tag_missing_the_leading_v():
    result = run_check(APP_VERSION)

    assert result.returncode != 0
    assert APP_VERSION in result.stderr
    assert EXPECTED_TAG in result.stderr


def test_rejects_a_suffixed_tag():
    result = run_check(f"{EXPECTED_TAG}-rc1")

    assert result.returncode != 0
    assert "rc1" in result.stderr
    assert EXPECTED_TAG in result.stderr


def test_rejects_an_empty_argument():
    result = run_check("")

    assert result.returncode != 0
    assert "malformed" in result.stderr
    assert EXPECTED_TAG in result.stderr


def test_rejects_a_malformed_tag_instead_of_guessing():
    result = run_check("not-a-version")

    assert result.returncode != 0
    assert "malformed" in result.stderr
    assert "not-a-version" in result.stderr
    assert EXPECTED_TAG in result.stderr


def test_rejects_a_missing_argument():
    result = run_check()

    assert result.returncode != 0
    assert EXPECTED_TAG in result.stderr


def test_exit_codes_match_the_documented_contract():
    """1 (a release tag naming another version) is not 2 (not a release tag at
    all): the workflow has to be able to tell which mistake it saw."""
    assert run_check(EXPECTED_TAG).returncode == 0
    # Mismatch-proof however APP_VERSION changes, unlike a fixed "v9.9.9".
    assert run_check("v999.999.999").returncode == 1
    assert run_check(f"{EXPECTED_TAG}-rc1").returncode == 2
    assert run_check("not-a-version").returncode == 2
    assert run_check().returncode == 2
