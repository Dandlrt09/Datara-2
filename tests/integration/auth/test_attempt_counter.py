"""Integration tests for the local lock attempt counter (S5).

The rescue key and the profile-open password sit behind the persistent attempt
limiter login already uses. Every failed verification is recorded, the 401
answers how many attempts are already inside the window, the unauthenticated
status read tells the wall how many attempts are used before the analyst
types, and the attempt after the fifth is refused with 429 until the window
drains. A successful verification clears the counter.

Everything is observed through the public API: the status codes, the exact
bodies, and the stored hashes (only to prove a refusal changed nothing).
"""

import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api.routers.auth import router as auth_router
from server.services.sqlite_store import SqliteStore
from tests.test_helpers import apply_all_migrations

PASSWORD = "correct horse battery"
NEW_PASSWORD = "a brand new password"
WRONG = "not the right secret"
MAX_ATTEMPTS = 5
WINDOW_SECONDS = 15 * 60
RESCUE_MESSAGE = "La clave de rescate no es válida."
PASSWORD_MESSAGE = "La contraseña no es correcta."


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


def _create_local(client, monkeypatch) -> None:
    monkeypatch.setenv("DATARA_MODE", "local")
    created = client.post("/api/auth/local-profile", json={"name": "Ana"})
    assert created.status_code == 201


def _lock(client) -> str:
    """Turn the lock on with the client's current session cookie."""
    resp = client.post("/api/auth/local-profile/lock", json={"password": PASSWORD})
    assert resp.status_code == 200
    return resp.json()["rescue_key"]


def _rescue(client, key: str):
    return client.post(
        "/api/auth/local-profile/rescue",
        json={"rescue_key": key, "new_password": NEW_PASSWORD},
    )


def _open(client, password: str):
    return client.post("/api/auth/local-profile/open", json={"password": password})


def _other_caller(app, ip: str) -> TestClient:
    """A second caller reaching the API from a different source address."""
    return TestClient(app, client=(ip, 50000))


def _status(client):
    return client.get("/api/auth/local-profile")


def _local_row(store: SqliteStore) -> dict | None:
    """The stored lock columns, only to prove a refusal changed nothing."""

    async def _fetch():
        rows = await store.conn.execute_fetchall(
            "SELECT id, password_hash, local_rescue_hash FROM users "
            "WHERE kind = 'local'"
        )
        return dict(rows[0]) if rows else None

    return asyncio.run(_fetch())


def _rescue_detail(used: int) -> dict:
    return {
        "code": "invalid_rescue_key",
        "message": RESCUE_MESSAGE,
        "attempts_used": used,
        "attempts_remaining": MAX_ATTEMPTS - used,
        "max_attempts": MAX_ATTEMPTS,
        "window_seconds": WINDOW_SECONDS,
    }


def _password_detail(used: int) -> dict:
    return {
        "code": "invalid_password",
        "message": PASSWORD_MESSAGE,
        "attempts_used": used,
        "attempts_remaining": MAX_ATTEMPTS - used,
        "max_attempts": MAX_ATTEMPTS,
        "window_seconds": WINDOW_SECONDS,
    }


def _rescue_attempts(used: int) -> dict:
    return {
        "used": used,
        "max_attempts": MAX_ATTEMPTS,
        "window_seconds": WINDOW_SECONDS,
    }


