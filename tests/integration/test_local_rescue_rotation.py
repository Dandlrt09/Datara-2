"""Integration tests for rotating the local rescue key with the current password (S2 / T2).

The profile's one-time rescue key could only be minted once, at lock time
(``POST /api/auth/local-profile/lock`` answers 409 afterwards), so a reveal that
was never copied was unrecoverable. ``POST /api/auth/local-profile/rotate-rescue``
gives the legitimate owner -- open session plus current password -- a way to
mint a new key, revealed once, without destroying the profile. The old key stops
working: rotation is the point.

Everything is observed through the public HTTP interface: the status codes, the
exact bodies, and the neighbour routes (``lock``, ``open``, ``rescue``) that
prove the previous key is dead and the new one is live.
"""

import asyncio
import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api.routers.auth import router as auth_router
from server.services.auth_service import (
    generate_raw_token,
    hash_password,
    hash_token,
)
from server.services.sqlite_store import SqliteStore
from tests.test_helpers import apply_all_migrations

PASSWORD = "correct horse battery"
NEW_PASSWORD = "a brand new password"
WRONG = "not the right secret"
MODE_DETAIL = "Local profile is only available in local mode"
PASSWORD_MESSAGE = "La contraseña no es correcta."
ROTATE_URL = "/api/auth/local-profile/rotate-rescue"
MAX_ATTEMPTS = 5
WINDOW_SECONDS = 15 * 60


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


def _lock(client, password: str = PASSWORD) -> str:
    """Turn the lock on with the client's current session cookie; return its key."""
    resp = client.post("/api/auth/local-profile/lock", json={"password": password})
    assert resp.status_code == 200
    return resp.json()["rescue_key"]


def _rotate(client, password: str):
    return client.post(ROTATE_URL, json={"password": password})


def _rescue(client, key: str, new_password: str = NEW_PASSWORD):
    return client.post(
        "/api/auth/local-profile/rescue",
        json={"rescue_key": key, "new_password": new_password},
    )


def _open(client, password: str):
    return client.post("/api/auth/local-profile/open", json={"password": password})


def _local_row(store: SqliteStore) -> dict | None:
    """The stored lock columns, only to prove a rotation replaced the hash."""

    async def _fetch():
        rows = await store.conn.execute_fetchall(
            "SELECT id, password_hash, local_rescue_hash FROM users "
            "WHERE kind = 'local'"
        )
        return dict(rows[0]) if rows else None

    return asyncio.run(_fetch())


def _seed_hosted_session(store: SqliteStore) -> str:
    """Create a hosted account and one session; return its raw cookie token."""
    async def _seed() -> str:
        user = await store.create_user(
            "ana@example.com", hash_password(PASSWORD), name="Ana"
        )
        raw = generate_raw_token()
        await store.create_auth_session(user["id"], hash_token(raw))
        return raw

    return asyncio.run(_seed())


def _password_detail(used: int) -> dict:
    return {
        "code": "invalid_password",
        "message": PASSWORD_MESSAGE,
        "attempts_used": used,
        "attempts_remaining": MAX_ATTEMPTS - used,
        "max_attempts": MAX_ATTEMPTS,
        "window_seconds": WINDOW_SECONDS,
    }


