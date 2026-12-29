"""FastAPI application entrypoint for Datara server.

Sets up the app with lifespan management (migrations, session cleanup,
background tasks), CORS, static file serving, and all API routers.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from server.api import store as api_store
from server.api import event_bus as api_event_bus
from server.api.routers import (
    activity,
    app_config,
    archive,
    auth,
    chat,
    crossings,
    data_folder,
    export,
    files,
    privacy,
    releases,
    sessions,
    settings,
    usage,
)
from server.api.csrf_guard import DEVELOPMENT_ORIGINS, install_csrf_origin_guard
from server.api.deps import require_local_lock
from server.api.upload_guard import install_upload_guard
from server.db_path import resolve_db_path
from server.logging_setup import configure_logging
from server.migrate import apply_migrations
from server.version import APP_VERSION
from server.resources import resource_path
from server.services.sandbox_local import sweep_orphan_sandbox_dirs
from server.services.session_cleanup import (
    purge_due_deletions,
    start_background_sweep,
    sweep_expired,
    sweep_expired_attempts,
)
from server.services.sqlite_store import SqliteStore

logger = logging.getLogger(__name__)

_cleanup_task: asyncio.Task | None = None
_sandbox_sweep_task: asyncio.Task | None = None


def _start_background_orphan_sweep() -> asyncio.Task:
    """Start a background task that sweeps orphan sandbox dirs every hour."""

    async def _loop():
        while True:
            await asyncio.sleep(3600)
            try:
                removed = sweep_orphan_sandbox_dirs()
                if removed:
                    logger.info("Background sandbox sweep removed %d dir(s)", removed)
            except Exception:
                logger.exception("Background sandbox orphan sweep failed")

    return asyncio.create_task(_loop(), name="sandbox-orphan-sweep")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Run on startup and shutdown.

    Startup:
    1. Connect to SQLite and apply pending migrations
    2. Sweep expired auth sessions
    3. Sweep orphan sandbox temp dirs
    4. Start hourly background session sweep and sandbox orphan sweep

    Shutdown:
    1. Cancel background tasks
    2. Close database connection
    """
    global _cleanup_task, _sandbox_sweep_task

    # Step 0: logging. No module configures it, so without this the app's
    # ``logger.info`` records fall through to a handler-less root logger and
    # vanish (the console mailer's link was the first casualty). No-op when a
    # host already owns the root logger.
    configure_logging()

    # Step 0b: freeze the data-folder decision this boot started with, before
    # any request can write a pointer. The first-run PUT guard reads this, not
    # the live pointer, so a boot that began undecided may still replace its own
    # choice on the confirmation screen (S7); a boot that started decided keeps
    # answering 409.
    data_folder.record_boot_decision(app)

    # Step 1: database setup
    # Design: the DB lives in the per-user data directory for this operating
    # system (outside the repo; see server.db_path), or in the pre-F3
    # ``~/.datara`` location when a database already exists there. Either way it
    # is configurable via DATARA_DB_PATH. The parent directory may not exist on a
    # fresh machine — create it before connecting.
    # resolve_db_path is the single source of truth: it expands ``~`` so the
    # store and its key file always agree on the directory.
    db_path = resolve_db_path()
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    store = SqliteStore(db_path=db_path)
    await store.connect()
    api_store._store = store

    # Initialize the in-memory event bus for real-time session updates
    from server.services.events import EventBus

    api_event_bus.bus = EventBus()
    logger.info("Event bus initialized")

    # Apply pending migrations (sync — uses sqlite3 directly)
    try:
        apply_migrations(db_path)
        logger.info("Migrations applied successfully")
    except Exception:
        logger.exception("Migration failed — continuing with existing schema")

    # Re-encrypt legacy plaintext API keys (idempotent; never logs key material)
    try:
        re_encrypted = await store.encrypt_legacy_api_keys()
        if re_encrypted:
            logger.info("Encrypted %d legacy plaintext API key row(s)", re_encrypted)
    except Exception:
        logger.exception("Legacy API key re-encryption sweep failed")

    # Step 2: sweep expired sessions
    try:
        swept = await sweep_expired(store)
        if swept:
            logger.info("Swept %d expired session(s) on startup", swept)
    except Exception:
        logger.exception("Startup session sweep failed")

    # Step 2b: purge accounts past their deletion deadline (T3)
    try:
        purged = await purge_due_deletions(store)
        if purged:
            logger.info("Purged %d due account(s) on startup", purged)
    except Exception:
        logger.exception("Startup account purge failed")

    # Step 2c: drop auth attempt counters past the rate-limit window (F9/S4)
    try:
        swept_attempts = await sweep_expired_attempts(store)
        if swept_attempts:
            logger.info(
                "Swept %d expired auth attempt(s) on startup", swept_attempts
            )
    except Exception:
        logger.exception("Startup auth attempt sweep failed")

    # Step 3: sweep orphan sandbox temp dirs
    try:
        removed = sweep_orphan_sandbox_dirs()
        if removed:
            logger.info("Swept %d orphan sandbox dir(s) on startup", removed)
    except Exception:
        logger.exception("Startup sandbox orphan sweep failed")

    # Step 4: start background hourly tasks
    try:
        _cleanup_task = await start_background_sweep(store)
        logger.info("Background session sweep started (interval: 3600s)")
    except Exception:
        logger.exception("Failed to start background session sweep")

    try:
        _sandbox_sweep_task = _start_background_orphan_sweep()
        logger.info("Background sandbox orphan sweep started (interval: 3600s)")
    except Exception:
        logger.exception("Failed to start background sandbox orphan sweep")

    # Step 5: flag allowed models with no price entry. This is a WARNING, not
    # a gate: .env.example itself ships an unpriced slug, so failing startup
    # would break a copy-paste setup. The chat surface already reports such a
    # turn's cost honestly as unavailable; this is the operator-facing signal
    # that the price map needs the entry.
    try:
        from server.services.llm_openai import unpriced_models

        unpriced = unpriced_models(settings.ALLOWED_MODELS)
        if unpriced:
            logger.warning(
                "Allowed models with no price entry (their turns will show "
                "'costo no disponible'): %s",
                ", ".join(unpriced),
            )
    except Exception:
        logger.exception("Unpriced allowed-model check failed")

    yield

    # Shutdown
    if _cleanup_task is not None:
        _cleanup_task.cancel()
        try:
            await _cleanup_task
        except asyncio.CancelledError:
            pass
    if _sandbox_sweep_task is not None:
        _sandbox_sweep_task.cancel()
        try:
            await _sandbox_sweep_task
        except asyncio.CancelledError:
            pass
    await store.close()
    api_store._store = None


