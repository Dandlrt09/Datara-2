"""Data-folder router: where the analyst's data lives (F3b / T1).

The location is an *at-boot* decision, not a settings row: the store is opened
from :func:`server.db_path.resolve_db_path` in the lifespan, before any account
exists. The choice itself is the one-line pointer file in the OS default data
directory, so this router only reads and writes that pointer.

The folder routes are deliberately UNAUTHENTICATED: the screen that makes the
choice runs on first start, before registration, when there is no session to
present. The move route (T1 of ``cambiar-carpeta``) is unauthenticated for the
same reason: it is the first-run screen's sibling in Ajustes and copies data
only after the choice already exists.

Changing the folder takes effect on the next boot (enfoque A: pointer +
restart). The move route copies and verifies the new folder before it rewrites
the pointer, but it still does not re-open the store: the running process keeps
using the database it opened at boot.
"""

from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from fastapi import APIRouter, FastAPI, HTTPException, Request, status
from pydantic import BaseModel

from server.db_path import (
    legacy_db_path_if_present,
    missing_data_location,
    os_default_data_dir,
    read_data_location,
    resolve_db_path,
    write_data_location,
)
from server.services.data_folder_move import (
    DB_FILENAME,
    DataFolderMoveError,
    move_data_folder,
)
from server.synced_folders import detect_synced_client

router = APIRouter(prefix="/api/data-folder", tags=["data-folder"])

_ALREADY_DECIDED = (
    "La carpeta de datos ya está decidida: solo se puede elegir en el primer "
    "arranque."
)

_NOT_DECIDED = (
    "Todavía no hay una carpeta de datos en uso: la elección se hace en el "
    "primer arranque."
)

_DESTINATION_HAS_DATABASE = (
    "La carpeta elegida ya contiene una instalación de Datara (datara.db). "
    "Elige una carpeta distinta que esté vacía."
)


class DataFolderResponse(BaseModel):
    decided: bool
    path: str
    default_path: str
    # The folder the pointer names when it no longer exists, so the first-run
    # picker can name it before the analyst chooses again. ``None`` when the
    # pointer is healthy or absent. The path is reported exactly as recorded,
    # without normalising it.
    missing_path: str | None = None


class DataFolderUpdateResponse(DataFolderResponse):
    # Name of the cloud client that synchronises the chosen folder, or null.
    # Returned with the decision so the UI warns (S6) without a second call.
    synced_client: str | None = None


class DataFolderUpdateRequest(BaseModel):
    path: str


class DataFolderMoveRequest(BaseModel):
    path: str


class DataFolderMoveResponse(BaseModel):
    # The folder now recorded, the folder the data came from, and the per-table
    # row counts the verification compared (S2/S4). The source folder is left in
    # place as the backup (S3).
    path: str
    previous_path: str
    default_path: str
    verified_rows: dict[str, int]


_BOOT_DECISION_ATTR = "data_folder_boot_decision"


@dataclass(frozen=True)
class BootDecision:
    """Whether the data location was already decided when this boot started.

    The first-run guard is about the state the process started in, not the
    pointer as it is right now (S7): a boot that began undecided may still
    replace its own choice on the confirmation screen, because the app has not
    opened that folder yet -- it is only a pointer.
    """

    started_decided: bool


def record_boot_decision(app: FastAPI) -> None:
    """Freeze *app*'s boot-time decision, once, before any request runs.

    Called from the lifespan, so a request that writes a pointer later in the
    same boot cannot move the answer the guard reads.
    """
    setattr(app.state, _BOOT_DECISION_ATTR, BootDecision(started_decided=_decided()))


def _boot_decision(app: FastAPI) -> BootDecision:
    """The decision recorded at boot, or the live one for an app without it.

    A bare app -- a router mounted on its own, or the test seam -- never ran
    the lifespan, so the live state is the only answer available and it keeps
    the behaviour that existed before this state did.
    """
    decision = getattr(app.state, _BOOT_DECISION_ATTR, None)
    if isinstance(decision, BootDecision):
        return decision
    return BootDecision(started_decided=_decided())


def _decided() -> bool:
    """Whether a data location is already decided.

    A pointer is the decision itself, but only while the folder it names still
    exists: a pointer to a folder that is gone is not a live install, and
    counting it as one would boot the app into the default as if the choice
    still stood (S1/S2). A database in the pre-F3 location is a live install:
    S3 keeps reassigning one out of scope, and since the pointer outranks the
    legacy shim at the next boot, offering the picker there would silently move
    the analyst's data. The OS default's database is deliberately NOT a signal —
    under enfoque A the app creates an empty one at every boot, so counting it
    would hide the picker forever.
    """
    chosen = read_data_location()
    if chosen is not None:
        return chosen.is_dir()
    return legacy_db_path_if_present() is not None


def _current_folder() -> Path:
    """The data folder the server would use right now, same precedence as boot."""
    return Path(resolve_db_path()).parent


def _invalid_path(message: str) -> HTTPException:
    """Build the 422 rejection for a path the endpoint cannot accept."""
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": "invalid_path", "message": message},
    )


def _path_missing(message: str) -> HTTPException:
    """Build the 422 rejection for a path where no usable folder exists.

    Deliberately distinct from :func:`_not_writable`: there is nothing to write
    *into* here (a file occupies the path, a parent is gone, or the drive is
    not reachable), while ``path_not_writable`` means a folder exists and the
    system refuses the write. The screen names the state from these codes and
    never from the Spanish sentence.
    """
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": "path_missing", "message": message},
    )


def _not_writable(message: str) -> HTTPException:
    """Build the 422 rejection for a folder the system refuses to write to."""
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": "path_not_writable", "message": message},
    )


