"""Unit tests for the GitHub-Release reader (F8/T4, S2/S3).

The service answers one question -- "is there a published release newer than the
version running?" -- and must never let a network problem reach the screen: a
timeout, a 404 (no release yet), a garbage body or a malformed tag all mean "no
notice". Every test drives it through an ``httpx.MockTransport``, so no test
touches the network.

The version comparison is the part that cannot be a string compare: ``0.10.0``
is newer than ``0.9.0``, and the release tag carries a ``v`` prefix that must
not defeat the comparison.
"""

from __future__ import annotations

import math
import re
import threading
from pathlib import Path

import httpx
import pytest

from server.services import releases
from server.services.releases import (
    ReleaseInfo,
    is_newer,
    latest_release,
    parse_version,
)

REPO = "Dandlrt09/Datara-2"
LATEST_URL = f"https://api.github.com/repos/{REPO}/releases/latest"
SUMS_URL = "https://example.test/SHA256SUMS.txt"
DIGEST = "a" * 64
ZIP_NAME = "datara-0.2.0-windows-x64.zip"
REPO_ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def _clear_cache():
    releases.clear_cache()
    yield
    releases.clear_cache()


def _release_payload(
    *, tag: str = "v0.2.0", with_sums: bool = True
) -> dict[str, object]:
    assets: list[dict[str, str]] = []
    if with_sums:
        assets.append({"name": "SHA256SUMS.txt", "browser_download_url": SUMS_URL})
    return {
        "tag_name": tag,
        "html_url": f"https://github.com/{REPO}/releases/tag/{tag}",
        "assets": assets,
    }


def _sums_body(zip_name: str = ZIP_NAME) -> str:
    return f"{DIGEST}  {zip_name}\n"


class TestVersionComparison:
    def test_minor_double_digit_beats_single_digit(self):
        # The whole reason this is not a string compare.
        assert is_newer("0.10.0", "0.9.0") is True

    def test_equal_is_not_newer(self):
        assert is_newer("0.9.0", "0.9.0") is False

    def test_older_is_not_newer(self):
        assert is_newer("0.1.0", "0.9.0") is False

    def test_tag_prefix_does_not_defeat_the_comparison(self):
        assert is_newer("v0.10.0", "v0.9.0") is True

    def test_malformed_versions_are_never_newer(self):
        assert is_newer("banana", "0.9.0") is False
        assert is_newer("0.9.0", "banana") is False
        assert is_newer("1.0", "0.9.0") is False
        assert is_newer("", "0.9.0") is False

    def test_parse_version_normalises(self):
        assert parse_version("v1.2.3") == (1, 2, 3)
        assert parse_version(" 1.2.3 ") == (1, 2, 3)

    def test_parse_version_rejects_suffixes_and_short_forms(self):
        assert parse_version("1.2.3-rc1") is None
        assert parse_version("1.2") is None
        assert parse_version("1.2.3.4") is None


class TestLatestRelease:
    def test_reads_version_link_and_digest(self):
        def handler(request: httpx.Request) -> httpx.Response:
            if str(request.url) == LATEST_URL:
                return httpx.Response(200, json=_release_payload())
            if str(request.url) == SUMS_URL:
                return httpx.Response(200, text=_sums_body())
            return httpx.Response(404)

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info == ReleaseInfo(
            version="0.2.0",
            release_url=f"https://github.com/{REPO}/releases/tag/v0.2.0",
            sha256=DIGEST,
        )

    def test_sends_a_user_agent(self):
        # GitHub refuses a request without one.
        seen: dict[str, str | None] = {}

        def handler(request: httpx.Request) -> httpx.Response:
            seen["ua"] = request.headers.get("user-agent")
            return httpx.Response(200, json=_release_payload(with_sums=False))

        latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert seen["ua"]

    def test_normalises_the_tag_to_the_plain_version(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json=_release_payload(tag="v1.10.2", with_sums=False))

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.version == "1.10.2"

    def test_running_version_is_a_required_keyword(self):
        # The digest is read only when the release is newer, so the caller has
        # to say which version is running. Omitting it must be a TypeError, not
        # a silent sha256=None with no error and no log.
        with pytest.raises(TypeError):
            latest_release(  # type: ignore[call-arg]
                transport=httpx.MockTransport(lambda request: httpx.Response(200)),
                now=0.0,
            )


