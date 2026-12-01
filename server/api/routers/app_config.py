"""App-config router: the deployment mode and the running version (F1/T1, F8/T1).

UNAUTHENTICATED on purpose: the frontend needs the mode to decide which
screens exist (the email screens are hidden in ``local`` mode) before any
session can exist, and the version to compare against the latest published
release. It exposes those two and nothing else.
"""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from server.app_mode import Mode, get_mode
from server.version import APP_VERSION

router = APIRouter(prefix="/api/app-config", tags=["app-config"])


class AppConfig(BaseModel):
    mode: Mode
    version: str


@router.get("", response_model=AppConfig)
def read_app_config() -> AppConfig:
    return AppConfig(mode=get_mode(), version=APP_VERSION)
