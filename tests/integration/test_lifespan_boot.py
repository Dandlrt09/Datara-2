"""Regression: the app must boot through its REAL lifespan on a fresh machine.

Bug history: startup hardcoded the DB path to a repo-local ``data/`` directory,
ignored ``DATARA_DB_PATH``, and never created the parent directory — so the
first ``uvicorn`` boot always failed with ``OperationalError: unable to open
database file``. The integration suite never caught it because ``TestClient``
was used without entering its context manager, which skips the lifespan.

This test enters the lifespan via ``with TestClient(app)`` against a DB path
whose parent directory does not exist yet.
"""

from __future__ import annotations

import sys

from fastapi.testclient import TestClient

from server import db_path
from server.api.main import app
from tests.test_helpers import verify_email


def test_lifespan_boots_and_creates_fresh_db_dir(tmp_path, monkeypatch):
    db_path = tmp_path / "fresh" / "datara.db"  # parent intentionally missing
    monkeypatch.setenv("DATARA_DB_PATH", str(db_path))

    with TestClient(app) as client:
        # App is up: protected endpoint answers 401 without credentials.
        assert client.get("/api/auth/me").status_code == 401

        # Full auth roundtrip through the lifespan-provided store. Register
        # opens no session (D4); the cookie only appears after the address is
        # verified and login succeeds.
        registered = verify_email(client, "boot@datara.local", "boot-test-123")
        assert "set-cookie" not in registered.headers

        login = client.post(
            "/api/auth/login",
            json={"email": "boot@datara.local", "password": "boot-test-123"},
        )
        assert login.status_code == 200
        assert "session_id" in login.headers.get("set-cookie", "")

        assert client.get("/api/auth/me").status_code == 200

    # The DB was created at the env-configured path, parent dir included.
    assert db_path.exists()


def test_lifespan_purges_accounts_past_their_deadline(tmp_path, monkeypatch):
    """A due deletion must actually be purged at boot (T3, S3/S10).

    The grace period is only honest if the sweep really runs: seed an account
    whose deadline already passed, boot the real lifespan, and assert the row
    is gone while a still-cancellable account survives.
    """
    import asyncio
    import sqlite3

    import server.api.routers.files as files_router
    from server.migrate import apply_migrations
    from server.services.sqlite_store import SqliteStore

    db_path = tmp_path / "purge" / "datara.db"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("DATARA_DB_PATH", str(db_path))
    # Never let the purge touch the real server/uploads/ tree.
    monkeypatch.setattr(files_router, "UPLOADS_DIR", tmp_path / "uploads")

    # Seed through the PRODUCTION runner so the migrations table is recorded;
    # otherwise the boot's own runner re-applies them and logs a failure.
    apply_migrations(str(db_path))
    store = SqliteStore(db_path=str(db_path))

    async def _seed():
        await store.connect()
        due = await store.create_user("due@datara.local", "hash")
        kept = await store.create_user("kept@datara.local", "hash")
        await store.conn.execute(
            "UPDATE users SET pending_deletion_at = datetime('now', '-1 hour') "
            "WHERE id = ?",
            (due["id"],),
        )
        await store.conn.execute(
            "UPDATE users SET pending_deletion_at = datetime('now', '+1 hour') "
            "WHERE id = ?",
            (kept["id"],),
        )
        await store.conn.commit()
        return due["id"], kept["id"]

    due_id, kept_id = asyncio.run(_seed())
    asyncio.run(store.close())

    with TestClient(app):
        conn = sqlite3.connect(str(db_path))
        remaining = {row[0] for row in conn.execute("SELECT id FROM users")}
        conn.close()

    assert due_id not in remaining
    assert kept_id in remaining