class TestFailSoft:
    def test_timeout_returns_none(self):
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectTimeout("boom")

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )

    def test_connection_error_returns_none(self):
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("no route")

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )

    def test_404_returns_none(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(404, json={"message": "Not Found"})

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )

    def test_garbage_body_returns_none(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, text="<html>not json</html>")

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )

    def test_missing_tag_returns_none(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"html_url": "https://example.test"})

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )

    def test_missing_html_url_returns_none(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"tag_name": "v0.2.0"})

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )


class TestDigestIsOptional:
    def test_no_sums_asset_still_reports_the_release(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json=_release_payload(with_sums=False))

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.version == "0.2.0"
        assert info.sha256 is None

    def test_sums_asset_unreachable_still_reports_the_release(self):
        def handler(request: httpx.Request) -> httpx.Response:
            if str(request.url) == LATEST_URL:
                return httpx.Response(200, json=_release_payload())
            return httpx.Response(500)

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.version == "0.2.0"
        assert info.sha256 is None

    def test_sums_without_a_windows_zip_line_has_no_digest(self):
        def handler(request: httpx.Request) -> httpx.Response:
            if str(request.url) == LATEST_URL:
                return httpx.Response(200, json=_release_payload())
            return httpx.Response(
                200, text=f"{DIGEST}  datara-0.2.0-linux-x64.tar.gz\n"
            )

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.sha256 is None