app = FastAPI(
    title="Datara",
    version=APP_VERSION,
    lifespan=lifespan,
)

# Body-size guard for the multipart upload route. Register it BEFORE CORS:
# Starlette's most-recently-added middleware is the outermost, so installing
# the guard first leaves CORSMiddleware outermost and its headers apply to the
# guard's 413/411 responses (the Vite dev origin needs them).
install_upload_guard(app)

# Origin/CSRF guard (F9/S2). Registered before CORS so CORS stays outermost
# and its headers still apply to the guard's 403 responses. It refuses a
# state-changing /api/* request whose Origin/Referer is not a trusted origin.
install_csrf_origin_guard(app)

# CORS — allow the dev/localhost origins (same tuple the CSRF guard trusts)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(DEVELOPMENT_ORIGINS),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include routers.
#
# The lock is mandatory (S1/S2), so it is charged here, where every data route
# passes, instead of once per handler: one forgotten endpoint would be one open
# door. ``require_local_lock`` answers 403 ``lock_required`` for a local profile
# with no password and lets every other session through, so those routers keep
# their existing per-route auth untouched.
#
# The four routers left ungated are the WALL and its identity/state surfaces,
# and they stay reachable on purpose:
#   * auth         -- login, register, the local-profile status/open/lock/rescue
#                     routes: a wall nobody can knock on is a locked-out install.
#   * data_folder  -- which folder the data lives in, needed before any data
#                     route can make sense (and by first run).
#   * app_config   -- deployment state (mode, version) the SPA reads to boot and
#                     to choose which screen to show.
#   * releases     -- the read-only "is there a new version" check, which serves
#                     no profile data.
app.include_router(app_config.router)
app.include_router(auth.router)
app.include_router(data_folder.router)
_LOCK_GATE = [Depends(require_local_lock)]
app.include_router(sessions.router, dependencies=_LOCK_GATE)
app.include_router(settings.router, dependencies=_LOCK_GATE)
app.include_router(files.router, dependencies=_LOCK_GATE)
app.include_router(privacy.router, dependencies=_LOCK_GATE)
app.include_router(releases.router)
app.include_router(crossings.router, dependencies=_LOCK_GATE)
app.include_router(chat.router, dependencies=_LOCK_GATE)
app.include_router(archive.router, dependencies=_LOCK_GATE)
app.include_router(activity.router, dependencies=_LOCK_GATE)
app.include_router(usage.router, dependencies=_LOCK_GATE)
app.include_router(export.router, dependencies=_LOCK_GATE)