def _isolate_pointer(monkeypatch, tmp_path):
    """Move the OS default data dir (and with it the pointer) into tmp.

    The boot resolves the DB path from the environment and the pointer, so the
    real pointer of the machine running the suite must never be read or
    written: HOME/XDG move into ``tmp_path`` and ``DATARA_DB_PATH`` is dropped.
    """
    home = tmp_path / "home"
    home.mkdir()
    xdg = tmp_path / "xdg"
    xdg.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("XDG_DATA_HOME", str(xdg))
    monkeypatch.delenv("DATARA_DB_PATH", raising=False)
    monkeypatch.setattr(sys, "platform", "linux")
    return xdg / "Datara"


def test_lifespan_boot_with_a_missing_pointer_folder_does_not_recreate_it(
    tmp_path, monkeypatch
):
    """S1/S2: a pointer to a folder that is gone must not be recreated.

    Deleting the chosen folder used to land the analyst in the profile wizard:
    the boot recreated the folder with an empty database and the gate called it
    a live install. The boot must come up (no crash) and leave the missing
    folder alone; the gate then asks for a folder again.
    """
    _isolate_pointer(monkeypatch, tmp_path)
    missing = tmp_path / "unplugged" / "datara-data"
    db_path.write_data_location(missing)
    assert not missing.exists()

    with TestClient(app) as client:
        # The app is up: the data-folder probe answers, and it is undecided.
        assert client.get("/api/data-folder").status_code == 200
        assert client.get("/api/data-folder").json()["decided"] is False

    # No boot step recreated the folder the pointer names.
    assert not missing.exists()


def test_boot_started_undecided_can_replace_its_folder_in_the_same_boot(
    tmp_path, monkeypatch
):
    """S7: re-choosing on the confirmation screen must take effect.

    A boot that started with no decided folder may write the pointer and then
    replace it in the same boot: the app has not opened that folder yet, it is
    only a pointer. Before T5 the first PUT made the live guard see the folder
    as decided, so the second answer was a 409 and nothing changed.
    """
    _isolate_pointer(monkeypatch, tmp_path)
    first = tmp_path / "first"
    second = tmp_path / "second"

    with TestClient(app) as client:
        assert client.get("/api/data-folder").json()["decided"] is False

        first_response = client.put("/api/data-folder", json={"path": str(first)})
        assert first_response.status_code == 200
        assert first_response.json()["path"] == str(first)

        second_response = client.put("/api/data-folder", json={"path": str(second)})
        assert second_response.status_code == 200
        assert second_response.json()["path"] == str(second)

    # The pointer holds the replacement, and both folders exist.
    assert db_path.read_data_location() == second
    assert first.is_dir()
    assert second.is_dir()


def test_lifespan_boot_with_a_healthy_pointer_opens_its_database(
    tmp_path, monkeypatch
):
    """S6 regression: when the pointer's folder exists, nothing changed.

    The boot keeps opening the database inside the chosen folder, and the gate
    still reports the choice as decided.
    """
    _isolate_pointer(monkeypatch, tmp_path)
    chosen = tmp_path / "chosen"
    chosen.mkdir()
    db_path.write_data_location(chosen)

    with TestClient(app) as client:
        data = client.get("/api/data-folder").json()
        assert data["decided"] is True
        assert data["path"] == str(chosen)
        assert data["missing_path"] is None

    assert (chosen / "datara.db").exists()


def test_spa_fallback_serves_app_shell_for_client_routes(tmp_path, monkeypatch):
    """Full reload on a client-side route (/login, /app/...) must return the
    SPA shell, not a 404 — the server has no such files on disk."""
    import os

    from fastapi.testclient import TestClient

    from server.api.main import app

    if not (os.path.exists("web/dist/index.html")):
        return  # frontend not built in this environment; nothing to assert

    db_path = tmp_path / "fresh2" / "datara.db"
    monkeypatch.setenv("DATARA_DB_PATH", str(db_path))

    with TestClient(app) as client:
        for route in ("/login", "/app/files", "/app/chat"):
            resp = client.get(route)
            assert resp.status_code == 200, route
            assert 'id="root"' in resp.text, route
            assert "application/json" not in resp.headers.get("content-type", "")

        # Unknown API paths keep their JSON 404 (no SPA fallback there).
        resp = client.get("/api/does-not-exist")
        assert resp.status_code == 404
