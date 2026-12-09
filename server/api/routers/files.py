"""Files router: upload, list, profile, delete.

All endpoints enforce ownership via the ``current_user`` dependency and
query-level user_id filtering (Decision #14).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
from pathlib import Path

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse as RawFileResponse
from pydantic import BaseModel, ConfigDict, Field

from core.data.parser import parse_upload, parse_upload_sheet, xlsx_uncompressed_size
from core.data.profiler import build_profile
from core.errors import DuplicateError
from server.api.deps import current_user, get_store
from server.api.upload_guard import CONTENT_LENGTH_MARGIN, oversize_upload_detail
from server.limits import get_limits
from server.resources import default_uploads_dir
from server.services.profile_cache import get_profile, serialize_profile
from server.services.sqlite_store import SqliteStore

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["files"])

# Resolved through server.resources: a frozen build cannot write beside its own
# executable, so its default lives in the per-user data directory instead.
_DEFAULT_UPLOADS_DIR = default_uploads_dir()

# Streaming read chunk for the bounded copy to disk. The multipart
# Content-Length slack lives in server.api.upload_guard.CONTENT_LENGTH_MARGIN,
# imported above, so the middleware and this handler can never drift.
_CHUNK_BYTES = 1024 * 1024

# Uploads root, resolved at import time. Override with DATARA_UPLOADS_DIR so
# deployments and test harnesses can relocate it (tests point this at a
# per-test tmp directory; no test may write into the real server/uploads/).
UPLOADS_DIR = Path(os.environ.get("DATARA_UPLOADS_DIR", str(_DEFAULT_UPLOADS_DIR)))

# Content-Type for a download, derived from the persisted ``format`` column.
# There is no ``content_type`` column (Decision D3): the format is the source
# of truth and anything unknown falls back to a binary stream so the browser
# never guesses from the extension.
_MEDIA_TYPES: dict[str, str] = {
    "csv": "text/csv",
    "tsv": "text/tab-separated-values",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "json": "application/json",
}
_DEFAULT_MEDIA_TYPE = "application/octet-stream"

# Rename bound (D3). Deliberately its own constant: session titles cap at 200
# (sessions.py), which is unrelated to a filesystem filename.
FILE_NAME_MAX_LENGTH = 255


def _xlsx_sheet_names(path: str) -> list[str]:
    """Return the sheet names of an XLSX workbook (blocking, run via to_thread)."""
    return pd.ExcelFile(path).sheet_names


def _dataframe_footprint(df: pd.DataFrame) -> int:
    """Return the DataFrame's in-memory footprint in bytes (blocking, run via to_thread)."""
    return int(df.memory_usage(deep=True).sum())


# ── Schemas ─────────────────────────────────────────────────────────────────


class FileResponse(BaseModel):
    id: int
    filename: str
    format: str
    size_bytes: int
    row_count: int | None = None
    created_at: str | None = None
    has_profile: bool = False


class ProfileResponse(BaseModel):
    file_id: int
    schema_data: dict = Field(..., alias="schema")
    stats: dict
    sample: list
    generated_at: str | None = None

    model_config = ConfigDict(populate_by_name=True)


class SheetListResponse(BaseModel):
    sheets: list[str]
    default_sheet: str


class SheetSelectRequest(BaseModel):
    sheet_name: str


class RenameFileRequest(BaseModel):
    filename: str


class SheetSelectResponse(BaseModel):
    file_id: int
    filename: str
    sheet_name: str
    sheets: list[str]
    row_count: int | None = None


class FileCreateResponse(BaseModel):
    id: int
    filename: str
    format: str
    size_bytes: int
    row_count: int | None = None
    encoding: str | None = None
    sheet_name: str | None = None
    sheets: list[str] | None = None
    created_at: str | None = None


class FileListItem(BaseModel):
    id: int
    filename: str
    format: str
    row_count: int | None = None
    size_bytes: int
    created_at: str | None = None
    chat_session_id: str
    session_title: str | None
    has_profile: bool = False


