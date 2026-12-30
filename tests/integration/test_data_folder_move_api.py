"""Integration tests for the data-folder MOVE endpoint (T1, S2-S9).

Contract under test (``odd/tasks/cambiar-carpeta.md``): once the data folder is
decided, ``POST /api/data-folder/move`` copies ``datara.db``, ``.secret_key`` and
``uploads/`` to a new folder, verifies the copy against the source, and only then
records the new folder in the pointer. The source folder is never touched: the
move is a copy that stays as the analyst's backup.

Every test drives the endpoint over HTTP and asserts on the artifacts on disk
(the destination database, the key file, the uploads, the pointer), never on the
store's internals. ``HOME``/``XDG_DATA_HOME`` move into ``tmp_path`` so the real
pointer of the machine running the suite is never read or written, and
``DATARA_DB_PATH`` stays unset so the pointer drives the source folder exactly as
it does on a real install.
"""

from __future__ import annotations

import os
import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server import db_path
from server.api.routers.data_folder import router as data_folder_router
from server.migrate import apply_migrations

POINTER_NAME = "data-location.txt"
SECRET_KEY_NAME = ".secret_key"

# A permission test is meaningless as root: it can write anywhere.
_IS_ROOT = os.name != "nt" and os.geteuid() == 0


@pytest.fixture(autouse=True)
def isolated_os_dir(tmp_path, monkeypatch) -> Path:
    """Point the OS default data dir (and therefore the pointer) at tmp.

    The move endpoint resolves the source folder the same way the boot does --
    through the pointer -- so the pointer must live under ``tmp_path`` and
    ``DATARA_DB_PATH`` must stay unset: the env var would otherwise hide the
    pointer and the test would not be moving the install the app actually uses.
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


@pytest.fixture
def client():
    """A bare app carrying only the data-folder router (unauthenticated)."""
    application = FastAPI()
    application.include_router(data_folder_router)
    return TestClient(application)


def _seed_install(folder: Path, *, upload: bytes = b"a,b\n1,2\n") -> None:
    """Build the artifacts of a live install: database, key and one upload.

    ``apply_migrations`` is the production runner, so the database carries the
    real schema the verification compares table by table.
    """
    folder.mkdir(parents=True, exist_ok=True)
    apply_migrations(str(folder / "datara.db"))
    (folder / SECRET_KEY_NAME).write_bytes(b"unit-test-secret-key-material")
    uploads = folder / "uploads"
    uploads.mkdir()
    (uploads / "dataset.csv").write_bytes(upload)


def _source_rows(source: Path, query: str) -> list[tuple]:
    """Read a database file directly to prove what a move did or did not do."""
    conn = sqlite3.connect(str(source / "datara.db"))
    try:
        return conn.execute(query).fetchall()
    finally:
        conn.close()


def _db_rows(db_file: Path, query: str) -> list[tuple]:
    """Read an explicit database FILE (unlike ``_source_rows``, which takes a folder)."""
    conn = sqlite3.connect(str(db_file))
    try:
        return conn.execute(query).fetchall()
    finally:
        conn.close()


def _add_seed_file(
    folder: Path, *, rel: str, create_bytes: bool = True
) -> Path:
    """Seed one user/session/``files`` row and (optionally) its upload bytes.

    The row's stored path is absolute, exactly as the upload handler writes it,
    so the move has something real to rewrite.
    """
    target = folder / "uploads" / rel
    if create_bytes:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"name,age\nAlice,30\n")
    conn = sqlite3.connect(str(folder / "datara.db"))
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute(
            "INSERT INTO users (id, email, password_hash) "
            "VALUES (1, 'seed@datara.local', 'x')"
        )
        conn.execute(
            "INSERT INTO chat_sessions (id, user_id) VALUES ('ses_seed', 1)"
        )
        conn.execute(
            "INSERT INTO files "
            "(user_id, chat_session, filename, storage_path, size_bytes, format) "
            "VALUES (1, 'ses_seed', 'data.csv', ?, 18, 'csv')",
            (str(target),),
        )
        conn.commit()
    finally:
        conn.close()
    return target


def _insert_file_row(db_file: Path, storage_path: str) -> None:
    """Insert one ``files`` row (and its parents) into a migrated database."""
    conn = sqlite3.connect(str(db_file))
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute(
            "INSERT INTO users (id, email, password_hash) "
            "VALUES (1, 'stale@datara.local', 'x')"
        )
        conn.execute(
            "INSERT INTO chat_sessions (id, user_id) VALUES ('ses_seed', 1)"
        )
        conn.execute(
            "INSERT INTO files "
            "(user_id, chat_session, filename, storage_path, size_bytes, format) "
            "VALUES (1, 'ses_seed', 'data.csv', ?, 18, 'csv')",
            (storage_path,),
        )
        conn.commit()
    finally:
        conn.close()


class TestMoveDataFolder:
    def test_move_copies_database_key_and_uploads_and_keeps_the_source(
        self, client, tmp_path, isolated_os_dir
    ):
        """S2/S3: all three artifacts travel, the source stays as the backup.

        The pointer names the destination only after the copy; the source folder
        keeps its database, key and uploads untouched.
        """
        source = tmp_path / "source"
        _seed_install(source)
        db_path.write_data_location(source)
        destination = tmp_path / "destination"

        response = client.post(
            "/api/data-folder/move", json={"path": str(destination)}
        )

        assert response.status_code == 200, response.text
        data = response.json()
        assert data["path"] == str(destination)
        assert data["previous_path"] == str(source)
        assert data["default_path"] == str(isolated_os_dir)
        assert "migrations" in data["verified_rows"]

        # The destination has the whole install.
        assert (destination / "datara.db").is_file()
        assert (
            destination / SECRET_KEY_NAME
        ).read_bytes() == (source / SECRET_KEY_NAME).read_bytes()
        assert (destination / "uploads" / "dataset.csv").read_bytes() == b"a,b\n1,2\n"

        # S3: the source is a backup, not a move.
        assert (source / "datara.db").is_file()
        assert (source / SECRET_KEY_NAME).is_file()
        assert (source / "uploads" / "dataset.csv").is_file()

        # The pointer now names the destination.
        assert db_path.read_data_location() == destination

    def test_move_is_refused_when_the_destination_already_has_a_database(
        self, client, tmp_path
    ):
        """S6: a destination with a ``datara.db`` is refused, nothing touched."""
        source = tmp_path / "source"
        _seed_install(source)
        db_path.write_data_location(source)
        destination = tmp_path / "destination"
        destination.mkdir()
        (destination / "datara.db").write_bytes(b"existing-install")
        (destination / "keep.txt").write_bytes(b"keep")

        response = client.post(
            "/api/data-folder/move", json={"path": str(destination)}
        )

        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["code"] == "destination_has_database"
        assert "datara.db" in detail["message"]

        # The existing install is byte-identical and the pointer is untouched.
        assert (destination / "datara.db").read_bytes() == b"existing-install"
        assert (destination / "keep.txt").read_bytes() == b"keep"
        assert db_path.read_data_location() == source

    def test_move_is_refused_before_the_folder_is_decided(self, client, tmp_path):
        """S9: with no pointer there is nothing to move; nothing is created."""
        destination = tmp_path / "destination"

        response = client.post(
            "/api/data-folder/move", json={"path": str(destination)}
        )

        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["code"] == "not_decided"
        assert not destination.exists()
        assert db_path.read_data_location() is None

    def test_failed_verification_leaves_the_pointer_and_data_intact(
        self, client, tmp_path, monkeypatch
    ):
        """S4/S8: a copy that fails verification is not activated.

        The verification seam is forced to fail, so the endpoint must name the
        cause, keep the pointer on the old folder, leave the old database usable
        and not leave a half-written install at the destination.
        """
        from server.services import data_folder_move

        source = tmp_path / "source"
        _seed_install(source)
        db_path.write_data_location(source)
        destination = tmp_path / "destination"

        def _explode(*_args, **_kwargs):
            raise data_folder_move.DataFolderMoveError(
                "La copia no pasó la verificación en el test."
            )

        monkeypatch.setattr(data_folder_move, "_verify_copy", _explode)

        response = client.post(
            "/api/data-folder/move", json={"path": str(destination)}
        )

        assert response.status_code == 500, response.text
        detail = response.json()["detail"]
        assert detail["code"] == "move_failed"
        assert "verificación" in detail["message"]

        # Pointer untouched, old database usable.
        assert db_path.read_data_location() == source
        assert _source_rows(source, "SELECT COUNT(*) FROM migrations")[0][0] > 0

        # No half install was left behind at the destination.
        assert not (destination / "datara.db").exists()
        assert not (destination / SECRET_KEY_NAME).exists()
        assert not (destination / "uploads").exists()

    @pytest.mark.skipif(_IS_ROOT, reason="root ignores directory permissions")
    def test_unwritable_destination_leaves_the_pointer_and_data_intact(
        self, client, tmp_path
    ):
        """S8: a destination the system refuses to write to changes nothing."""
        source = tmp_path / "source"
        _seed_install(source)
        db_path.write_data_location(source)
        destination = tmp_path / "destination"
        destination.mkdir()
        destination.chmod(0o500)
        try:
            response = client.post(
                "/api/data-folder/move", json={"path": str(destination)}
            )
        finally:
            destination.chmod(0o700)

        assert response.status_code == 422, response.text
        assert response.json()["detail"]["code"] == "path_not_writable"

        assert db_path.read_data_location() == source
        assert _source_rows(source, "SELECT COUNT(*) FROM migrations")[0][0] > 0
        assert not (destination / "datara.db").exists()


class TestMoveRewritesFilePaths:
    def test_move_rewrites_rows_onto_the_destination_uploads(
        self, client, tmp_path
    ):
        """S1/S2: the moved copy points at the new uploads; the source does not."""
        source = tmp_path / "source"
        _seed_install(source)
        original = _add_seed_file(source, rel="1/ses_seed/data.csv")
        db_path.write_data_location(source)
        destination = tmp_path / "destination"

        response = client.post(
            "/api/data-folder/move", json={"path": str(destination)}
        )

        assert response.status_code == 200, response.text
        moved = destination / "uploads" / "1" / "ses_seed" / "data.csv"
        assert _source_rows(
            destination, "SELECT storage_path FROM files"
        ) == [(str(moved),)]
        assert moved.read_bytes() == b"name,age\nAlice,30\n"
        # S2: the source stays the backup with its ORIGINAL path.
        assert _source_rows(source, "SELECT storage_path FROM files") == [
            (str(original),)
        ]

    def test_move_carries_a_row_whose_bytes_were_already_missing(
        self, client, tmp_path
    ):
        """S3/S8: a hole the install already had must not block the switch.

        The row's bytes were gone before the move, so the download guard was
        already answering 404 for it: moving the folder cannot repair that, and
        blocking on it would leave the analyst with a data folder that can
        never move again. The row travels with the install; the move itself
        still aborts when it would create a hole (covered at unit level by the
        injected-promotion-loss test).
        """
        source = tmp_path / "source"
        _seed_install(source)
        _add_seed_file(
            source, rel="1/ses_seed/missing.csv", create_bytes=False
        )
        db_path.write_data_location(source)
        destination = tmp_path / "destination"

        response = client.post(
            "/api/data-folder/move", json={"path": str(destination)}
        )

        assert response.status_code == 200, response.text
        assert db_path.read_data_location() == destination
        assert (destination / "datara.db").exists()
        assert _source_rows(
            destination, "SELECT storage_path FROM files"
        ) == [(str(destination / "uploads" / "1" / "ses_seed" / "missing.csv"),)]


class TestStartupReanchor:
    def test_boot_reanchors_a_moved_install_and_is_idempotent(
        self, tmp_path, monkeypatch
    ):
        """S4/S6: a stale row is re-anchored at boot; a second boot is a no-op."""
        data = tmp_path / "data"
        data.mkdir()
        db_file = data / "datara.db"
        uploads = data / "uploads"
        target = uploads / "1" / "ses_seed" / "data.csv"
        target.parent.mkdir(parents=True)
        target.write_bytes(b"name,age\nAlice,30\n")
        monkeypatch.setenv("DATARA_DB_PATH", str(db_file))
        monkeypatch.setenv("DATARA_UPLOADS_DIR", str(uploads))
        apply_migrations(str(db_file))
        stale = str(tmp_path / "old" / "uploads" / "1" / "ses_seed" / "data.csv")
        _insert_file_row(db_file, stale)

        from server.api.main import app

        for _ in range(2):
            with TestClient(app):
                pass

        assert _db_rows(db_file, "SELECT storage_path FROM files") == [
            (str(target),)
        ]
        assert target.read_bytes() == b"name,age\nAlice,30\n"

    def test_boot_leaves_a_row_alone_when_the_target_is_missing(
        self, tmp_path, monkeypatch
    ):
        """S4/D3: with no target on disk the row is untouched and nothing is created."""
        data = tmp_path / "data"
        data.mkdir()
        db_file = data / "datara.db"
        uploads = data / "uploads"
        uploads.mkdir()
        monkeypatch.setenv("DATARA_DB_PATH", str(db_file))
        monkeypatch.setenv("DATARA_UPLOADS_DIR", str(uploads))
        apply_migrations(str(db_file))
        stale = str(
            tmp_path / "old" / "uploads" / "1" / "ses_seed" / "missing.csv"
        )
        _insert_file_row(db_file, stale)

        from server.api.main import app

        with TestClient(app):
            pass

        assert _db_rows(db_file, "SELECT storage_path FROM files") == [
            (stale,)
        ]
        assert list(uploads.rglob("missing.csv")) == []


class TestMoveCarriesUnflushedRows:
    def test_move_carries_rows_committed_but_not_checkpointed(
        self, tmp_path, monkeypatch
    ):
        """S5: a row written through the API before the move is in the copy.

        The local profile is written through the real app, committed to the WAL
        and not yet flushed to the main file; the move's checkpoint must carry
        it, or a just-written row would vanish with the folder switch.
        """
        monkeypatch.setenv("DATARA_MODE", "local")
        source = tmp_path / "source"
        source.mkdir()
        db_path.write_data_location(source)
        destination = tmp_path / "destination"

        from server.api.main import app

        with TestClient(app) as real_client:
            created = real_client.post(
                "/api/auth/local-profile", json={"name": "Ana"}
            )
            assert created.status_code == 201, created.text

            response = real_client.post(
                "/api/data-folder/move", json={"path": str(destination)}
            )
            assert response.status_code == 200, response.text

        # The row committed to the WAL before the move is in the moved copy.
        names = _source_rows(destination, "SELECT name FROM users")
        assert names == [("Ana",)]
        assert db_path.read_data_location() == destination
        # The source stays as the backup.
        assert (source / "datara.db").is_file()
