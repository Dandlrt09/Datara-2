"""Releases router: the latest published version, for the update notice (F8/T4).

UNAUTHENTICATED on purpose: it exposes only public GitHub data and the running
version, and it is read by the settings screen next to ``/api/app-config``. The
service behind it fails soft, so this endpoint always answers 200 — a missing or
unreachable release is a valid "no notice", not an error.
"""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from server.services.releases import is_newer, latest_release
from server.version import APP_VERSION

router = APIRouter(prefix="/api/releases", tags=["releases"])


class LatestRelease(BaseModel):
    """The answer the notice needs, and nothing more."""

    latest_version: str | None
    release_url: str | None
    sha256: str | None
    update_available: bool


@router.get("/latest", response_model=LatestRelease)
def read_latest_release() -> LatestRelease:
    """Read the latest published release and compare it with the running version.

    A synchronous route on purpose: ``latest_release`` does blocking network I/O
    with a bounded timeout, so FastAPI runs it in its threadpool instead of
    stalling the event loop.
    """
    info = latest_release(running_version=APP_VERSION)
    if info is None:
        return LatestRelease(
            latest_version=None,
            release_url=None,
            sha256=None,
            update_available=False,
        )
    return LatestRelease(
        latest_version=info.version,
        release_url=info.release_url,
        sha256=info.sha256,
        update_available=is_newer(info.version, APP_VERSION),
    )