# Mount static files (for production, serve built frontend here). Resolved
# through server.resources so the frozen desktop build serves the frontend
# PyInstaller unpacked instead of a path relative to this module.
static_dir = resource_path("web", "dist")


# The cache policy the frontend is served with. Vite writes every build
# artifact under ``assets/`` with a content hash in its name, so those may be
# cached forever: if the content changes, the name changes, and a stale entry
# can never be served. Every other answer -- ``index.html`` above all, and every
# client route that falls back to it -- is name-stable and must be revalidated.
# ``no-cache`` does NOT mean "do not store": it means "ask before reusing",
# which the ETag already in place answers with a bodyless 304.
_HASHED_ASSETS = "assets/"
_INDEX_HTML = "index.html"
_IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
_REVALIDATE_CACHE = "no-cache"


class SPAStaticFiles(StaticFiles):
    """StaticFiles with an SPA fallback and an explicit cache policy.

    Client-side routes (/login, /app/files, ...) don't exist on disk, so a
    full reload or deep link would 404. Any unknown NON-API path is answered
    with index.html so the SPA boots and the router takes over. Unknown API
    paths still return their normal 404.

    The cache policy has to be STATED, because silence is not neutral: with
    only ``last-modified``/``etag`` the browser applies its own heuristic and
    can keep an old ``index.html`` -- the file that names the hashed bundles --
    so a deploy stays invisible until the analyst forces a hard reload (found
    during F4's live validation).
    """

    async def get_response(self, path: str, scope):
        # What actually gets served: the requested path, or the shell after a
        # fallback. The cache header follows THIS, not what was asked for, so a
        # missing ``assets/...`` path answers with a shell that stays
        # revalidated instead of freezing a copy of it under an asset URL.
        served = path
        try:
            response = await super().get_response(path, scope)
        except HTTPException as exc:
            # StaticFiles RAISES HTTPException(404) when the file is missing.
            if exc.status_code == 404 and not path.startswith("api/"):
                served = _INDEX_HTML
                response = await super().get_response(served, scope)
            else:
                raise
        if response.status_code == 404 and not path.startswith("api/"):
            served = _INDEX_HTML
            response = await super().get_response(served, scope)
        response.headers["cache-control"] = (
            _IMMUTABLE_CACHE if served.startswith(_HASHED_ASSETS) else _REVALIDATE_CACHE
        )
        return response


if static_dir.exists():
    app.mount("/", SPAStaticFiles(directory=str(static_dir), html=True), name="static")
else:
    logger.info("Static directory not found at %s — frontend not mounted", static_dir)