class FileGroup(BaseModel):
    session_id: str
    session_title: str
    updated_at: str
    file_count: int


# ── Routes ──────────────────────────────────────────────────────────────────


def _ensure_upload_dir(user_id: int, chat_session: str) -> Path:
    """Create upload directory structure if it doesn't exist."""
    upload_path = UPLOADS_DIR / str(user_id) / chat_session
    upload_path.mkdir(parents=True, exist_ok=True)
    return upload_path


def remove_session_uploads(user_id: int, chat_session: str) -> None:
    """Remove a session's upload directory from disk (best-effort).

    Called on session delete: the DB rows (files → profiles, messages)
    cascade via FK, but the stored files would otherwise be orphaned
    under ``UPLOADS_DIR/<user_id>/<session_id>/``. Never raises — a
    filesystem failure is logged and the caller's delete must still
    succeed.
    """
    session_dir = UPLOADS_DIR / str(user_id) / chat_session
    try:
        if session_dir.is_dir():
            shutil.rmtree(session_dir)
    except OSError:
        logger.warning(
            "Best-effort cleanup failed: could not remove upload dir for "
            "session %s (user %s)",
            chat_session,
            user_id,
            exc_info=True,
        )


def remove_user_uploads(user_id: int) -> None:
    """Remove a user's whole uploads directory from disk (best-effort).

    Called by the deferred account purge (T3/S10): once the ``users`` row is
    deleted its DB rows cascade, but the bytes under
    ``UPLOADS_DIR/<user_id>/`` would otherwise stay orphaned. Never raises — a
    filesystem failure is logged and the purge must still succeed (D7).
    """
    user_dir = UPLOADS_DIR / str(user_id)
    try:
        if user_dir.is_dir():
            shutil.rmtree(user_dir)
    except OSError:
        logger.warning(
            "Best-effort cleanup failed: could not remove upload dir for "
            "user %s",
            user_id,
            exc_info=True,
        )


_SUPPORTED_EXTENSIONS = frozenset({".csv", ".tsv", ".xlsx", ".json"})


def _duplicate_name_detail(existing_filename: str) -> str:
    """Shared 409 detail for a same-name collision.

    Both the pre-check and the insert-time UNIQUE violation use this so the
    two collision paths can never drift apart. The pre-check passes the
    filename of the row that actually exists (which may differ in case from
    the attempted name), so a case-variant attempt is told the spelling the
    table shows; the race path can only name the attempted name because the
    winner's identity is unknowable there.
    """
    return (
        f"A file named '{existing_filename}' already exists in this session. "
        "Delete it first before uploading a file with the same name."
    )


def _invalid_filename(message: str) -> HTTPException:
    """Build the 422 rename-validation error (D3 shape, mirrors sessions.py)."""
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": "invalid_filename", "message": message},
    )


def _validate_new_filename(new_filename: str, current_filename: str) -> str:
    """Validate an explicit rename target, returning the trimmed name.

    Divergence from upload (D3b): path separators are REJECTED rather than
    silently stripped. Upload sanitizes with ``Path(file.filename).name``
    because the client must not control paths; a rename is direct user intent,
    so quietly rewriting ``a/b.csv`` to ``b.csv`` would hide it instead of
    telling the user.

    The extension must equal the stored filename's extension, compared
    case-insensitively (D2): ``format`` is frozen at upload and drives the
    download media type, xlsx gating and profiling, while ``filename`` drives
    display and staging — a divergent extension would silently desync them.
    """
    name = new_filename.strip()
    if not name:
        raise _invalid_filename("El nombre del archivo no puede estar vacío.")
    if len(name) > FILE_NAME_MAX_LENGTH:
        raise _invalid_filename(
            "El nombre del archivo no puede superar los "
            f"{FILE_NAME_MAX_LENGTH} caracteres."
        )
    if "/" in name or "\\" in name:
        raise _invalid_filename(
            "El nombre del archivo no puede contener separadores de ruta."
        )
    if any(ord(ch) < 0x20 for ch in name):
        raise _invalid_filename(
            "El nombre del archivo no puede contener caracteres de control."
        )
    if Path(name).suffix.lower() != Path(current_filename).suffix.lower():
        raise _invalid_filename("La extensión del archivo no puede cambiar.")
    return name