class TestCache:
    def test_second_read_within_the_ttl_does_not_refetch(self):
        calls = {"n": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            calls["n"] += 1
            return httpx.Response(200, json=_release_payload(with_sums=False))

        transport = httpx.MockTransport(handler)
        first = latest_release(
            transport=transport, now=0.0, running_version="0.1.0"
        )
        second = latest_release(
            transport=transport,
            now=releases.CACHE_TTL_SECONDS - 1.0,
            running_version="0.1.0",
        )

        assert first == second
        assert calls["n"] == 1

    def test_read_after_the_ttl_refetches(self):
        calls = {"n": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            calls["n"] += 1
            return httpx.Response(200, json=_release_payload(with_sums=False))

        transport = httpx.MockTransport(handler)
        latest_release(transport=transport, now=0.0, running_version="0.1.0")
        latest_release(
            transport=transport,
            now=releases.CACHE_TTL_SECONDS + 1.0,
            running_version="0.1.0",
        )

        assert calls["n"] == 2

    def test_a_failed_read_is_cached_too(self):
        # A 404 must not be retried on every screen visit: the unauthenticated
        # GitHub limit is 60 requests/hour per IP.
        calls = {"n": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            calls["n"] += 1
            return httpx.Response(404)

        transport = httpx.MockTransport(handler)
        assert (
            latest_release(transport=transport, now=0.0, running_version="0.1.0")
            is None
        )
        assert (
            latest_release(transport=transport, now=1.0, running_version="0.1.0")
            is None
        )
        assert calls["n"] == 1


class TestCacheConcurrency:
    """The cache is shared across FastAPI's threadpool, so it must be guarded."""

    def test_a_concurrent_miss_fetches_once_and_readers_agree(self):
        hits = {"n": 0}
        hits_lock = threading.Lock()
        start = threading.Barrier(2, timeout=5.0)
        # Without the lock both threads reach the handler and wait here; with it
        # only one ever does, so the barrier times out for that one.
        both_in_handler = threading.Barrier(2, timeout=0.5)

        def handler(request: httpx.Request) -> httpx.Response:
            with hits_lock:
                hits["n"] += 1
            try:
                both_in_handler.wait()
            except threading.BrokenBarrierError:
                pass
            return httpx.Response(200, json=_release_payload(with_sums=False))

        transport = httpx.MockTransport(handler)
        results: list[ReleaseInfo | None] = []
        results_lock = threading.Lock()

        def read() -> None:
            start.wait()
            info = latest_release(
                transport=transport, now=0.0, running_version="0.1.0"
            )
            with results_lock:
                results.append(info)

        threads = [threading.Thread(target=read) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        assert hits["n"] == 1
        assert len(results) == 2
        assert results[0] is not None
        assert results[0] == results[1]


class TestDigestParsing:
    def test_filename_with_spaces_still_yields_the_digest(self):
        spaced = "datara 0.2.0-windows-x64.zip"

        def handler(request: httpx.Request) -> httpx.Response:
            if str(request.url) == LATEST_URL:
                return httpx.Response(200, json=_release_payload())
            return httpx.Response(200, text=f"{DIGEST}  {spaced}\n")

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.sha256 == DIGEST

    def test_malformed_lines_yield_none(self):
        malformed = "\n".join(
            [
                "not-a-digest  datara-0.2.0-windows-x64.zip",
                f"{DIGEST}  datara-0.2.0-linux-x64.tar.gz",
                DIGEST,
                f"{DIGEST[:63]}  datara-0.2.0-windows-x64.zip",
            ]
        )

        def handler(request: httpx.Request) -> httpx.Response:
            if str(request.url) == LATEST_URL:
                return httpx.Response(200, json=_release_payload())
            return httpx.Response(200, text=malformed + "\n")

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.sha256 is None


class TestReleaseUrlIsHttps:
    def test_a_non_https_url_is_dropped(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "tag_name": "v0.2.0",
                    "html_url": "http://github.com/example/releases/tag/v0.2.0",
                    "assets": [],
                },
            )

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )

    def test_a_javascript_url_is_dropped(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "tag_name": "v0.2.0",
                    "html_url": "javascript:alert(1)",
                    "assets": [],
                },
            )

        assert (
            latest_release(
                transport=httpx.MockTransport(handler),
                now=0.0,
                running_version="0.1.0",
            )
            is None
        )

    def test_an_https_url_is_kept(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json=_release_payload(with_sums=False))

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.release_url.startswith("https://")


class TestDigestIsReadOnlyWhenNewer:
    def test_no_digest_request_when_the_release_is_not_newer(self):
        requested: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            requested.append(str(request.url))
            if str(request.url) == LATEST_URL:
                return httpx.Response(200, json=_release_payload(tag="v0.1.0"))
            return httpx.Response(200, text=_sums_body())

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.9.0",
        )

        assert info is not None
        assert info.sha256 is None
        assert requested == [LATEST_URL]

    def test_digest_is_requested_when_the_release_is_newer(self):
        requested: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            requested.append(str(request.url))
            if str(request.url) == LATEST_URL:
                return httpx.Response(200, json=_release_payload(tag="v0.2.0"))
            return httpx.Response(200, text=_sums_body())

        info = latest_release(
            transport=httpx.MockTransport(handler),
            now=0.0,
            running_version="0.1.0",
        )

        assert info is not None
        assert info.sha256 == DIGEST
        assert requested == [LATEST_URL, SUMS_URL]


class TestClientStaleTimeOutlastsTheServerTtl:
    def test_client_stale_time_is_strictly_longer_than_the_server_ttl(self):
        client_source = REPO_ROOT / "web/src/queries/useLatestRelease.ts"
        if not client_source.is_file():
            # The Python suite must not require the web tree: a checkout without
            # it is a valid environment (no Node, backend-only), and erroring
            # here would look like a real failure instead of a skipped check.
            pytest.skip(
                "web/src/queries/useLatestRelease.ts is absent: this checkout "
                "has no web tree, so the client staleTime constant cannot be read"
            )
        source = client_source.read_text(encoding="utf-8")
        match = re.search(
            r"LATEST_RELEASE_STALE_TIME_MS\s*=\s*([0-9*\s]+);", source
        )
        assert match is not None, "the client staleTime constant was not found"
        factors = [int(number) for number in re.findall(r"\d+", match.group(1))]
        stale_time_ms = math.prod(factors)
        assert stale_time_ms > releases.CACHE_TTL_SECONDS * 1000
