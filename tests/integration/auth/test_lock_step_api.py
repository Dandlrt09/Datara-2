"""Integration tests for the lock step on the onboarding path (F1 / T3, S3, D1; S4).

The step is wizard navigation state: ``GET /api/auth/local-profile`` reports
``lock_step_pending`` for a fresh local profile, and turning the lock on answers
it. The "Ahora no" path is gone (S4): the wall no longer offers to postpone, so
the route that recorded the decline was removed with it. The rule that replaced
that behaviour -- a profile whose ``lock_step_answered`` flag is set and has no
password still hits the wall -- is proven by
``tests/integration/test_lock_gate.py::TestTheGuardLooksAtThePassword`` and is
deliberately not duplicated here.

Every surviving route stays mode gated: outside local mode the answer is 403.
"""

import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api.routers.auth import router as auth_router
from server.services.sqlite_store import SqliteStore
from tests.test_helpers import apply_all_migrations

PASSWORD = "correct horse battery"
MODE_DETAIL = "Local profile is only available in local mode"


@pytest.fixture
def store():
    """A fresh in-memory store injected into ``server.api.store._store``."""
    from server.api import store as api_store  # noqa: PLC0415

    s = SqliteStore(db_path=":memory:")

    async def _setup():
        await s.connect()
        await apply_all_migrations(s)

    asyncio.run(_setup())
    api_store._store = s

    yield s

    asyncio.run(s.close())
    api_store._store = None


@pytest.fixture
def app(store):
    """Create a minimal FastAPI app with the auth router wired up."""
    application = FastAPI()
    application.include_router(auth_router)
    return application


@pytest.fixture
def client(app):
    return TestClient(app)


def _create_local(client, monkeypatch, name: str = "Ana") -> None:
    """Create the profile in local mode, leaving the client's session cookie set."""
    monkeypatch.setenv("DATARA_MODE", "local")
    created = client.post("/api/auth/local-profile", json={"name": name})
    assert created.status_code == 201


def _lock(client, password: str = PASSWORD):
    """Turn the lock on with the client's current session cookie."""
    return client.post("/api/auth/local-profile/lock", json={"password": password})


def _status(client):
    return client.get("/api/auth/local-profile")


def _step_answered(store: SqliteStore) -> int | None:
    """Read the persisted answer straight from the row.

    This is the one place a test looks under the public interface, and only to
    prove that the answer was actually persisted (the API is the contract).
    """

    async def _fetch():
        rows = await store.conn.execute_fetchall(
            "SELECT lock_step_answered FROM users WHERE kind = 'local'"
        )
        return rows[0][0] if rows else None

    return asyncio.run(_fetch())


class TestPending:
    def test_a_fresh_local_profile_has_the_step_pending(
        self, client, store, monkeypatch
    ):
        _create_local(client, monkeypatch)

        resp = _status(client)

        assert resp.status_code == 200
        assert resp.json()["lock_step_pending"] is True
        # Nothing answered yet: the column still reads the default.
        assert _step_answered(store) == 0

    def test_turning_the_lock_on_answers_the_step(self, client, store, monkeypatch):
        _create_local(client, monkeypatch)
        assert _status(client).json()["lock_step_pending"] is True

        locked = _lock(client)
        assert locked.status_code == 200

        after = _status(client)
        assert after.status_code == 200
        assert after.json()["locked"] is True
        assert after.json()["lock_step_pending"] is False
        # The lock route is an answer, so the persisted flag is set too.
        assert _step_answered(store) == 1


class TestModeGate:
    def test_the_status_is_still_refused_in_hosted_mode(self, client, monkeypatch):
        monkeypatch.setenv("DATARA_MODE", "hosted")

        resp = _status(client)

        assert resp.status_code == 403
        assert resp.json()["detail"] == MODE_DETAIL