class TestRescueAttemptCounter:
    """``POST /local-profile/rescue`` records every failed key verification."""

    def _locked(self, client, monkeypatch) -> str:
        _create_local(client, monkeypatch)
        rescue_key = _lock(client)
        client.cookies.clear()
        return rescue_key

    def test_each_wrong_key_increments_the_counter_in_body_and_status(
        self, client, store, monkeypatch
    ):
        self._locked(client, monkeypatch)

        for used in range(1, 4):
            resp = _rescue(client, WRONG)

            assert resp.status_code == 401
            assert resp.json() == {"detail": _rescue_detail(used)}

            status = _status(client)
            assert status.status_code == 200
            assert status.json()["rescue_attempts"] == _rescue_attempts(used)

    def test_an_unlocked_profile_answers_the_same_401_shape(
        self, client, store, monkeypatch
    ):
        """No stored hash and a wrong key are indistinguishable (D4)."""
        _create_local(client, monkeypatch)
        client.cookies.clear()

        resp = _rescue(client, WRONG)

        assert resp.status_code == 401
        assert resp.json() == {"detail": _rescue_detail(1)}
        # The absent hash was still a failed verification, so it counted.
        assert _status(client).json()["rescue_attempts"] == _rescue_attempts(1)

    def test_the_attempt_after_the_fifth_is_refused_with_429(
        self, client, store, monkeypatch
    ):
        self._locked(client, monkeypatch)
        before = _local_row(store)

        for used in range(1, MAX_ATTEMPTS + 1):
            resp = _rescue(client, WRONG)
            assert resp.status_code == 401
            assert resp.json()["detail"]["attempts_used"] == used

        assert _status(client).json()["rescue_attempts"] == _rescue_attempts(
            MAX_ATTEMPTS
        )

        refused = _rescue(client, WRONG)

        assert refused.status_code == 429
        assert refused.json()["detail"] == "Too many attempts, try again later"
        assert int(refused.headers["Retry-After"]) >= 1
        # The refused attempt was not compared nor recorded (S5).
        assert _local_row(store) == before
        assert _status(client).json()["rescue_attempts"] == _rescue_attempts(
            MAX_ATTEMPTS
        )

    def test_the_correct_key_is_refused_while_over_the_limit(
        self, client, store, monkeypatch
    ):
        """The brake is enforced BEFORE the key comparison (S5)."""
        rescue_key = self._locked(client, monkeypatch)
        before = _local_row(store)

        for _ in range(MAX_ATTEMPTS):
            assert _rescue(client, WRONG).status_code == 401

        refused = _rescue(client, rescue_key)

        assert refused.status_code == 429
        assert int(refused.headers["Retry-After"]) >= 1
        # Not even the correct key rotated the lock while over the limit.
        assert _local_row(store) == before

    def test_a_correct_key_clears_the_counter(
        self, client, store, monkeypatch
    ):
        rescue_key = self._locked(client, monkeypatch)
        assert _rescue(client, WRONG).status_code == 401
        assert _status(client).json()["rescue_attempts"] == _rescue_attempts(1)

        resp = _rescue(client, rescue_key)

        assert resp.status_code == 200
        assert _status(client).json()["rescue_attempts"] == _rescue_attempts(0)

    def test_a_wrong_key_leaves_the_stored_hashes_untouched(
        self, client, store, monkeypatch
    ):
        self._locked(client, monkeypatch)
        before = _local_row(store)

        assert _rescue(client, WRONG).status_code == 401

        assert _local_row(store) == before


