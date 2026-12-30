"""Copy a decided data folder to a new location, verified before the switch.

T1 of ``odd/tasks/cambiar-carpeta.md`` (S2/S4/S5/S6/S8). The app's live database
is open while this runs, so the copy is made only after the store boundary has
checkpointed the WAL and read the source row counts, and it is verified -- the
copy's integrity and per-table row counts against the source -- before the
caller is allowed to rewrite the pointer. The source folder is read only: this
is a copy, never a move, and it stays as the analyst's backup.

This module owns the FILE work (staging folder, copytree, promote, rollback)
and nothing else. All SQLite access lives behind ``server.services.sqlite_store``,
the sanctioned store boundary, so no ``sqlite3`` import or SQL literal lives
here. A copy lands in a hidden staging folder inside the destination and is
promoted (renamed) into place only after it verifies, so a failure never leaves
a destination that looks like a real install.

``files.storage_path`` holds an ABSOLUTE path, so a moved copy would keep
pointing at the folder it came from. The move rewrites those paths on the
staging copy -- mapping the source uploads prefix onto the destination one --
and then proves every row resolves to a real file in the destination before it
returns (rutas-movidas S1-S3). A single row that cannot resolve aborts the move
and leaves the pointer untouched, rather than leaving a download button that
answers 404.
"""

from __future__ import annotations

import logging
import os
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path

from server.services.sqlite_store import (
    DatabaseCopyError,
    checkpoint_and_table_counts,
    read_file_storage_paths,
    rewrite_upload_paths,
    verify_database_copy,
)

logger = logging.getLogger(__name__)

DB_FILENAME = "datara.db"
SECRET_KEY_FILENAME = ".secret_key"
UPLOADS_DIRNAME = "uploads"

# Hidden staging folder created inside the destination. Kept out of the way of
# the three real names so a crash leaves at worst an obviously temporary folder,
# never a half-real install.
_STAGING_PREFIX = ".datara-move-"


class DataFolderMoveError(RuntimeError):
    """The move could not be completed; the pointer must be left untouched."""


@dataclass(frozen=True)
class MoveOutcome:
    """What a successful move copied and verified."""

    source: Path
    destination: Path
    verified_rows: dict[str, int]


def move_data_folder(source: Path, destination: Path) -> MoveOutcome:
    """Copy *source* into *destination* and verify it before returning.

    Raises :class:`DataFolderMoveError` on any failure. The source is never
    modified and the destination is left exactly as it was: staging is created
    inside it and removed, and anything already promoted is rolled back. The
    caller writes the pointer only after this returns.
    """
    source_db = source / DB_FILENAME
    if not source_db.is_file():
        raise DataFolderMoveError(
            f"No hay una base de datos en la carpeta en uso: {source_db}."
        )

    source_counts = _checkpoint_source_counts(source_db)

    staging = destination / f"{_STAGING_PREFIX}{uuid.uuid4().hex}"
    staging.mkdir()
    promoted: list[Path] = []
    try:
        _copy_items(source, staging)
        carried = _already_unservable(
            staging / DB_FILENAME, source / UPLOADS_DIRNAME
        )
        _rewrite_upload_paths(staging / DB_FILENAME, source, destination)
        verified = _verify_copy(source_counts, staging / DB_FILENAME)
        promoted = _promote(staging, destination)
        _verify_file_paths(destination / DB_FILENAME, destination, carried)
        if carried:
            logger.info(
                "Moved %d file row(s) whose bytes were already unreachable",
                len(carried),
            )
    except BaseException:
        for item in reversed(promoted):
            _remove_path(item)
        raise
    finally:
        _remove_staging(staging)
    return MoveOutcome(
        source=source, destination=destination, verified_rows=verified
    )


def _checkpoint_source_counts(db_path: Path) -> dict[str, int]:
    """Flush the live WAL and read the source counts through the store boundary.

    The checkpoint is what carries a just-written row into the single file the
    copy reads (S5); it is the only write the move performs.
    """
    try:
        return checkpoint_and_table_counts(db_path)
    except DatabaseCopyError as exc:
        raise DataFolderMoveError(
            f"No se pudo preparar la base de datos para copiarla: {exc}"
        ) from exc


def _rewrite_upload_paths(
    destination_db: Path, source: Path, destination: Path
) -> int:
    """Re-anchor the copy's file rows onto the destination uploads (D1/D4).

    Runs on the staging database, before the pointer exists, so a failure
    leaves the live database exactly as it was (S2). Returns how many rows were
    rewritten. The prefix mapped is ``<source>/uploads`` ->
    ``<destination>/uploads``, never a loose text replacement.
    """
    try:
        return rewrite_upload_paths(
            destination_db,
            source / UPLOADS_DIRNAME,
            destination / UPLOADS_DIRNAME,
        )
    except DatabaseCopyError as exc:
        raise DataFolderMoveError(
            f"No se pudieron reescribir las rutas de los archivos: {exc}"
        ) from exc


