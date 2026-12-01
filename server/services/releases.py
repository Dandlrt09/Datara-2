"""Read the latest published GitHub Release — the data behind the update notice.

The application tells the user when a newer release exists. It reads the public
GitHub Releases API (the repository is public, so no token) and answers one
question: *is there a release newer than the version running?* Nothing is ever
downloaded, replaced or executed here; the notice states a fact and offers a
link (F8/S2).

Two rules shape this module:

* **Fail soft.** A timeout, a connection error, a non-200 (a 404 simply means no
  release exists yet) or an unparseable body all mean "no notice". No network
  problem is allowed to become an exception that reaches the screen.
* **Compare semantically.** The tag carries a ``v`` prefix and the numbers are
  triples, not strings: ``0.10.0`` is newer than ``0.9.0``.

A short in-process cache keeps repeated screen visits from hammering the API,
whose unauthenticated limit is 60 requests per hour per IP. Both a hit and a
miss are cached: a 404 must not be retried on every visit either.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass

import httpx

logger = logging.getLogger(__name__)

GITHUB_REPO = "Dandlrt09/Datara-2"
LATEST_RELEASE_URL = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"

#: Bounded so a slow GitHub can never hang a settings screen.
REQUEST_TIMEOUT_SECONDS = 5.0

#: How long a read is reused. Ten minutes keeps ordinary navigation off the
#: wire while a freshly published release still shows up quickly.
CACHE_TTL_SECONDS = 600.0

#: GitHub refuses a request without a User-Agent.
_REQUEST_HEADERS = {
    "User-Agent": "Datara",
    "Accept": "application/vnd.github+json",
}

_SHA256SUMS_ASSET_NAME = "SHA256SUMS.txt"
#: The asset the release publishes for Windows; its line is the one that matters.
_WINDOWS_ZIP_SUFFIX = "-windows-x64.zip"
_HEX_DIGEST = re.compile(r"[0-9a-fA-F]{64}")


@dataclass(frozen=True)
class ReleaseInfo:
    """A published release, as far as the notice needs to know it."""

    #: Normalised ``X.Y.Z`` (the tag's ``v`` prefix stripped).
    version: str
    #: The release page, where the user downloads from by hand.
    release_url: str
    #: The Windows zip's SHA-256, when ``SHA256SUMS.txt`` was reachable.
    sha256: str | None = None


_cache_at: float | None = None
_cache_info: ReleaseInfo | None = None


def clear_cache() -> None:
    """Drop the cached read. Used by tests; harmless in production."""
    global _cache_at, _cache_info
    _cache_at = None
    _cache_info = None


def parse_version(text: str) -> tuple[int, int, int] | None:
    """Parse ``X.Y.Z`` (an optional ``v`` prefix allowed) into a comparable triple.

    Returns ``None`` for anything that is not a plain three-number release: a
    malformed tag must never be treated as a version.
    """
    if not isinstance(text, str):
        return None
    candidate = text.strip()
    if candidate[:1] in ("v", "V"):
        candidate = candidate[1:]
    parts = candidate.split(".")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        return None
    return (int(parts[0]), int(parts[1]), int(parts[2]))


def is_newer(candidate: str, running: str) -> bool:
    """Whether ``candidate`` is a strictly newer ``X.Y.Z`` than ``running``.

    Either side failing to parse is ``False``: an unknown version is not an
    update, and the notice stays quiet.
    """
    candidate_triple = parse_version(candidate)
    running_triple = parse_version(running)
    if candidate_triple is None or running_triple is None:
        return False
    return candidate_triple > running_triple


def latest_release(
    *,
    transport: httpx.BaseTransport | None = None,
    now: float | None = None,
) -> ReleaseInfo | None:
    """Return the latest published release, or ``None`` when there is no answer.

    ``transport`` and ``now`` are test seams: production calls this with no
    arguments, and the router does the same.
    """
    global _cache_at, _cache_info

    current = time.monotonic() if now is None else now
    if _cache_at is not None and current - _cache_at < CACHE_TTL_SECONDS:
        return _cache_info

    info = _fetch(transport)
    _cache_at = current
    _cache_info = info
    return info


def _fetch(transport: httpx.BaseTransport | None) -> ReleaseInfo | None:
    try:
        with httpx.Client(
            timeout=REQUEST_TIMEOUT_SECONDS, transport=transport
        ) as client:
            response = client.get(LATEST_RELEASE_URL, headers=_REQUEST_HEADERS)
            if response.status_code != 200:
                # 404 is the ordinary "no release published yet" answer.
                logger.info(
                    "Latest release read returned HTTP %s", response.status_code
                )
                return None
            payload = response.json()
            version = _extract_version(payload)
            release_url = _extract_release_url(payload)
            if version is None or release_url is None:
                logger.info("Latest release payload had no usable tag or URL")
                return None
            return ReleaseInfo(
                version=version,
                release_url=release_url,
                sha256=_read_digest(client, payload),
            )
    except (httpx.HTTPError, ValueError) as exc:
        logger.info("Latest release read failed: %s", exc)
        return None


def _extract_version(payload: object) -> str | None:
    if not isinstance(payload, dict):
        return None
    tag = payload.get("tag_name")
    if not isinstance(tag, str):
        return None
    triple = parse_version(tag)
    if triple is None:
        return None
    return f"{triple[0]}.{triple[1]}.{triple[2]}"


def _extract_release_url(payload: object) -> str | None:
    if not isinstance(payload, dict):
        return None
    url = payload.get("html_url")
    if isinstance(url, str) and url.strip():
        return url.strip()
    return None


def _find_asset_url(payload: object, name: str) -> str | None:
    if not isinstance(payload, dict):
        return None
    assets = payload.get("assets")
    if not isinstance(assets, list):
        return None
    for asset in assets:
        if not isinstance(asset, dict) or asset.get("name") != name:
            continue
        url = asset.get("browser_download_url")
        if isinstance(url, str) and url.strip():
            return url.strip()
    return None


def _read_digest(client: httpx.Client, payload: object) -> str | None:
    """The Windows zip's SHA-256, or ``None`` when it cannot be read.

    The digest is a bonus: the notice works with the version and the link alone,
    so a missing or unreachable ``SHA256SUMS.txt`` never fails the notice.
    """
    url = _find_asset_url(payload, _SHA256SUMS_ASSET_NAME)
    if url is None:
        return None
    try:
        response = client.get(url, headers=_REQUEST_HEADERS)
    except (httpx.HTTPError, ValueError) as exc:
        logger.info("SHA256SUMS read failed: %s", exc)
        return None
    if response.status_code != 200:
        return None
    return _parse_windows_digest(response.text)


def _parse_windows_digest(text: str) -> str | None:
    """Pick the digest line for the Windows zip out of ``SHA256SUMS.txt``.

    The file is the GNU coreutils format: ``<hex>  <filename>``.
    """
    for line in text.splitlines():
        parts = line.split()
        if len(parts) < 2:
            continue
        digest, filename = parts[0], parts[-1]
        if not filename.endswith(_WINDOWS_ZIP_SUFFIX):
            continue
        if _HEX_DIGEST.fullmatch(digest):
            return digest.lower()
    return None
