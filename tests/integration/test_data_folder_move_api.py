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
    """Read the old install directly to prove it stayed usable after a failure."""
    conn = sqlite3.connect(str(source / "datara.db"))
    try:
        return conn.execute(query).fetchall()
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