def _already_unservable(staged_db: Path, source_uploads: Path) -> set[int]:
    """Rows this install could not serve BEFORE the move (S3, refined).

    The staged copy still carries the source paths, so this is the one moment
    that can tell a hole the install already had from one the move would
    create. A row counts as pre-existing when the download guard would already
    have rejected it: its bytes are not inside the source uploads folder, or
    the file is gone. ``files.storage_path`` can point at a file that no longer
    exists (the download handler itself checks ``os.path.exists`` first), and
    moving a folder cannot repair that: blocking on it would leave the analyst
    with a data folder that can never be moved again.
    """
    upload_root = source_uploads.resolve()
    try:
        rows = read_file_storage_paths(staged_db)
    except DatabaseCopyError as exc:
        raise DataFolderMoveError(
            f"No se pudieron leer las rutas de los archivos: {exc}"
        ) from exc
    carried: set[int] = set()
    for file_id, stored in rows:
        if not stored:
            carried.add(file_id)
            continue
        resolved = Path(stored).resolve()
        if not (resolved.is_relative_to(upload_root) and resolved.is_file()):
            carried.add(file_id)
    return carried


def _verify_file_paths(
    destination_db: Path, destination: Path, carried: frozenset[int] | set[int] = frozenset()
) -> None:
    """Prove every ``files`` row resolves to a file in the destination (S3).

    Runs after promotion, when the rewritten paths are where they will stay: a
    row that WAS servable before the move and does not resolve now aborts it,
    so a moved install can never create a download that answers 404. Rows in
    *carried* were already unreachable before the move (see
    :func:`_already_unservable`) and travel with the install unchanged. The
    caller rolls the promoted copy back and never writes the pointer.
    """
    uploads_root = (destination / UPLOADS_DIRNAME).resolve()
    try:
        rows = read_file_storage_paths(destination_db)
    except DatabaseCopyError as exc:
        raise DataFolderMoveError(
            f"No se pudieron verificar las rutas de los archivos: {exc}"
        ) from exc
    for file_id, stored in rows:
        if file_id in carried:
            continue
        if stored:
            resolved = Path(stored).resolve()
            if resolved.is_relative_to(uploads_root) and resolved.is_file():
                continue
        shown = stored or "(vacía)"
        raise DataFolderMoveError(
            "La mudanza se canceló: la ruta del archivo "
            f"#{file_id} no existe en la carpeta nueva ({shown})."
        )


def _verify_copy(
    source_counts: dict[str, int], destination_db: Path
) -> dict[str, int]:
    """Verify the copied database through the store boundary.

    Kept as a local seam so a test can force a verification failure; it never
    writes and raises :class:`DataFolderMoveError` when the copy does not match.
    """
    try:
        return verify_database_copy(source_counts, destination_db)
    except DatabaseCopyError as exc:
        raise DataFolderMoveError(
            f"La copia no pasó la verificación: {exc}"
        ) from exc


def _copy_items(source: Path, staging: Path) -> None:
    """Copy database, key and uploads into *staging* (S2)."""
    try:
        shutil.copy2(source / DB_FILENAME, staging / DB_FILENAME)
        secret = source / SECRET_KEY_FILENAME
        if secret.is_file():
            target = staging / SECRET_KEY_FILENAME
            shutil.copy2(secret, target)
            os.chmod(target, 0o600)
        uploads = source / UPLOADS_DIRNAME
        if uploads.is_dir():
            shutil.copytree(uploads, staging / UPLOADS_DIRNAME)
    except OSError as exc:
        raise DataFolderMoveError(
            f"No se pudo copiar la carpeta de datos: {exc}"
        ) from exc


def _promote(staging: Path, destination: Path) -> list[Path]:
    """Rename the verified items from staging into the destination.

    Returns the destination paths written so far, so the caller can roll them
    back when a later rename fails. A name that already exists in the
    destination is refused rather than overwritten.
    """
    promoted: list[Path] = []
    for name in (DB_FILENAME, SECRET_KEY_FILENAME, UPLOADS_DIRNAME):
        item = staging / name
        if not item.exists():
            continue
        target = destination / name
        if target.exists():
            raise DataFolderMoveError(
                f"La carpeta de destino ya tiene «{name}»: {target}."
            )
        os.replace(item, target)
        promoted.append(target)
    return promoted


def _remove_path(path: Path) -> None:
    """Remove one path created by this move (file or directory)."""
    try:
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)
        else:
            path.unlink()
    except OSError:
        logger.warning("Could not roll back a promoted path: %s", path)


def _remove_staging(staging: Path) -> None:
    """Remove the staging folder and anything still inside it."""
    if not staging.exists():
        return
    try:
        shutil.rmtree(staging)
    except OSError:
        logger.warning("Could not remove the move staging folder: %s", staging)
