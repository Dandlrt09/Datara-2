"""The application version: the single authority for this number.

It lives in code because a frozen build cannot read ``pyproject.toml`` at all,
and because both the API and the frontend have to agree on it. The copies that
cannot be avoided — ``pyproject.toml`` for the distribution, ``web/package.json``
for npm — are checked against this constant by ``tests/unit/test_version.py``.
"""

from __future__ import annotations

APP_VERSION = "0.2.14"