def _validate_extension(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext not in _SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file format: {ext}. Supported: csv, tsv, xlsx, json",
        )
    return ext


async def _load_owned_xlsx(
    file_id: int,
    user_id: int,
    store: SqliteStore,
) -> tuple[dict, str]:
    """Resolve an owned, on-disk XLSX file for a sheet operation.

    Shared by ``GET /files/{id}/sheets`` and ``POST /files/{id}/sheet``. The
    lookup filters on ``user_id`` so an unknown or cross-user ``file_id`` is
    a 404. The containment check (Decision D4) is defense in depth: these
    routes re-open a path read from the DB, so a corrupted/hostile row must
    never make the server parse an arbitrary file. Uploads only ever land
    under ``UPLOADS_DIR``, so this is a no-op for real rows.

    Returns ``(file_record, resolved_storage_path)``.
    """
    file_record = await store.get_file(file_id, user_id)
    if file_record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    if file_record.get("format") != "xlsx":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File is not an XLSX workbook",
        )
    storage_path = file_record.get("storage_path")
    if not storage_path or not os.path.exists(storage_path):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Stored file is missing on disk",
        )
    resolved = Path(storage_path).resolve()
    uploads_root = UPLOADS_DIR.resolve()
    if not resolved.is_relative_to(uploads_root):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Stored file path is outside the uploads directory",
        )
    return file_record, str(resolved)