class TestOpenAttemptCounter:
    """``POST /local-profile/open`` records every wrong password."""

    def _locked(self, client, monkeypatch) -> None:
        _create_local(client, monkeypatch)
        _lock(client)
        client.cookies.clear()

    def test_each_wrong_password_increments_the_counter(
        self, client, store, monkeypatch
    ):
        self._locked(client, monkeypatch)

        for used in range(1, 4):
            resp = _open(client, WRONG)

            assert resp.status_code == 401
            assert resp.json() == {"detail": _password_detail(used)}

    def test_the_attempt_after_the_fifth_is_refused_with_429(
        self, client, store, monkeypatch
    ):
        self._locked(client, monkeypatch)
        before = _local_row(store)

        for used in range(1, MAX_ATTEMPTS + 1):
            resp = _open(client, WRONG)
            assert resp.status_code == 401
            assert resp.json()["detail"]["attempts_used"] == used

        refused = _open(client, WRONG)

        assert refused.status_code == 429
        assert refused.json()["detail"] == "Too many attempts, try again later"
        assert int(refused.headers["Retry-After"]) >= 1
        assert refused.headers.get("set-cookie") is None
        assert _local_row(store) == before

    def test_the_right_password_is_refused_while_over_the_limit(
        self, client, store, monkeypatch
    ):
        """The brake is enforced BEFORE the password check (S5)."""
        self._locked(client, monkeypatch)
        before = _local_row(store)

        for _ in range(MAX_ATTEMPTS):
            assert _open(client, WRONG).status_code == 401

        refused = _open(client, PASSWORD)

        assert refused.status_code == 429
        assert int(refused.headers["Retry-After"]) >= 1
        assert refused.headers.get("set-cookie") is None
        assert _local_row(store) == before

    def test_a_wrong_password_leaves_the_stored_hash_untouched(
        self, client, store, monkeypatch
    ):
        self._locked(client, monkeypatch)
        before = _local_row(store)

        resp = _open(client, WRONG)

        assert resp.status_code == 401
        assert resp.headers.get("set-cookie") is None
        assert _local_row(store) == before

    def test_the_right_password_clears_the_counter(
        self, client, store, monkeypatch
    ):
        self._locked(client, monkeypatch)
        assert _open(client, WRONG).status_code == 401
        wrong_once = _open(client, WRONG)
        assert wrong_once.json()["detail"]["attempts_used"] == 2

        assert _open(client, PASSWORD).status_code == 200

        # Cleared: the next wrong password starts over at one.
        resp = _open(client, WRONG)
        assert resp.status_code == 401
        assert resp.json() == {"detail": _password_detail(1)}

    def test_wrong_opens_from_one_caller_do_not_refuse_another_callers_open(
        self, client, app, store, monkeypatch
    ):
        """The brake is keyed by the caller, never by the profile alone (R4-002)."""
        self._locked(client, monkeypatch)
        other = _other_caller(app, "203.0.113.9")

        for _ in range(MAX_ATTEMPTS):
            assert _open(client, WRONG).status_code == 401

        # A third party spent every attempt of its own key, not the owner's.
        opened = _open(other, PASSWORD)

        assert opened.status_code == 200
        assert opened.json()["name"] == "Ana"

    def test_the_401_reports_the_one_key_the_429_refuses(
        self, client, app, store, monkeypatch
    ):
        """The counters describe the enforced key, so the two can never disagree."""
        self._locked(client, monkeypatch)
        other = _other_caller(app, "203.0.113.10")

        for used in range(1, MAX_ATTEMPTS + 1):
            resp = _open(client, WRONG)
            assert resp.status_code == 401
            assert resp.json() == {"detail": _password_detail(used)}

        # Another caller's failure counts against its own key, not this one.
        foreign = _open(other, WRONG)
        assert foreign.status_code == 401
        assert foreign.json() == {"detail": _password_detail(1)}

        # The ceiling the last 401 reported is the one the refusal uses.
        refused = _open(client, WRONG)
        assert refused.status_code == 429
        assert refused.json()["detail"] == "Too many attempts, try again later"
        assert int(refused.headers["Retry-After"]) >= 1

    def test_a_successful_rescue_clears_the_open_brake(
        self, client, store, monkeypatch
    ):
        """A rescued analyst is never handed a poisoned brake (R4-001)."""
        _create_local(client, monkeypatch)
        rescue_key = _lock(client)
        client.cookies.clear()

        for _ in range(MAX_ATTEMPTS):
            assert _open(client, WRONG).status_code == 401
        # The brake is real: the old password is already refused.
        assert _open(client, PASSWORD).status_code == 429

        assert _rescue(client, rescue_key).status_code == 200

        # The rescue rotated the password; the new one must not be refused.
        reopened = _open(client, NEW_PASSWORD)
        assert reopened.status_code == 200
        assert reopened.json()["name"] == "Ana"
