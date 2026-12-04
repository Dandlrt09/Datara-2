"""Integration tests for the update-check endpoint (F8/T4, S2/S3).

The endpoint is what the settings screen calls: it answers with the latest
published version, its release URL and (when available) the Windows zip digest,
plus whether that version is newer than the one running. The service is
monkeypatched here; the fetch path itself is covered in
``tests/unit/test_releases_service.py`` with a fake transport.
"""

from __future__ import annotations

from functools import partial

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api.routers import releases as releases_router
from server.services import releases
from server.services.releases import ReleaseInfo
from server.version import APP_VERSION

REPO = "Dandlrt09/Datara-2"
DIGEST = "b" * 64


def _newer_than_running() -> str:
    """One patch above the running version.

    The fixtures that announce a newer release have to stay newer than
    ``APP_VERSION`` for as long as this file exists. A hardcoded literal stops
    being newer the day the app version catches up with it — which is what
    failed the first 0.2.0 release run — so it is derived instead.
    """
    major, minor, patch = (int(part) for part in APP_VERSION.split("."))
    return f"{major}.{minor}.{patch + 1}"


NEWER_VERSION = _newer_than_running()
RELEASE_URL = f"https://github.com/{REPO}/releases/tag/v{NEWER_VERSION}"


@pytest.fixture
def client():
    application = FastAPI()
    application.include_router(releases_router.router)
    return TestClient(application)


@pytest.fixture(autouse=True)
def _clear_cache():
    releases.clear_cache()
    yield
    releases.clear_cache()


class TestLatestReleaseEndpoint:
    def test_no_release_means_no_notice(self, client, monkeypatch):
        monkeypatch.setattr(releases_router, "latest_release", lambda **_: None)

        response = client.get("/api/releases/latest")

        assert response.status_code == 200
        assert response.json() == {
            "latest_version": None,
            "release_url": None,
            "sha256": None,
            "update_available": False,
        }

    def test_a_newer_release_is_announced(self, client, monkeypatch):
        info = ReleaseInfo(
            version=NEWER_VERSION, release_url=RELEASE_URL, sha256=DIGEST
        )
        monkeypatch.setattr(releases_router, "latest_release", lambda **_: info)

        response = client.get("/api/releases/latest")

        assert response.status_code == 200
        assert response.json() == {
            "latest_version": NEWER_VERSION,
            "release_url": RELEASE_URL,
            "sha256": DIGEST,
            "update_available": True,
        }

    def test_the_running_version_is_never_an_update(self, client, monkeypatch):
        info = ReleaseInfo(version=APP_VERSION, release_url=RELEASE_URL, sha256=None)
        monkeypatch.setattr(releases_router, "latest_release", lambda **_: info)

        assert client.get("/api/releases/latest").json()["update_available"] is False

    def test_an_older_release_is_not_an_update(self, client, monkeypatch):
        info = ReleaseInfo(version="0.0.1", release_url=RELEASE_URL, sha256=None)
        monkeypatch.setattr(releases_router, "latest_release", lambda **_: info)

        assert client.get("/api/releases/latest").json()["update_available"] is False

    def test_a_release_without_a_digest_still_answers(self, client, monkeypatch):
        info = ReleaseInfo(
            version=NEWER_VERSION, release_url=RELEASE_URL, sha256=None
        )
        monkeypatch.setattr(releases_router, "latest_release", lambda **_: info)

        body = client.get("/api/releases/latest").json()

        assert body["latest_version"] == NEWER_VERSION
        assert body["sha256"] is None
        assert body["update_available"] is True

    def test_the_route_reads_the_release_through_the_service(self, client, monkeypatch):
        """Exercises the real router + real service with a fake transport, so the
        wiring between them (and the APP_VERSION comparison) is covered too."""

        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "tag_name": "v9.9.9",
                    "html_url": f"https://github.com/{REPO}/releases/tag/v9.9.9",
                    "assets": [],
                },
            )

        monkeypatch.setattr(
            releases_router,
            "latest_release",
            partial(
                releases.latest_release,
                transport=httpx.MockTransport(handler),
                now=0.0,
            ),
        )

        body = client.get("/api/releases/latest").json()

        assert body == {
            "latest_version": "9.9.9",
            "release_url": f"https://github.com/{REPO}/releases/tag/v9.9.9",
            "sha256": None,
            "update_available": True,
        }

    def test_a_non_https_release_url_never_reaches_the_client(
        self, client, monkeypatch
    ):
        """The service drops a non-https ``html_url``; the endpoint then answers
        "no notice" instead of forwarding a link the banner would refuse."""

        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "tag_name": "v9.9.9",
                    "html_url": "http://github.com/example/releases/tag/v9.9.9",
                    "assets": [],
                },
            )

        monkeypatch.setattr(
            releases_router,
            "latest_release",
            partial(
                releases.latest_release,
                transport=httpx.MockTransport(handler),
                now=0.0,
            ),
        )

        body = client.get("/api/releases/latest").json()

        assert body["release_url"] is None
        assert body["update_available"] is False
