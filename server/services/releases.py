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
miss are cached: a 404 must not be retried on every visit either. The cache is
one guarded value, so a concurrent miss performs a single upstream fetch and no
reader can observe a timestamp from one read next to the info from another.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx

logger = logging.getLogger(__name__)

GITHUB_REPO = "Dandlrt09/Datara-2"
LATEST_RELEASE_URL = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"

#: Bounded so a slow GitHub can never hang a settings screen.
REQUEST_TIMEOUT_SECONDS = 5.0

#: How long a read is reused. Ten minutes keeps ordinary navigation off the
#: wire while a freshly published release still shows up quickly. The client's
#: ``staleTime`` (``web/src/queries/useLatestRelease.ts``) is deliberately
#: longer than this, so a query going stale never coincides with this expiry.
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
#: A GNU coreutils checksum line: ``<hex>  <filename>`` (a ``*`` before the
#: filename marks binary mode). The filename is the whole remainder, so it may
#: contain spaces; anything that does not match is skipped, never guessed.
_DIGEST_LINE = re.compile(rf"({_HEX_DIGEST.pattern})[ \t]+\*?(.+)")


@dataclass(frozen=True)
class ReleaseInfo:
    """A published release, as far as the notice needs to know it."""

    #: Normalised ``X.Y.Z`` (the tag's ``v`` prefix stripped).
    version: str
    #: The release page, where the user downloads from by hand.
    release_url: str
    #: The Windows zip's SHA-256, when ``SHA256SUMS.txt`` was reachable.
    sha256: str | None = None


#: The cache is a single guarded value: ``(monotonic timestamp, info)``. One
#: tuple means a reader can never see a timestamp from one read next to the
#: info from another, and the lock means a concurrent miss performs exactly one
#: upstream fetch instead of one per waiting thread.
_cache_lock = threading.Lock()
_cache: tuple[float, ReleaseInfo | None] | None = None


def clear_cache() -> None:
    """Drop the cached read. Used by tests; harmless in production."""
    global _cache
    with _cache_lock:
        _cache = None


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
    running_version: str,
) -> ReleaseInfo | None:
    """Return the latest published release, or ``None`` when there is no answer.

    ``transport`` and ``now`` are test seams: production calls this with no
    arguments, and the router does the same.

    ``running_version`` is required and keyword-only on purpose: it is what the
    notice compares against, and the digest is read only when the release is
    newer. A default would let a future caller forget the keyword and silently
    get ``sha256=None`` with no error and no log, which is exactly the contract
    this parameter exists to carry.

    The cache lock is held across the network fetch on purpose, and the trade is
    bounded rather than hidden: a miss does up to two sequential GETs (the
    release, then ``SHA256SUMS.txt``), each capped by ``REQUEST_TIMEOUT_SECONDS``,
    so a concurrent reader waits at most ~10 s for the first fetcher instead of
    performing its own. Holding the lock is what keeps a burst of screen visits
    to a single upstream request against GitHub's 60-per-hour unauthenticated
    limit, and it is why no reader can see a timestamp from one read next to the
    info from another. The alternative -- fetch *outside* the lock and merge the
    waiters onto the in-flight result (a future/condition handed to each waiter)
    -- would shorten that stall but needs a second synchronization primitive and
    its own edge cases (a fetcher that times out or is cancelled must still wake
    everyone waiting on it). For a settings screen that touches this at most once
    per ``CACHE_TTL_SECONDS``, the simpler lock is worth the bounded stall, so
    the behaviour stays.
    """
    # NOTE: `_fetch` runs while `_cache_lock` is held, so the up-to-two GETs it
    # performs (bounded by REQUEST_TIMEOUT_SECONDS each) serialise concurrent
    # callers. See the docstring for why this trade is kept.
    global _cache

    current = time.monotonic() if now is None else now
    with _cache_lock:
        if _cache is not None and current - _cache[0] < CACHE_TTL_SECONDS:
            return _cache[1]
        info = _fetch(transport, running_version)
        _cache = (current, info)
        return info


def _fetch(
    transport: httpx.BaseTransport | None, running_version: str
) -> ReleaseInfo | None:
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
            # The digest is a second GET, so it is read only when the notice
            # could actually appear: a non-update costs one request, not two.
            sha256 = None
            if is_newer(version, running_version):
                sha256 = _read_digest(client, payload)
            return ReleaseInfo(
                version=version,
                release_url=release_url,
                sha256=sha256,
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
    """GitHub's ``html_url``, but only when it is an ``https`` URL.

    The banner renders this value as a link, so a non-``https`` scheme (or a
    relative URL) is dropped here rather than trusted downstream.
    """
    if not isinstance(payload, dict):
        return None
    url = payload.get("html_url")
    if not isinstance(url, str):
        return None
    candidate = url.strip()
    if not _is_https_url(candidate):
        return None
    return candidate


def _is_https_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    return parsed.scheme == "https" and bool(parsed.netloc)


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

    The file is the GNU coreutils format: ``<hex>  <filename>``. The filename
    is everything after the separator, so it may contain spaces; a line that
    does not parse is skipped rather than guessed at.
    """
    for line in text.splitlines():
        match = _DIGEST_LINE.match(line.strip())
        if match is None:
            continue
        digest, filename = match.group(1), match.group(2)
        if filename.endswith(_WINDOWS_ZIP_SUFFIX):
            return digest.lower()
    return None