class TestRotation:
    def test_a_correct_rotation_reveals_a_new_key_and_kills_the_old_one(
        self, client, store, monkeypatch
    ):
        _create_local(client, monkeypatch)
        old_key = _lock(client)

        resp = _rotate(client, PASSWORD)

        assert resp.status_code == 200
        assert set(resp.json()) == {"rescue_key"}
        new_key = resp.json()["rescue_key"]
        assert new_key and new_key != old_key

        # The new key exists only as its SHA-256 hash; the raw value is never
        # persisted and the old key is gone from storage.
        row = _local_row(store)
        assert row["local_rescue_hash"] == hash_token(new_key)
        assert old_key not in json.dumps(row)

        # Rotation is the point: the previous key no longer rescues...
        client.cookies.clear()
        reused = _rescue(client, old_key)
        assert reused.status_code == 401
        assert reused.json()["detail"]["code"] == "invalid_rescue_key"

        # ...and the freshly minted one does, rotating again on the way out.
        reclaimed = _rescue(client, new_key)
        assert reclaimed.status_code == 200
        assert reclaimed.json()["rescue_key"] != new_key

    def test_the_rotation_does_not_change_the_password(
        self, client, store, monkeypatch
    ):
        """Rotating the rescue key is not a password change."""
        _create_local(client, monkeypatch)
        _lock(client)

        assert _rotate(client, PASSWORD).status_code == 200

        client.cookies.clear()
        opened = _open(client, PASSWORD)
        assert opened.status_code == 200


class TestAuthentication:
    def test_rotation_without_a_session_is_refused(
        self, client, store, monkeypatch
    ):
        _create_local(client, monkeypatch)
        _lock(client)
        client.cookies.clear()
        before = _local_row(store)

        resp = _rotate(client, PASSWORD)

        assert resp.status_code == 401
        # Nothing was minted and no stored hash moved.
        assert _local_row(store) == before

    def test_a_hosted_session_is_not_found(
        self, client, store, monkeypatch
    ):
        """The route acts on the local profile; a hosted account is not it."""
        _create_local(client, monkeypatch)
        _lock(client)
        client.cookies.clear()
        token = _seed_hosted_session(store)

        resp = client.post(
            ROTATE_URL,
            json={"password": PASSWORD},
            headers={"Cookie": f"session_id={token}"},
        )

        assert resp.status_code == 404
        assert resp.json()["detail"] == "Local profile not found"

    def test_rotation_outside_local_mode_is_forbidden(
        self, client, store, monkeypatch
    ):
        _create_local(client, monkeypatch)
        _lock(client)
        before = _local_row(store)

        monkeypatch.setenv("DATARA_MODE", "hosted")
        resp = _rotate(client, PASSWORD)

        assert resp.status_code == 403
        assert resp.json()["detail"] == MODE_DETAIL
        assert _local_row(store) == before


class TestAttemptCounter:
    def test_a_wrong_password_is_refused_and_reports_the_attempts_left(
        self, client, store, monkeypatch
    ):
        _create_local(client, monkeypatch)
        _lock(client)
        before = _local_row(store)

        resp = _rotate(client, WRONG)

        assert resp.status_code == 401
        assert resp.json() == {"detail": _password_detail(1)}
        # A refused rotation minted nothing and replaced no hash.
        assert _local_row(store) == before

    def test_repeated_wrong_passwords_are_eventually_refused_with_429(
        self, client, store, monkeypatch
    ):
        _create_local(client, monkeypatch)
        _lock(client)
        before = _local_row(store)

        for used in range(1, MAX_ATTEMPTS + 1):
            resp = _rotate(client, WRONG)
            assert resp.status_code == 401
            assert resp.json()["detail"]["attempts_used"] == used

        refused = _rotate(client, WRONG)

        assert refused.status_code == 429
        assert refused.json()["detail"] == "Too many attempts, try again later"
        assert int(refused.headers["Retry-After"]) >= 1
        # The brake runs before the password check: even the right one waits.
        assert _rotate(client, PASSWORD).status_code == 429
        assert _local_row(store) == before

    def test_a_correct_rotation_clears_the_counter(
        self, client, store, monkeypatch
    ):
        _create_local(client, monkeypatch)
        _lock(client)
        assert _rotate(client, WRONG).status_code == 401

        assert _rotate(client, PASSWORD).status_code == 200

        # Cleared: the next wrong password starts over at one.
        resp = _rotate(client, WRONG)
        assert resp.status_code == 401
        assert resp.json() == {"detail": _password_detail(1)}