@router.post("/sessions/{session_id}/files", status_code=201)
async def upload_file(
    session_id: str,
    request: Request,
    file: UploadFile,
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """Upload a file to a chat session.

    Parses the file (CSV/TSV/XLSX/JSON), auto-profiles it, and caches
    the profile. For XLSX, returns the sheet list for UI picker.

    Cancellation: the client may abort the upload (AbortController).
    The disconnect is checked after the body is received and again
    before persisting, so a cancelled upload never leaves a file row
    or an orphaned file on disk. 499 is the nginx convention for
    "client closed request".
    """
    user_id = user["id"]

    ext = _validate_extension(file.filename or "unknown")
    format_hint = ext.lstrip(".")

    # Verify session ownership
    session = await store.get_chat_session(session_id, user_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Chat session not found")

    safe_filename = Path(file.filename or f"upload{ext}").name

    limits = get_limits()

    # Content-Length fast reject, before touching disk. The ASGI
    # UploadSizeGuard is the PRIMARY guard: it rejects an oversized declared
    # body before Starlette spools the multipart body at all. This in-handler
    # check is the fallback for a router mounted without that middleware;
    # accepting the part means Starlette has already buffered the multipart
    # body, so it only avoids the extra copy to the destination file. The
    # shared margin covers multipart boundaries/headers.
    declared_length = request.headers.get("content-length")
    if declared_length is not None:
        try:
            declared_bytes = int(declared_length)
        except ValueError:
            declared_bytes = None
        if (
            declared_bytes is not None
            and declared_bytes > limits.max_upload_bytes + CONTENT_LENGTH_MARGIN
        ):
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=oversize_upload_detail(declared_bytes, limits.max_upload_bytes),
            )

    # Same-name guard: file deletion exists (DELETE /api/files/{id} and the
    # Files UI), so a repeated basename in the same session is rejected
    # instead of silently overwriting the stored file and duplicating the
    # files/profiles rows. The user deletes the old file first.
    duplicate = await store.get_file_by_name(user_id, session_id, safe_filename)
    if duplicate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=_duplicate_name_detail(duplicate["filename"]),
        )

    # Quota check (best-effort soft cap, checked before any disk write). Two
    # concurrent uploads can race past this; the per-file byte cap is the hard
    # bound. Session quota is checked first so the message is more specific.
    session_bytes = await store.total_size_by_user(user_id, chat_session=session_id)
    if session_bytes >= limits.max_session_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=(
                f"Session storage quota exceeded: {session_bytes} bytes already "
                f"stored, limit {limits.max_session_bytes} bytes."
            ),
        )
    user_bytes = await store.total_size_by_user(user_id)
    if user_bytes >= limits.max_user_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=(
                f"User storage quota exceeded: {user_bytes} bytes already "
                f"stored, limit {limits.max_user_bytes} bytes."
            ),
        )

    # Stream to disk in bounded chunks so a huge upload never becomes one
    # in-memory buffer, and the per-file cap is enforced as bytes arrive.
    upload_dir = _ensure_upload_dir(user_id, session_id)
    dest_path = upload_dir / safe_filename

    size_bytes = 0
    try:
        with dest_path.open("wb") as dest:
            while True:
                chunk = await file.read(_CHUNK_BYTES)
                if not chunk:
                    break
                size_bytes += len(chunk)
                if size_bytes > limits.max_upload_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail=(
                            f"File too large: exceeds the "
                            f"{limits.max_upload_bytes}-byte per-file limit."
                        ),
                    )
                dest.write(chunk)
    except Exception:
        # Never leave a truncated orphan behind (including the 413 above).
        dest_path.unlink(missing_ok=True)
        raise

    # The client may have aborted while the body streamed in.
    if await request.is_disconnected():
        dest_path.unlink(missing_ok=True)
        return Response(status_code=499)

    # XLSX is a zip container: reject a zip bomb by the archive's declared
    # uncompressed total BEFORE openpyxl inflates it. A non-zip payload falls
    # through to parse_upload, which reports the real 400.
    if format_hint == "xlsx":
        try:
            expanded_bytes = xlsx_uncompressed_size(str(dest_path))
        except Exception:
            expanded_bytes = None
        if expanded_bytes is not None and expanded_bytes > limits.max_expanded_bytes:
            dest_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=(
                    f"XLSX expands to {expanded_bytes} bytes, over the "
                    f"{limits.max_expanded_bytes}-byte expanded limit."
                ),
            )

    # Parse in a worker thread: CPU-bound pandas work must not block the
    # event loop for every concurrent request (matches chat_context precedent).
    try:
        df, meta = await asyncio.to_thread(
            parse_upload, str(dest_path), format_hint=format_hint
        )
    except Exception as e:
        # Clean up the file on parse failure
        dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to parse file: {e}",
        )

    # Post-parse backstop for NON-xlsx formats: this runs AFTER parse, so it
    # cannot prevent the memory spike — the raw byte cap above is what bounds
    # the input. It catches a DataFrame whose in-memory footprint is still
    # over the expanded-size budget.
    footprint_bytes = await asyncio.to_thread(_dataframe_footprint, df)
    if footprint_bytes > limits.max_expanded_bytes:
        dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=(
                f"Parsed data uses {footprint_bytes} bytes in memory, over the "
                f"{limits.max_expanded_bytes}-byte expanded limit."
            ),
        )

    # Build AND serialize the profile BEFORE any DB write: a serialization
    # failure must never leave a committed file row without its profile.
    profile = await asyncio.to_thread(build_profile, df, size_bytes=size_bytes)
    schema_json, stats_json, sample_json = serialize_profile(profile)

    # The client may have cancelled while parsing/profiling a large file —
    # do not persist a file the user no longer wants.
    if await request.is_disconnected():
        dest_path.unlink(missing_ok=True)
        return Response(status_code=499)

    # Persist the file row and its profile atomically (one transaction).
    try:
        file_record = await store.create_file_with_profile(
            user_id=user_id,
            chat_session=session_id,
            filename=safe_filename,
            storage_path=str(dest_path),
            size_bytes=size_bytes,
            format_val=meta.format,
            encoding=meta.encoding,
            sheet_name=meta.sheet_name,
            row_count=meta.row_count,
            schema_json=schema_json,
            stats_json=stats_json,
            sample_json=sample_json,
        )
    except DuplicateError:
        # Lost the insert race against a concurrent same-name upload: the row
        # that won owns dest_path, so keep the bytes on disk and answer with
        # the same 409 the pre-check returns.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=_duplicate_name_detail(safe_filename),
        )
    except Exception:
        dest_path.unlink(missing_ok=True)
        logger.exception("Failed to persist uploaded file and profile")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to persist uploaded file",
        )

    return FileCreateResponse(
        id=file_record["id"],
        filename=file_record["filename"],
        format=file_record["format"],
        size_bytes=file_record["size_bytes"],
        row_count=file_record["row_count"],
        encoding=file_record.get("encoding"),
        sheet_name=file_record.get("sheet_name"),
        sheets=meta.sheets,
        created_at=file_record.get("created_at"),
    )


