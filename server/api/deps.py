"""FastAPI dependencies for authentication and database access.

``current_user`` is the primary dependency — it reads the session cookie,
computes the token hash, looks up the session in SQLite, and returns
the authenticated user (or raises 401).
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import Cookie, Depends, HTTPException, Request, status

from server.api import store as api_store
from server.services.auth_service import hash_token
from server.services.sqlite_store import SqliteStore

logger = logging.getLogger(__name__)

# Machine code and copy for the mandatory-lock refusal (S2). The 403 alone
# cannot say WHY: the mode gate and the CSRF guard answer 403 too, so the body
# carries a code the client switches on and a sentence it never parses.
LOCK_REQUIRED_CODE = "lock_required"
LOCK_REQUIRED_DETAIL = (
    "Tu perfil necesita una contraseña antes de poder ver los datos."
)


async def get_store() -> SqliteStore:
    """Return the global SqliteStore instance.

    Set during app lifespan in ``server/api/main.py``.
    """
    s = api_store._store
    if s is None:
        raise HTTPException(status_code=503, detail="Database not ready")
    return s


async def current_user(
    request: Request,
    store: SqliteStore = Depends(get_store),
) -> dict[str, Any]:
    """Extract and validate the current user from the session cookie.

    Flow:
    1. Read ``session_id`` cookie
    2. SHA-256 the raw token
    3. SELECT user JOIN auth_sessions WHERE expires_at > now AND token_hash = ?
    4. Return user dict on success, raise 401 on failure

    Returns:
        User dict with keys ``id``, ``email``, ``password_hash``, ``created_at``.

    Raises:
        HTTPException(401) if the cookie is missing, expired, or invalid.
    """
    raw_token: str | None = request.cookies.get("session_id")
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )

    token_hash = hash_token(raw_token)
    session = await store.get_auth_session_by_token_hash(token_hash)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired or invalid",
        )

    user = await store.get_user_by_id(session["user_id"])
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found",
        )

    # Real last activity (T2/D8): the store only writes when the current mark is
    # older than the threshold, so a polling page cannot turn every request into
    # a write. Bookkeeping must never break an otherwise valid request, so a
    # failure here is logged and the request continues.
    try:
        await store.touch_auth_session(token_hash)
    except Exception:
        logger.warning("Failed to record session activity", exc_info=True)

    return user


async def require_local_lock(
    user: dict[str, Any] = Depends(current_user),
    store: SqliteStore = Depends(get_store),
) -> None:
    """Refuse the data routers while the local profile has no password (S1/S2).

    The local lock stopped being optional: a local profile that has not set a
    password yet must not be served the app's data, and the refusal has to come
    from the server -- a screen that hides a route is not access control.

    Wraps ``current_user``, so an unauthenticated call is still answered with
    401 before this runs; only an authenticated LOCAL request becomes a 403.
    The body carries the machine code ``lock_required`` because the status
    alone cannot say why (the mode gate and the CSRF guard also answer 403).

    Two things this guard deliberately does NOT do:

    * It never reads ``lock_step_answered``. That column is the onboarding
      wizard's navigation state ("the step was offered and answered"), so a
      profile that chose "not now" before this rule existed would still be let
      through -- exactly the hole the rule closes (S3). The absence of
      ``password_hash`` is the only fact that means "unlocked".
    * It never touches a hosted account. ``kind`` is deliberately absent from
      ``get_user_by_id``'s column list, so the machine's single local row is
      the discriminator: when the session's user is not that row, there is
      nothing to gate and the request continues untouched.
    """
    local = await store.get_local_user()
    if local is None or local["id"] != user["id"]:
        return

    if user["password_hash"] is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": LOCK_REQUIRED_CODE,
                "message": LOCK_REQUIRED_DETAIL,
            },
        )