def _chosen_folder(raw: str) -> Path:
    """Expand ``~`` and require an absolute folder path.

    The pointer stores an absolute path because the server may boot from any
    working directory; a relative one would mean different folders depending on
    how it was started.
    """
    candidate = raw.strip()
    if not candidate:
        raise _invalid_path("La ruta de la carpeta de datos no puede estar vacía.")
    folder = Path(candidate).expanduser()
    if not folder.is_absolute():
        raise _invalid_path(
            "La ruta de la carpeta de datos debe ser absoluta "
            f"(se recibió: {candidate})."
        )
    return folder


def _destination_conflict() -> HTTPException:
    """Build the 409 rejection for a destination that already holds a database."""
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "destination_has_database",
            "message": _DESTINATION_HAS_DATABASE,
        },
    )


def _remove_created_folder(folder: Path) -> None:
    """Remove the destination folder only when this request created it.

    ``rmdir`` refuses a non-empty folder on its own, so a destination that held
    anything the analyst put there is never touched. A failure must not leave a
    half install behind (S8).
    """
    try:
        folder.rmdir()
    except OSError:
        # Not empty, or already gone: leave whatever is inside alone.
        pass


def _prepare_folder(folder: Path) -> None:
    """Create *folder* when missing and prove it can be written to.

    A folder that exists but rejects writes fails on the first chat, long after
    the analyst has moved on, so the write is probed here with an empty file the
    function removes before returning.

    The rejection code names the *state*, not the wording: a permission
    refusal — from the parent that must hold the new folder, or from the folder
    itself — is ``path_not_writable``; every other way of ending up with no
    folder (a file in the way, a parent that is not a directory, a drive that
    is not there) is ``path_missing``. The OS sentence travels in the message,
    so the analyst still sees the real cause.
    """
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except PermissionError as exc:
        raise _not_writable(
            f"No se puede escribir en la carpeta de datos: {folder} "
            f"(el sistema respondió: {exc.strerror}). Revisa los permisos de la "
            "carpeta que la contiene, o elige otra ruta."
        ) from exc
    except FileExistsError as exc:
        raise _path_missing(
            f"La ruta elegida no es una carpeta: {folder}. Elige otra ruta."
        ) from exc
    except OSError as exc:
        raise _path_missing(
            f"No se pudo crear la carpeta de datos: {folder} "
            f"(el sistema respondió: {exc.strerror}). Elige otra ruta."
        ) from exc
    if not folder.is_dir():
        raise _path_missing(
            f"La ruta elegida no es una carpeta: {folder}. Elige otra ruta."
        )
    try:
        fd, probe = tempfile.mkstemp(prefix=".datara-write-probe-", dir=folder)
    except OSError as exc:
        raise _not_writable(
            f"No se puede escribir en la carpeta de datos: {folder} "
            f"(el sistema respondió: {exc.strerror}). Elige otra ruta o dale "
            "permiso de escritura a esta."
        ) from exc
    os.close(fd)
    try:
        os.unlink(probe)
    except OSError:
        # A leftover probe file is cosmetic; the write itself succeeded.
        pass


@router.get("", response_model=DataFolderResponse)
async def get_data_folder():
    """Report the current data folder and whether the choice is still open."""
    missing = missing_data_location()
    return DataFolderResponse(
        decided=_decided(),
        path=str(_current_folder()),
        default_path=str(os_default_data_dir()),
        missing_path=str(missing) if missing is not None else None,
    )


@router.put("", response_model=DataFolderUpdateResponse)
async def update_data_folder(body: DataFolderUpdateRequest, request: Request):
    """Decide the data folder (first run only) and report its sync client.

    The 409 reads the decision this boot STARTED with, not the live pointer
    (S7). A boot that began undecided may write and then replace its own choice
    on the confirmation screen -- the app has not opened that folder yet. A
    boot that started decided keeps rejecting exactly as before.
    """
    if _boot_decision(request.app).started_decided:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "already_decided", "message": _ALREADY_DECIDED},
        )
    folder = _chosen_folder(body.path)
    _prepare_folder(folder)
    write_data_location(folder)
    return DataFolderUpdateResponse(
        decided=True,
        path=str(folder),
        default_path=str(os_default_data_dir()),
        synced_client=detect_synced_client(folder),
    )


@router.post("/move", response_model=DataFolderMoveResponse)
async def move_data_folder_endpoint(
    body: DataFolderMoveRequest, request: Request
):
    """Copy the data folder to a new location and record it (S2-S9).

    The endpoint refuses a boot that started undecided, a destination that
    already holds an install (S6), and any copy/verification failure (S8). The
    pointer is rewritten only after the copy verified; the source folder is
    left in place as the backup (S3).
    """
    if not _boot_decision(request.app).started_decided:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "not_decided", "message": _NOT_DECIDED},
        )

    destination = _chosen_folder(body.path)
    if (destination / DB_FILENAME).exists():
        raise _destination_conflict()

    # Remember whether the folder was already there: only a folder this request
    # created is removed again when the copy fails (S8).
    existed = destination.is_dir()
    _prepare_folder(destination)

    source = _current_folder()
    try:
        outcome = move_data_folder(source, destination)
    except DataFolderMoveError as exc:
        if not existed:
            _remove_created_folder(destination)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"code": "move_failed", "message": str(exc)},
        ) from exc

    write_data_location(destination)
    return DataFolderMoveResponse(
        path=str(destination),
        previous_path=str(outcome.source),
        default_path=str(os_default_data_dir()),
        verified_rows=outcome.verified_rows,
    )
