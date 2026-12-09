"""Integration tests for the exposed per-file upload limit (T3, spec S3).

Contract under test: GET /api/settings carries the *resolved* per-file upload
limit, read from the environment on every request, so the Archivos size bar can
measure a file against the limit the server will actually enforce. The field is
additive: nothing else in the response changes.

Why it matters: the limit exists today (`server/limits.py:18`,
`DATARA_MAX_UPLOAD_BYTES`, 100 MB default) and is configurable per environment,
but it never reached the client — a bar drawn against a hardcoded 100 MB would
lie the moment an operator changes the variable.
"""

import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api import store as api_store
from server.api.routers.auth import router as auth_router
from server.api.routers.settings import router as settings_router
from server.limits import DEFAULT_MAX_UPLOAD_BYTES
from server.services.sqlite_store import SqliteStore
from tests.test_helpers import apply_all_migrations, register_verified


@pytest.fixture
def app():
    application = FastAPI()
    application.include_router(auth_router)
    application.include_router(settings_router)

    s = SqliteStore(db_path=":memory:")

    async def _setup():
        await s.connect()
        await apply_all_migrations(s)

    asyncio.run(_setup())
    api_store._store = s

    yield application

    asyncio.run(s.close())
    api_store._store = None


@pytest.fixture
def client(app):
    return TestClient(app)


@pytest.fixture
def auth_client(client):
    return register_verified(client, "alice@example.com").headers["set-cookie"]


class TestUploadLimitExposed:
    def test_get_reports_the_default_per_file_limit(
        self, client, auth_client, monkeypatch
    ):
        """No operator override → the client learns the shipped default."""
        monkeypatch.delenv("DATARA_MAX_UPLOAD_BYTES", raising=False)
        data = client.get("/api/settings", headers={"Cookie": auth_client}).json()
        assert data["max_upload_bytes"] == DEFAULT_MAX_UPLOAD_BYTES

    def test_get_follows_the_environment_on_every_request(
        self, client, auth_client, monkeypatch
    ):
        """An operator override reaches the client, so the bar cannot lie."""
        monkeypatch.setenv("DATARA_MAX_UPLOAD_BYTES", "1048576")
        data = client.get("/api/settings", headers={"Cookie": auth_client}).json()
        assert data["max_upload_bytes"] == 1_048_576

    def test_the_new_field_is_additive(self, client, auth_client):
        """The rest of the settings contract is untouched."""
        data = client.get("/api/settings", headers={"Cookie": auth_client}).json()
        for field in (
            "user_id",
            "has_api_key",
            "allowed_models",
            "number_format",
            "date_format",
            "currency_symbol",
            "open_behavior",
        ):
            assert field in data, field