@router.get("/sessions/{session_id}/files", response_model=list[FileResponse])
async def list_files(
    session_id: str,
    limit: int = Query(50, ge=1, le=200),
    before: int | None = Query(None, alias="before"),
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """List files for a chat session (ownership enforced).

    Cursor-based pagination mirroring the chat-history keyset contract:
    ``before=<file_id>`` returns older files (``id < before``), newest-first
    (``created_at DESC, id DESC``), at most ``limit`` rows. The response stays
    a bare list; the client infers ``hasMore`` from ``len === limit``.
    """
    user_id = user["id"]

    # Verify session ownership
    session = await store.get_chat_session(session_id, user_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Chat session not found")

    files = await store.list_files(
        user_id, chat_session=session_id, limit=limit, before_id=before
    )
    return [
        FileResponse(
            id=f["id"],
            filename=f["filename"],
            format=f["format"],
            size_bytes=f["size_bytes"],
            row_count=f.get("row_count"),
            created_at=f.get("created_at"),
            has_profile=bool(f.get("has_profile")),
        )
        for f in files
    ]


@router.get("/files", response_model=list[FileListItem])
async def list_all_files(
    limit: int = Query(50, ge=1, le=200),
    before: int | None = Query(None, alias="before"),
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """List ALL files for the current user across all chat sessions.

    Cursor-based pagination mirroring the chat-history keyset contract:
    ``before=<file_id>`` returns older files (``id < before``), newest-first
    (``created_at DESC, id DESC``), at most ``limit`` rows. The response stays
    a bare list; the client infers ``hasMore`` from ``len === limit``.
    """
    rows = await store.list_files_with_session(
        user["id"], limit=limit, before_id=before
    )
    return [
        FileListItem(
            id=r["id"],
            filename=r["filename"],
            format=r["format"],
            row_count=r.get("row_count"),
            size_bytes=r["size_bytes"],
            created_at=r.get("created_at"),
            chat_session_id=r["chat_session"],
            session_title=r.get("session_title"),
            has_profile=bool(r.get("has_profile")),
        )
        for r in rows
    ]


@router.get("/files/groups", response_model=list[FileGroup])
async def list_file_groups(
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """List one group header per chat session that has at least one file.

    The Files screen groups by session, so it needs session-level headers
    (title, latest activity, exact file count) rather than a flat file list.
    This route is purely additive: ``GET /api/files`` was deliberately left
    untouched because its flat response and its keyset cursor (``before`` by
    id) are also consumed by the AppShell wizard, so re-shaping it would
    break that consumer for no gain. Sessions without any file are omitted
    (the JOIN drops them), and ``file_count`` is a real ``COUNT(*)``, never a
    page size. The response is deliberately unpaginated today: the sessions
    list is small and cursorless, so there is no ``before`` cursor here and
    callers must not assume one; per-group files come from the existing
    ``GET /api/sessions/{id}/files`` with its own pagination.
    """
    rows = await store.list_file_groups(user["id"])
    return [
        FileGroup(
            session_id=r["session_id"],
            session_title=r["session_title"],
            updated_at=r["updated_at"],
            file_count=r["file_count"],
        )
        for r in rows
    ]


@router.get("/files/{file_id}/sheets", response_model=SheetListResponse)
async def list_file_sheets(
    file_id: int,
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """List the sheets of an uploaded XLSX workbook (ownership enforced).

    The sheet list is re-derived from the stored file on demand (Decision
    D3): the file is the source of truth, so no list is persisted and no
    migration is needed. Works for workbooks uploaded before this feature.
    """
    file_record, storage_path = await _load_owned_xlsx(file_id, user["id"], store)
    try:
        sheets = await asyncio.to_thread(_xlsx_sheet_names, storage_path)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to read workbook: {e}",
        )
    if not sheets:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workbook contains no sheets",
        )
    stored_sheet = file_record.get("sheet_name")
    default_sheet = stored_sheet if stored_sheet in sheets else sheets[0]
    return SheetListResponse(sheets=sheets, default_sheet=default_sheet)


@router.post("/files/{file_id}/sheet", response_model=SheetSelectResponse)
async def select_file_sheet(
    file_id: int,
    payload: SheetSelectRequest,
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """Re-profile a file against the chosen XLSX sheet, in place.

    Re-parses the sheet from the already-stored file (no re-upload, no new
    ``files`` row, no bytes written to disk), rebuilds the profile, and
    atomically swaps ``files.sheet_name``/``row_count`` plus the single
    ``profiles`` row. Selecting the already-active sheet succeeds as a
    no-op re-profile (Decision D7).
    """
    user_id = user["id"]
    file_record, storage_path = await _load_owned_xlsx(file_id, user_id, store)

    try:
        sheets = await asyncio.to_thread(_xlsx_sheet_names, storage_path)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to read workbook: {e}",
        )

    if payload.sheet_name not in sheets:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Sheet '{payload.sheet_name}' not found. "
                f"Available: {', '.join(sheets)}"
            ),
        )

    limits = get_limits()

    # Same zip-bomb pre-check as the upload route: the stored file was
    # validated at upload time, but this route re-opens it.
    try:
        expanded_bytes = xlsx_uncompressed_size(storage_path)
    except Exception:
        expanded_bytes = None
    if expanded_bytes is not None and expanded_bytes > limits.max_expanded_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=(
                f"XLSX expands to {expanded_bytes} bytes, over the "
                f"{limits.max_expanded_bytes}-byte expanded limit."
            ),
        )

    # Parse in a worker thread, exactly like the upload route: CPU-bound
    # pandas work must not block the event loop.
    try:
        df, meta = await asyncio.to_thread(
            parse_upload_sheet, storage_path, payload.sheet_name
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to parse sheet: {e}",
        )

    # Same post-parse footprint backstop as the upload route.
    footprint_bytes = await asyncio.to_thread(_dataframe_footprint, df)
    if footprint_bytes > limits.max_expanded_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=(
                f"Parsed data uses {footprint_bytes} bytes in memory, over the "
                f"{limits.max_expanded_bytes}-byte expanded limit."
            ),
        )

    # Build AND serialize BEFORE the DB write, same as upload: a
    # serialization failure must never leave a partially switched file.
    profile = await asyncio.to_thread(
        build_profile, df, size_bytes=file_record["size_bytes"]
    )
    schema_json, stats_json, sample_json = serialize_profile(profile)

    updated = await store.reselect_sheet(
        file_id=file_id,
        user_id=user_id,
        sheet_name=payload.sheet_name,
        row_count=meta.row_count,
        schema_json=schema_json,
        stats_json=stats_json,
        sample_json=sample_json,
    )
    if updated is None:
        # Lost the row between the ownership check and the UPDATE.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    return SheetSelectResponse(
        file_id=updated["id"],
        filename=updated["filename"],
        sheet_name=updated["sheet_name"],
        sheets=meta.sheets or sheets,
        row_count=updated["row_count"],
    )


