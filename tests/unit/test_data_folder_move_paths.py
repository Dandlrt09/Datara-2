"""Unit tests for the moved-install path repair (rutas-movidas S1-S6).

Two defects live here. Moving the data folder used to copy ``datara.db``
verbatim, so every ``files`` row kept pointing at the folder the install came
from; the download handler's ``UPLOADS_DIR`` guard then answered 404 for every
file that predated the move (S1). And an install moved while that bug existed
needs its rows re-anchored at startup without touching the bytes (S4/S5).

The move tests drive the real service (staging copy, verification, promote);
the repair tests drive the store-boundary helpers. Every path stays inside
pytest's ``tmp_path``.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from server.migrate import apply_migrations
from server.services import data_folder_move
from server.services.data_folder_move import DataFolderMoveError, move_data_folder
from server.services.sqlite_store import (
    read_file_storage_paths,
    reanchor_file_paths,
    rewrite_upload_paths,
)

_UPLOAD_BYTES = b"name,age\nAlice,30\n"


def _seed_install_with_file(
    folder: Path, *, rel: str, create_bytes: bool = True
) -> Path:
    """Build a minimal install whose one ``files`` row points at its upload.

    The database is the real migrated schema (``apply_migrations``); the row is
    seeded directly so the test can choose whether its bytes exist.
    """
    folder.mkdir(parents=True, exist_ok=True)
    apply_migrations(str(folder / "datara.db"))
    uploads = folder / "uploads"
    uploads.mkdir()
    target = uploads / rel
    if create_bytes:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(_UPLOAD_BYTES)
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
            "VALUES (1, 'ses_seed', 'data.csv', ?, ?, 'csv')",
            (str(target), len(_UPLOAD_BYTES)),
        )
        conn.commit()
    finally:
        conn.close()
    return target


def _stored_paths(db: Path) -> list[str]:
    """Every ``files.storage_path`` in *db*, ordered by id."""
    conn = sqlite3.connect(str(db))
    try:
        return [
            row[0]
            for row in conn.execute("SELECT storage_path FROM files ORDER BY id")
        ]
    finally:
        conn.close()


def _minimal_files_db(db: Path, rows: list[tuple[int, str]]) -> None:
    """A bare ``files`` table with just the column the helpers read."""
    conn = sqlite3.connect(str(db))
    try:
        conn.execute(
            "CREATE TABLE files (id INTEGER PRIMARY KEY, storage_path TEXT NOT NULL)"
        )
        conn.executemany(
            "INSERT INTO files (id, storage_path) VALUES (?, ?)", rows
        )
        conn.commit()
    finally:
        conn.close()


class TestMoveRewritesPaths:
    def test_move_points_rows_at_the_new_uploads_folder(self, tmp_path):
        """S1/S2: the copy's rows resolve under the destination uploads.

        The source database keeps its original (now stale) path -- it is the
        backup the analyst can go back to, not a second copy being rewritten.
        """
        source = tmp_path / "source"
        source_target = _seed_install_with_file(source, rel="1/ses_seed/data.csv")
        destination = tmp_path / "destination"
        destination.mkdir()

        move_data_folder(source, destination)

        new_target = destination / "uploads" / "1" / "ses_seed" / "data.csv"
        assert _stored_paths(destination / "datara.db") == [str(new_target)]
        assert new_target.read_bytes() == _UPLOAD_BYTES
        # S2: the live/source copy was never rewritten.
        assert _stored_paths(source / "datara.db") == [str(source_target)]

    def test_move_aborts_when_promotion_loses_a_servable_file(
        self, tmp_path, monkeypatch
    ):
        """S3: the hole the MOVE would create cancels it.

        A correct copy never produces this, so the loss is injected at
        promotion: the row was readable before the move and cannot resolve
        after it. Pre-existing holes are the other class -- they travel with
        the install (see TestMoveCarriesPreExistingHoles).
        """
        source = tmp_path / "source"
        _seed_install_with_file(source, rel="1/ses_seed/data.csv")
        stale = str(source / "uploads" / "1" / "ses_seed" / "data.csv")
        destination = tmp_path / "destination"
        destination.mkdir()

        real_promote = data_folder_move._promote

        def promote_losing_the_upload(staging, dest):
            promoted = real_promote(staging, dest)
            (dest / "uploads" / "1" / "ses_seed" / "data.csv").unlink()
            return promoted

        monkeypatch.setattr(
            data_folder_move, "_promote", promote_losing_the_upload
        )

        with pytest.raises(DataFolderMoveError):
            move_data_folder(source, destination)

        # The source is intact and the destination holds no half install.
        assert _stored_paths(source / "datara.db") == [stale]
        assert not (destination / "datara.db").exists()

    def test_move_without_file_rows_still_works(self, tmp_path):
        """PRESERVE: an install with no uploaded files moves exactly as before."""
        source = tmp_path / "source"
        source.mkdir()
        apply_migrations(str(source / "datara.db"))
        (source / "uploads").mkdir()
        (source / "uploads" / "dataset.csv").write_bytes(b"a,b\n1,2\n")
        destination = tmp_path / "destination"
        destination.mkdir()

        outcome = move_data_folder(source, destination)

        assert (destination / "datara.db").is_file()
        assert (
            destination / "uploads" / "dataset.csv"
        ).read_bytes() == b"a,b\n1,2\n"
        assert "files" in outcome.verified_rows


class TestRewriteUploadPaths:
    def test_rewrites_only_paths_inside_the_source_uploads(self, tmp_path):
        """D4: prefix mapping, never a loose text replacement.

        ``uploads-backup`` shares the prefix textually but is a sibling folder,
        and a path under a different ``uploads`` is not ours either; both must
        survive untouched, as must an empty stored path.
        """
        source_uploads = tmp_path / "source" / "uploads"
        destination_uploads = tmp_path / "destination" / "uploads"
        db = tmp_path / "datara.db"
        _minimal_files_db(
            db,
            [
                (1, str(source_uploads / "1" / "ses_x" / "a.csv")),
                (2, str(tmp_path / "source" / "uploads-backup" / "b.csv")),
                (3, str(tmp_path / "other" / "uploads" / "c.csv")),
                (4, ""),
            ],
        )

        rewritten = rewrite_upload_paths(db, source_uploads, destination_uploads)

        assert rewritten == 1
        assert _stored_paths(db) == [
            str(destination_uploads / "1" / "ses_x" / "a.csv"),
            str(tmp_path / "source" / "uploads-backup" / "b.csv"),
            str(tmp_path / "other" / "uploads" / "c.csv"),
            "",
        ]

    def test_rewrite_is_idempotent(self, tmp_path):
        """S6: a second rewrite finds nothing left under the old prefix."""
        source_uploads = tmp_path / "source" / "uploads"
        destination_uploads = tmp_path / "destination" / "uploads"
        db = tmp_path / "datara.db"
        _minimal_files_db(db, [(1, str(source_uploads / "a.csv"))])

        assert rewrite_upload_paths(db, source_uploads, destination_uploads) == 1
        assert rewrite_upload_paths(db, source_uploads, destination_uploads) == 0
        assert _stored_paths(db) == [str(destination_uploads / "a.csv")]

    def test_database_without_files_table_is_a_noop(self, tmp_path):
        """A database that never got migration 0001 must not raise."""
        db = tmp_path / "bare.db"
        sqlite3.connect(str(db)).close()

        assert (
            rewrite_upload_paths(db, tmp_path / "u", tmp_path / "v") == 0
        )


class TestReadFileStoragePaths:
    def test_returns_id_and_path_ordered_by_id(self, tmp_path):
        db = tmp_path / "datara.db"
        _minimal_files_db(db, [(2, "/b.csv"), (1, "/a.csv")])

        assert read_file_storage_paths(db) == [(1, "/a.csv"), (2, "/b.csv")]


class TestReanchorFilePaths:
    def test_reanchors_stale_paths_and_counts_the_rest(self, tmp_path):
        """S4/D3: present target is re-anchored; missing target is left alone.

        A row already inside the current uploads folder is healthy and is not
        counted at all; a row with no ``uploads`` segment cannot be mapped.
        """
        uploads = tmp_path / "current" / "uploads"
        target = uploads / "1" / "ses_x" / "a.csv"
        target.parent.mkdir(parents=True)
        target.write_bytes(b"data")
        stale = str(tmp_path / "old" / "uploads" / "1" / "ses_x" / "a.csv")
        missing = str(tmp_path / "old" / "uploads" / "1" / "ses_x" / "gone.csv")
        inside = str(target)
        no_segment = str(tmp_path / "nowhere" / "file.csv")
        db = tmp_path / "datara.db"
        _minimal_files_db(
            db,
            [
                (1, stale),
                (2, missing),
                (3, inside),
                (4, no_segment),
            ],
        )

        result = reanchor_file_paths(db, uploads)

        assert (result.reanchored, result.left_alone) == (1, 2)
        assert _stored_paths(db) == [inside, missing, inside, no_segment]
        # D3: the repair never invents the missing file.
        assert not (uploads / "1" / "ses_x" / "gone.csv").exists()

    def test_repair_never_touches_the_bytes(self, tmp_path):
        """S5: only the stored string changes; no file is moved or copied."""
        uploads = tmp_path / "uploads"
        target = uploads / "1" / "ses_x" / "a.csv"
        target.parent.mkdir(parents=True)
        target.write_bytes(b"original-bytes")
        before = sorted(
            p.relative_to(uploads) for p in uploads.rglob("*") if p.is_file()
        )
        db = tmp_path / "datara.db"
        _minimal_files_db(
            db,
            [(1, str(tmp_path / "old" / "uploads" / "1" / "ses_x" / "a.csv"))],
        )

        reanchor_file_paths(db, uploads)

        assert target.read_bytes() == b"original-bytes"
        after = sorted(
            p.relative_to(uploads) for p in uploads.rglob("*") if p.is_file()
        )
        assert after == before

    def test_repair_is_idempotent(self, tmp_path):
        """S6: running the repair twice does not change anything the second time."""
        uploads = tmp_path / "uploads"
        target = uploads / "1" / "ses_x" / "a.csv"
        target.parent.mkdir(parents=True)
        target.write_bytes(b"data")
        stale = str(tmp_path / "old" / "uploads" / "1" / "ses_x" / "a.csv")
        db = tmp_path / "datara.db"
        _minimal_files_db(db, [(1, stale)])

        assert reanchor_file_paths(db, uploads).reanchored == 1
        second = reanchor_file_paths(db, uploads)
        assert second.reanchored == 0
        assert _stored_paths(db) == [str(target)]

    def test_database_without_files_table_is_a_noop(self, tmp_path):
        db = tmp_path / "bare.db"
        sqlite3.connect(str(db)).close()

        result = reanchor_file_paths(db, tmp_path / "uploads")

        assert (result.reanchored, result.left_alone) == (0, 0)


class TestMoveCarriesPreExistingHoles:
    """A row whose bytes were already gone must not block the move.

    ``files.storage_path`` can point at a file that no longer exists (the
    download handler itself checks ``os.path.exists`` before reading), and such
    a row cannot be repaired by moving a folder. Aborting on it would trap the
    analyst forever: one stale row and the data folder can never move again.
    The move carries those rows and aborts only on a hole it would create.
    """

    def test_move_carries_a_row_whose_bytes_were_already_missing(
        self, tmp_path
    ):
        source = tmp_path / "actual"
        _seed_install_with_file(
            source, rel="1/ses_seed/gone.csv", create_bytes=False
        )
        destination = tmp_path / "nueva"
        destination.mkdir()

        move_data_folder(source, destination)

        stored = _stored_paths(destination / "datara.db")
        assert len(stored) == 1
        assert stored[0] == str(
            destination / "uploads" / "1" / "ses_seed" / "gone.csv"
        )

    def test_move_carries_a_row_pointing_outside_the_uploads_folder(
        self, tmp_path
    ):
        """The guard already answered 404 for this row, so the move carries it.

        The byte exists, but outside the uploads folder: ``download_file``
        rejects it with the same 404 it gives an unknown id. Moving cannot make
        it worse, and blocking on it would be another trap.
        """
        source = tmp_path / "actual"
        _seed_install_with_file(source, rel="1/ses_seed/kept.csv")
        stray = source / "stray.csv"
        stray.write_bytes(b"x")
        conn = sqlite3.connect(str(source / "datara.db"))
        try:
            conn.execute(
                "UPDATE files SET storage_path = ?", (str(stray),)
            )
            conn.commit()
        finally:
            conn.close()
        destination = tmp_path / "nueva"
        destination.mkdir()

        move_data_folder(source, destination)

        assert _stored_paths(destination / "datara.db") == [str(stray)]
