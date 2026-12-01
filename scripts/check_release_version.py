#!/usr/bin/env python3
"""Release preflight: the pushed tag must be exactly ``v{APP_VERSION}``.

``server.version.APP_VERSION`` is the single authority for the application
version (a frozen build cannot read ``pyproject.toml`` at all). The release
workflow tags a commit and publishes an artifact under that tag, so the tag and
the authority have to agree; otherwise the downloaded build announces a version
nobody committed.

This lives in a script, not in a shell one-liner inside the workflow, so it can
be tested (``tests/unit/test_release_version_check.py``). It exits:

* ``0`` — the tag is exactly ``v{APP_VERSION}``;
* ``1`` — the tag is a well-formed release tag but names another version;
* ``2`` — no single tag was given, or the tag is not a release tag at all.

Every rejection names both the tag it read and the value it expected.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[1]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from server.version import APP_VERSION  # noqa: E402

# A release tag: ``v<major>.<minor>.<patch>`` and nothing else. A suffix such as
# ``-rc1`` is not guessed at — it is rejected, because the artifact the workflow
# publishes would not match ``APP_VERSION``.
_RELEASE_TAG = re.compile(r"v\d+\.\d+\.\d+")


def main(argv: list[str]) -> int:
    expected = f"v{APP_VERSION}"

    if len(argv) != 1:
        print(
            f"check_release_version: expected exactly one tag argument, got "
            f"{len(argv)}. Usage: check_release_version.py {expected}",
            file=sys.stderr,
        )
        return 2

    tag = argv[0]

    if not _RELEASE_TAG.fullmatch(tag):
        print(
            f"check_release_version: malformed tag {tag!r}: a release tag is "
            f"'v<major>.<minor>.<patch>'; expected {expected!r} "
            f"(server.version.APP_VERSION={APP_VERSION!r})",
            file=sys.stderr,
        )
        return 2

    if tag != expected:
        print(
            f"check_release_version: tag {tag!r} does not match "
            f"server.version.APP_VERSION={APP_VERSION!r}; expected {expected!r}",
            file=sys.stderr,
        )
        return 1

    print(
        f"check_release_version: tag {tag!r} matches "
        f"server.version.APP_VERSION={APP_VERSION!r}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
