"""Integration tests for the additive GET /api/files/groups endpoint.

The Files screen groups files by chat session; this endpoint returns one
header per session (exact ``file_count``, activity-recency ordering). It is
purely additive: ``GET /api/files`` keeps its flat, cursor-paginated contract
for the AppShell wizard consumer.
"""

from __future__ import annotations

import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api.routers import auth as auth_router
from server.api.routers import files as files_router
from server.api.routers import sessions as sessions_router
from server.services.sqlite_store import SqliteStore
from tests.test_helpers import apply_all_migrations, register_verified


@pytest.fixture
def app(tmp_path, monkeypatch):
    from server.api import store as api_store  # noqa: PLC0415

    application = FastAPI()
    application.include_router(auth_router.router)
    application.include_router(sessions_router.router)
    application.include_router(files_router.router)

    # Isolation: uploads must land in a per-test tmp dir, never the real
    # server/uploads/ used by the live server.
    monkeypatch.setattr(files_router, "UPLOADS_DIR", tmp_path / "uploads")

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
    """Register a verified user and return a client with a valid session cookie."""
    cookie = register_verified(client, "test@example.com").headers["set-cookie"]
    client.headers["Cookie"] = cookie
    return client


@pytest.fixture
def second_user_cookie(client):
    """Register a verified second user and return its session cookie string."""
    return register_verified(client, "b@example.com").headers["set-cookie"]


@pytest.fixture
def store():
    from server.api import store as api_store  # noqa: PLC0415

    return api_store._store


@pytest.fixture
def user_id(auth_client):
    """The authenticated user's id (for direct store seeding)."""
    resp = auth_client.get("/api/auth/me")
    assert resp.status_code == 200
    return resp.json()["id"]


def _create_session(client, title):
    resp = client.post("/api/sessions", json={"title": title})
    assert resp.status_code == 201
    return resp.json()["id"]


def _seed_files(store, user_id, session_id, count, prefix="seed"):
    """Insert *count* file rows directly and return their ids (ascending).

    Groups only read the files JOIN, so a direct store write is the honest
    fixture (no parse/profiling under test here).
    """

    async def _run():
        ids: list[int] = []
        for i in range(count):
            row = await store.create_file_with_profile(
                user_id=user_id,
                chat_session=session_id,
                filename=f"{prefix}{i}.csv",
                storage_path=f"/tmp/{prefix}{i}.csv",
                size_bytes=10,
                format_val="csv",
                schema_json="{}",
                stats_json="{}",
                sample_json="[]",
            )
            ids.append(row["id"])
        return ids

    return asyncio.run(_run())


def _set_session_updated_at(store, session_id, value):
    """Pin a session's ``updated_at`` so ordering is deterministic.

    The app's own bump (``update_chat_session_timestamp``) uses
    ``datetime('now')``, i.e. whole seconds; a fixture that needs two
    distinct timestamps must write them explicitly.
    """

    async def _run():
        await store.conn.execute(
            "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
            (value, session_id),
        )
        await store.conn.commit()

    asyncio.run(_run())


class TestFileGroups:
    """Tests for GET /api/files/groups (per-session group headers)."""

    def test_groups_are_ordered_by_recent_activity(
        self, auth_client, store, user_id
    ):
        """Ordering is updated_at DESC with id DESC as the deterministic tie-break."""
        first = _create_session(auth_client, "First session")
        second = _create_session(auth_client, "Second session")
        _seed_files(store, user_id, first, 1, prefix="first")
        _seed_files(store, user_id, second, 1, prefix="second")

        # Equal timestamps: order must be id DESC, not insertion order.
        _set_session_updated_at(store, first, "2026-01-01 00:00:00")
        _set_session_updated_at(store, second, "2026-01-01 00:00:00")
        resp = auth_client.get("/api/files/groups")
        assert resp.status_code == 200
        groups = resp.json()
        assert [g["session_id"] for g in groups] == sorted(
            [first, second], reverse=True
        )

        # Bump the older session: it now leads with its newer activity.
        _set_session_updated_at(store, first, "2026-01-01 00:00:01")
        resp = auth_client.get("/api/files/groups")
        assert resp.status_code == 200
        groups = resp.json()
        assert [g["session_id"] for g in groups] == [first, second]
        assert [g["updated_at"] for g in groups] == [
            "2026-01-01 00:00:01",
            "2026-01-01 00:00:00",
        ]
        assert [g["session_title"] for g in groups] == [
            "First session",
            "Second session",
        ]

    def test_only_sessions_with_files_appear(
        self, auth_client, store, user_id
    ):
        """A session with zero files must not produce a group."""
        with_file = _create_session(auth_client, "Has a file")
        empty = _create_session(auth_client, "No files")
        _seed_files(store, user_id, with_file, 1)

        resp = auth_client.get("/api/files/groups")
        assert resp.status_code == 200
        session_ids = [g["session_id"] for g in resp.json()]
        assert session_ids == [with_file]
        assert empty not in session_ids

    def test_file_count_is_exact(self, auth_client, store, user_id):
        """file_count is COUNT(*), not a page size and not capped."""
        session = _create_session(auth_client, "Many files")
        # Above the flat list's default page size (50) so a cap would show.
        seeded = _seed_files(store, user_id, session, 55)

        resp = auth_client.get("/api/files/groups")
        assert resp.status_code == 200
        groups = resp.json()
        assert len(groups) == 1
        assert groups[0]["session_id"] == session
        assert groups[0]["file_count"] == len(seeded) == 55

    def test_groups_never_leak_another_users_sessions(
        self, auth_client, client, second_user_cookie, store, user_id
    ):
        """Each user sees only their own session group and its count."""
        b_user = client.get(
            "/api/auth/me", headers={"Cookie": second_user_cookie}
        ).json()
        resp = client.post(
            "/api/sessions",
            json={"title": "B session"},
            headers={"Cookie": second_user_cookie},
        )
        assert resp.status_code == 201
        b_session = resp.json()["id"]

        a_session = _create_session(auth_client, "A session")
        _seed_files(store, user_id, a_session, 2, prefix="a")
        _seed_files(store, b_user["id"], b_session, 3, prefix="b")

        a_groups = auth_client.get("/api/files/groups").json()
        assert [(g["session_id"], g["file_count"]) for g in a_groups] == [
            (a_session, 2)
        ]

        b_groups = client.get(
            "/api/files/groups", headers={"Cookie": second_user_cookie}
        ).json()
        assert [(g["session_id"], g["file_count"]) for g in b_groups] == [
            (b_session, 3)
        ]

    def test_requires_authentication(self, client):
        """No cookie → 401."""
        resp = client.get("/api/files/groups")
        assert resp.status_code == 401