@router.get("/files/{file_id}/profile", response_model=ProfileResponse)
async def get_file_profile(
    file_id: int,
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """Get a file's profile (ownership enforced via JOIN in query).

    Decision #14: Profiles are read through a JOIN with the files table
    that filters by ``files.user_id = current_user.id``.
    """
    user_id = user["id"]
    profile = await get_profile(store, file_id, user_id)
    if profile is None:
        # Could be missing profile OR cross-user access — return 404 either way
        raise HTTPException(status_code=404, detail="Profile not found")
    return ProfileResponse(
        file_id=profile["file_id"],
        schema=profile["schema_data"],
        stats=profile["stats"],
        sample=profile["sample"],
        generated_at=profile.get("generated_at"),
    )


@router.get("/files/{file_id}/download")
async def download_file(
    file_id: int,
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """Stream the original uploaded bytes back to their owner (F11).

    Ownership is enforced by ``get_file(file_id, user_id)`` (Decision D1), so
    an unknown id and another user's id are indistinguishable 404s. The
    storage path is re-validated against ``UPLOADS_DIR`` (defense in depth)
    and only then checked for existence; a miss on either is a 404, never a
    400 (Decision D4). The media type is derived from the persisted ``format``
    (Decision D3) and ``filename`` is handed to Starlette so it builds an
    encoded ``Content-Disposition`` instead of concatenating the header here
    (Decision D2).
    """
    user_id = user["id"]
    file_record = await store.get_file(file_id, user_id)
    if file_record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    storage_path = file_record.get("storage_path")
    if not storage_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    resolved = Path(storage_path).resolve()
    if not resolved.is_relative_to(UPLOADS_DIR.resolve()):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    if not os.path.exists(resolved):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    media_type = _MEDIA_TYPES.get(
        file_record.get("format", ""), _DEFAULT_MEDIA_TYPE
    )
    return RawFileResponse(
        path=str(resolved),
        media_type=media_type,
        filename=file_record["filename"],
    )


@router.patch("/files/{file_id}", response_model=FileResponse)
async def rename_file(
    file_id: int,
    payload: RenameFileRequest,
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """Rename an uploaded file owned by the current user.

    Order: resolve ownership (404) → validate the new name (422) → duplicate
    pre-check within the session (409) → persist (404 if the row vanished, 409
    if the UNIQUE index rejects the race). Not-owned and unknown ids are the
    same 404 (D1), so no existence leaks.

    Renaming to the current name, or to a case-variant of it, is a 200 no-op
    that never trips the 409: the pre-check matches the same row, and the
    NOCASE index does not conflict with a row's own entry (F12.1/D7).
    """
    user_id = user["id"]
    row = await store.get_file(file_id, user_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    new_name = _validate_new_filename(payload.filename, row["filename"])

    existing = await store.get_file_by_name(user_id, row["chat_session"], new_name)
    if existing is not None and existing["id"] != file_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=_duplicate_name_detail(existing["filename"]),
        )

    try:
        updated = await store.rename_file(file_id, user_id, new_name)
    except DuplicateError:
        # Lost the race after the pre-check: answer with the same 409 the
        # pre-check emits, never a hand-written variant (F2 requirement).
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=_duplicate_name_detail(new_name),
        )
    if updated is None:
        # The row vanished between the ownership check and the UPDATE.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    return FileResponse(
        id=updated["id"],
        filename=updated["filename"],
        format=updated["format"],
        size_bytes=updated["size_bytes"],
        row_count=updated.get("row_count"),
        created_at=updated.get("created_at"),
    )


@router.delete("/files/{file_id}", status_code=204)
async def delete_file(
    file_id: int,
    user: dict = Depends(current_user),
    store: SqliteStore = Depends(get_store),
):
    """Delete a file (ownership enforced)."""
    user_id = user["id"]
    file_record = await store.get_file(file_id, user_id)
    if file_record is None:
        raise HTTPException(status_code=404, detail="File not found")

    # Delete from disk
    storage_path = file_record.get("storage_path")
    if storage_path and os.path.exists(storage_path):
        os.unlink(storage_path)

    # Delete from DB
    await store.delete_file(file_id, user_id)
    return None