"""SQLite store with aiosqlite connection management and CRUD operations.

Every user-scoped query filters by ``user_id`` to enforce
the cross-cutting multiuser isolation requirement.
"""

from __future__ import annotations

import hashlib
import logging
import sqlite3
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import aiosqlite

from core.errors import DuplicateError, NotFoundError
from server.db_path import resolve_db_path
from server.services.auth_service import normalize_email
from server.services.crypto import SecretBox

logger = logging.getLogger(__name__)

DATARA_DB_PATH = resolve_db_path()

# D2 (T2): the user-agent header is caller-controlled and unbounded, and the
# sessions list only needs enough of it to say "Chrome en Windows".
USER_AGENT_MAX_LENGTH = 120

# D8 (T2): a session's last activity is rewritten at most once per this many
# seconds, so a polling page (the chat) cannot turn every request into a write.
ACTIVITY_TOUCH_SECONDS = 300

# Default title for a chat session created without one. This is user-facing
# copy, so it follows the neutral-Spanish rule in AGENTS.md. It is kept as a
# local literal rather than imported from ``server.api.routers.sessions``
# because that router imports this store module; importing it back would create
# an import cycle. Keep in sync with ``DEFAULT_SESSION_TITLE`` there.
DEFAULT_SESSION_TITLE = "Chat nuevo"

# ── Accent folding ───────────────────────────────────────────────────────────
# SQLite's ``lower()`` is ASCII-only and SQLite has no ``unaccent``; migrations
# here are ``.sql``-only, so an accent-folded column cannot be backfilled in
# SQL. Archive name search instead calls this Python UDF, which preserves the
# previous client-side behavior ("REGION" matches "región").
_ACCENT_FOLD_TABLE = str.maketrans(
    {
        "á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ü": "u", "ñ": "n",
        "Á": "a", "É": "e", "Í": "i", "Ó": "o", "Ú": "u", "Ü": "u", "Ñ": "n",
    }
)


def _unaccent(value: Any) -> Any:
    """Lowercase plus strip Spanish diacritics; other characters unchanged.

    Registered as the deterministic SQLite UDF ``unaccent`` in ``connect()``.
    ``None`` passes through so scanning a NULL name never raises.
    """
    if value is None:
        return None
    if not isinstance(value, str):
        value = str(value)
    return value.translate(_ACCENT_FOLD_TABLE).lower()


class SqliteStore:
    """Async SQLite store wrapping aiosqlite.

    Opens a single connection (WAL mode, foreign keys on) and provides
    CRUD helpers for every model.  All user-scoped queries include an
    ``AND user_id = ?`` filter.
    """

    def __init__(self, db_path: str | None = None) -> None:
        # Resolve here too, so a caller passing a raw unexpanded path directly
        # can never split the DB from its key file. ``resolve_db_path(None)``
        # would re-read the env var at call time, so keep the module constant
        # for the default and only expand an explicit path.
        self._db_path = resolve_db_path(db_path) if db_path else DATARA_DB_PATH
        # Resolve the encryption key from this store's own DB location, never
        # from a module-level path. API keys are encrypted/decrypted at this
        # boundary so consumers keep seeing plaintext.
        self._secret_box = SecretBox.for_store(self._db_path)
        self._conn: aiosqlite.Connection | None = None

    async def connect(self) -> None:
        """Open the database connection and set PRAGMAs."""
        self._conn = await aiosqlite.connect(self._db_path)
        self._conn.row_factory = aiosqlite.Row
        await self._conn.execute("PRAGMA journal_mode=WAL")
        await self._conn.execute("PRAGMA foreign_keys=ON")
        # Accent folding for archive name search (see `_unaccent`). The SQLite
        # build has no `unaccent`, so the fold is a Python UDF.
        await self._conn.create_function(
            "unaccent", 1, _unaccent, deterministic=True
        )

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    @property
    def conn(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("SqliteStore not connected — call connect() first")
        return self._conn

    # ── Users ────────────────────────────────────────────────────────────────────

    async def create_user(
        self,
        email: str,
        password_hash: str,
        name: str | None = None,
        terms_version: str | None = None,
    ) -> dict[str, Any]:
        """Insert a new user and return the full row.

        The email is normalized first (S4/S5), so the stored identity never
        depends on capitalization or surrounding spaces. ``name`` is the
        optional display name chosen at signup (register-experience S2),
        already normalized by the caller; ``None`` stores SQL NULL, which reads
        back as the email-derived fallback. ``terms_version`` is the terms of
        use version the person accepted (terms-of-use S6): ``None`` records no
        acceptance, and any other value stamps the same clock the row's
        ``created_at`` uses, so both dates stay comparable. Raises
        ``DuplicateError`` if the email already exists.
        """
        email = normalize_email(email)
        try:
            cursor = await self.conn.execute(
                "INSERT INTO users "
                "(email, password_hash, name, terms_version, terms_accepted_at) "
                "VALUES (?, ?, ?, ?, "
                "CASE WHEN ? IS NULL THEN NULL ELSE datetime('now') END)",
                (email, password_hash, name, terms_version, terms_version),
            )
            await self.conn.commit()
            row_id = cursor.lastrowid
            row = await self.conn.execute_fetchall(
                "SELECT id, email, name, password_hash, created_at, "
                "pending_deletion_at, email_verified_at FROM users WHERE id = ?",
                (row_id,),
            )
            return dict(row[0])
        except aiosqlite.IntegrityError:
            raise DuplicateError(f"email already exists: {email}")

    async def create_local_user(self, name: str) -> dict[str, Any]:
        """Insert the single local profile and return the full row (F1/T2b).

        A local profile has no email and no password (D1/D5): the name is the
        whole identity, already normalized by the caller. Only one may exist
        per database, and that ceiling is a partial unique index in migration
        0015 rather than a check here, so two simultaneous first-boot requests
        cannot both win. Raises ``DuplicateError`` when a local profile is
        already present.
        """
        try:
            cursor = await self.conn.execute(
                "INSERT INTO users (kind, name) VALUES ('local', ?)",
                (name,),
            )
            await self.conn.commit()
            row_id = cursor.lastrowid
            rows = await self.conn.execute_fetchall(
                "SELECT id, email, name, password_hash, created_at, "
                "pending_deletion_at, email_verified_at FROM users WHERE id = ?",
                (row_id,),
            )
            return dict(rows[0])
        except aiosqlite.IntegrityError:
            raise DuplicateError("a local profile already exists")

    async def get_local_user(self) -> dict[str, Any] | None:
        """Return the machine's single local profile, or None (F1/T2b, L10).

        There is at most one local row (S1; the partial unique index in
        migration 0015 enforces it), so ``ORDER BY id LIMIT 1`` makes the
        oldest row win: the first-created profile stays the one the app opens
        even if a future write path ever loosened that index.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT id, email, name, password_hash, local_rescue_hash, "
            "lock_step_answered, created_at, pending_deletion_at, "
            "email_verified_at, tutorial_seen FROM users "
            "WHERE kind = 'local' ORDER BY id LIMIT 1",
        )
        return dict(rows[0]) if rows else None

    async def has_hosted_accounts(self) -> bool:
        """Whether the database holds at least one email account (F1/T3, D3).

        The local profile is only OFFERED on an empty database (D3): an install
        that already has email accounts keeps its login. Any hosted row counts,
        including one scheduled for deletion, because it still owns data and
        can still sign in. An existence check -- the first row is enough, the
        count is not the question.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT 1 FROM users WHERE kind = 'hosted' LIMIT 1"
        )
        return bool(rows)

    async def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        """Look up a user by email, case- and space-insensitively (S4/S5).

        Normalizes the input and matches with ``COLLATE NOCASE``: the first
        guard is the write-side normalization, the second is the query, so a
        row written outside the router boundary still resolves. Returns None if
        not found.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT id, email, name, password_hash, created_at, "
            "pending_deletion_at, email_verified_at, tutorial_seen FROM users "
            "WHERE email = ? COLLATE NOCASE",
            (normalize_email(email),),
        )
        return dict(rows[0]) if rows else None

    async def get_user_by_id(self, user_id: int) -> dict[str, Any] | None:
        rows = await self.conn.execute_fetchall(
            "SELECT id, email, name, password_hash, created_at, "
            "pending_deletion_at, email_verified_at, tutorial_seen "
            "FROM users WHERE id = ?",
            (user_id,),
        )
        return dict(rows[0]) if rows else None

    async def mark_tutorial_seen(self, user_id: int) -> bool:
        """Record that the profile already went through the guided tour (F4/T1).

        The tour is for a NEW account (S3/D9), so the flag is read on entering
        ``/app`` and written by the one route that marks it as seen. It is
        deliberately NOT scoped to ``kind = 'local'``, unlike the lock-step
        helpers: this flag belongs to every profile, and a freshly created
        hosted account is a new account too.

        Idempotent: the ``tutorial_seen = 0`` predicate makes a second call a
        no-op instead of rewriting the row, so the return value really means
        "the flag went from unseen to seen in this call". Returns True if a row
        changed, False if the user does not exist or was already marked.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET tutorial_seen = 1 "
            "WHERE id = ? AND tutorial_seen = 0",
            (user_id,),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def update_user_name(self, user_id: int, name: str | None) -> bool:
        """Write the user-chosen display name (T1/D3).

        ``name`` is already normalized by the caller and is ``None`` when the
        user cleared it, which restores the email-derived fallback. Returns
        True if the user existed.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET name = ? WHERE id = ?",
            (name, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def update_user_password(self, user_id: int, password_hash: str) -> bool:
        """Replace a user's stored password hash.

        Returns True if a row changed, False if the user does not exist.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (password_hash, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def set_local_lock(
        self, user_id: int, password_hash: str, rescue_hash: str
    ) -> bool:
        """Turn the optional lock on, storing password and rescue hashes (F1/T4).

        Both values are already hashed by the caller (D4): the password with
        bcrypt, the one-time rescue key with SHA-256. Turning the lock on also
        answers the optional lock step (F1/T3, D1): the step is offered so the
        profile is protected, and a locked profile has answered it. Scoped to
        ``kind = 'local'`` so the hosted path can never be locked through this
        helper. Returns True if a row changed.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET password_hash = ?, local_rescue_hash = ?, "
            "lock_step_answered = 1 WHERE id = ? AND kind = 'local'",
            (password_hash, rescue_hash, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def set_local_rescue_hash(self, user_id: int, rescue_hash: str) -> bool:
        """Replace the outstanding rescue-key hash, and nothing else (F1/T4).

        The rescue route overwrites the hash of the key it just accepted, so
        that key stops working (D4): rotation is the whole point. Scoped to
        ``kind = 'local'``. Returns True if a row changed.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET local_rescue_hash = ? "
            "WHERE id = ? AND kind = 'local'",
            (rescue_hash, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def set_local_password(self, user_id: int, password_hash: str) -> bool:
        """Replace the local lock's password hash (F1/T4).

        Scoped to ``kind = 'local'`` so a hosted account can never be rewritten
        through the local-lock path. Returns True if a row changed.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET password_hash = ? "
            "WHERE id = ? AND kind = 'local'",
            (password_hash, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def mark_email_verified(self, user_id: int) -> bool:
        """Stamp the address as proven, and never un-stamp it (D7).

        ``COALESCE`` makes it idempotent: the first proof wins and a second one
        keeps that date, so redeeming another token cannot rewrite history. It
        is also how a password reset ends up verifying the address -- receiving
        the link at that mailbox proves the same thing. Returns True if the user
        existed.
        """
        cursor = await self.conn.execute(
            "UPDATE users "
            "SET email_verified_at = COALESCE(email_verified_at, datetime('now')) "
            "WHERE id = ?",
            (user_id,),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def request_user_deletion(
        self, user_id: int, grace_days: int = 7
    ) -> bool:
        """Schedule an account purge ``grace_days`` from now (S3).

        Writes the PURGE DEADLINE into ``pending_deletion_at`` (D1). Calling it
        again pushes the deadline out. Returns True if the user existed.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET pending_deletion_at = datetime('now', ? || ' days') "
            "WHERE id = ?",
            (str(grace_days), user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def cancel_user_deletion(self, user_id: int) -> bool:
        """Clear a scheduled purge so the account survives (S3).

        Returns True if the user existed.
        """
        cursor = await self.conn.execute(
            "UPDATE users SET pending_deletion_at = NULL WHERE id = ?",
            (user_id,),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def list_due_deletion_user_ids(self) -> list[int]:
        """User ids whose deletion deadline already passed (D1)."""
        rows = await self.conn.execute_fetchall(
            "SELECT id FROM users "
            "WHERE pending_deletion_at IS NOT NULL "
            "AND pending_deletion_at <= datetime('now') "
            "ORDER BY id",
        )
        return [row[0] for row in rows]

    async def purge_due_user(self, user_id: int) -> bool:
        """Delete a user row only while its deletion is still due (S10, D1).

        The ``DELETE`` re-checks the deadline in the same statement instead of
        trusting the sweep's earlier listing, so an account that was cancelled
        or rescheduled in between is kept (cancel-vs-purge race). Every child
        table cascades; the caller removes uploads from disk separately and
        best-effort (D5/D7). Returns True if a row was deleted.
        """
        cursor = await self.conn.execute(
            "DELETE FROM users "
            "WHERE id = ? "
            "AND pending_deletion_at IS NOT NULL "
            "AND pending_deletion_at <= datetime('now')",
            (user_id,),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def delete_local_user(self, user_id: int) -> bool:
        """Delete the local profile row so first-run can create a new one (S3).

        The immediate, deliberate counterpart of ``purge_due_user``: the
        start-over action deletes NOW, so there is no grace deadline to check.
        Scoped to ``kind = 'local'`` so a hosted account can never be removed
        through this path (S3). Every child table cascades through the
        ``users`` foreign key, exactly like the deferred purge; the caller
        removes the upload bytes separately and best-effort. Returns True if
        the local profile row was deleted.
        """
        cursor = await self.conn.execute(
            "DELETE FROM users WHERE id = ? AND kind = 'local'",
            (user_id,),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def delete_all_auth_sessions(self, user_id: int) -> int:
        """Delete every auth session of a user (D3). Returns rows deleted."""
        cursor = await self.conn.execute(
            "DELETE FROM auth_sessions WHERE user_id = ?", (user_id,)
        )
        await self.conn.commit()
        return cursor.rowcount

    # ── Auth Sessions ────────────────────────────────────────────────────────────

    async def create_auth_session(
        self,
        user_id: int,
        token_hash: str,
        ttl_seconds: int = 28800,
        user_agent: str | None = None,
    ) -> dict[str, Any]:
        """Create a new auth session row.

        ``user_agent`` is stored truncated to ``USER_AGENT_MAX_LENGTH`` (D2);
        an empty value is stored as NULL, since it says no more than a missing
        one. No IP address is ever stored.

        Returns the full row (id, user_id, token_hash, created_at, expires_at,
        last_seen_at, user_agent).
        """
        stored_user_agent = user_agent[:USER_AGENT_MAX_LENGTH] if user_agent else None
        cursor = await self.conn.execute(
            "INSERT INTO auth_sessions "
            "(user_id, token_hash, expires_at, user_agent) "
            "VALUES (?, ?, datetime('now', ? || ' seconds'), ?)",
            (user_id, token_hash, str(ttl_seconds), stored_user_agent),
        )
        await self.conn.commit()
        row_id = cursor.lastrowid
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, token_hash, created_at, expires_at, last_seen_at, "
            "user_agent "
            "FROM auth_sessions WHERE id = ?",
            (row_id,),
        )
        return dict(rows[0])

    async def get_auth_session_by_id(
        self,
        user_id: int,
        session_id: int,
    ) -> dict[str, Any] | None:
        """Return one session of that user, or None.

        Owner-scoped: an id owned by somebody else is indistinguishable from an
        id that does not exist, so the caller cannot probe for other users'
        sessions (the router answers 404 either way).
        """
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, token_hash, user_agent, created_at, expires_at, "
            "last_seen_at "
            "FROM auth_sessions WHERE id = ? AND user_id = ?",
            (session_id, user_id),
        )
        return dict(rows[0]) if rows else None

    async def list_auth_sessions(
        self,
        user_id: int,
        current_token_hash: str,
    ) -> list[dict[str, Any]]:
        """List a user's live sessions, most recent activity first.

        ``token_hash`` is deliberately never returned: the caller identifies the
        row it is asking from through ``is_current`` (D3), which is the only
        thing the API needs to expose. Expired rows are filtered here as well as
        by the hourly sweep, so a session can never be listed as usable when it
        is not.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_agent, created_at, last_seen_at, "
            "(token_hash = ?) AS is_current "
            "FROM auth_sessions "
            "WHERE user_id = ? AND expires_at > datetime('now') "
            "ORDER BY last_seen_at DESC, id DESC",
            (current_token_hash, user_id),
        )
        return [{**dict(row), "is_current": bool(row["is_current"])} for row in rows]

    async def activity_summary(
        self, user_id: int, month_start: str, feed_limit: int = 10
    ) -> dict[str, Any]:
        """Read-only activity log for one user (T6): a mixed feed + month counts.

        Computed live from existing tables, so rows deleted with their chat
        disappear from it (S6). ``month_start`` is a ``YYYY-MM-DD HH:MM:SS`` UTC
        string compared lexically, the same format SQLite stores.
        """
        feed = await self.conn.execute_fetchall(
            "SELECT kind, title, at FROM ("
            " SELECT 'chat' AS kind, title, created_at AS at"
            "   FROM chat_sessions WHERE user_id = ?"
            " UNION ALL"
            " SELECT 'file', filename, created_at FROM files WHERE user_id = ?"
            " UNION ALL"
            " SELECT 'archive', name, created_at FROM archives WHERE user_id = ?"
            ") ORDER BY at DESC, kind LIMIT ?",
            (user_id, user_id, user_id, feed_limit),
        )
        counts = await self.conn.execute_fetchall(
            "SELECT"
            " (SELECT COUNT(*) FROM chat_sessions"
            "   WHERE user_id = :u AND created_at >= :m) AS chats,"
            " (SELECT COUNT(*) FROM messages"
            "   WHERE user_id = :u AND role = 'assistant' AND code IS NOT NULL"
            "   AND created_at >= :m) AS analyses,"
            " (SELECT COUNT(*) FROM files"
            "   WHERE user_id = :u AND created_at >= :m) AS files,"
            " (SELECT COALESCE(SUM(row_count), 0) FROM files"
            "   WHERE user_id = :u AND created_at >= :m) AS rows,"
            " (SELECT COUNT(*) FROM archives"
            "   WHERE user_id = :u AND created_at >= :m) AS archives",
            {"u": user_id, "m": month_start},
        )
        return {
            "events": [dict(r) for r in feed],
            "month": dict(counts[0]),
        }

    async def usage_months(
        self, user_id: int, current_month: str
    ) -> list[dict[str, Any]]:
        """Read-only monthly consumption for one user (T4), newest first.

        The series always carries ``current_month`` (``YYYY-MM``) plus every
        earlier month that has messages or archives, capped at 12 entries.
        Tokens and analyses come from ``messages`` (an analysis is an assistant
        message with non-null ``code``, the same criterion as ``activity_summary``);
        archives count every ``archives`` row of the month. The cost is
        none-propagating: one message with ``cost_usd IS NULL`` and tokens > 0
        makes the month ``cost_known=false`` with ``cost_usd=null``, never a
        partial sum. ``created_at`` is compared lexically on its ``YYYY-MM``
        prefix, the same format SQLite stores (D7).
        """
        rows = await self.conn.execute_fetchall(
            "WITH per_message AS ("
            " SELECT substr(created_at, 1, 7) AS month,"
            "   COALESCE(SUM(tokens_in), 0) AS tokens_in,"
            "   COALESCE(SUM(tokens_out), 0) AS tokens_out,"
            "   COALESCE(SUM(cost_usd), 0) AS cost_sum,"
            "   SUM(CASE WHEN role = 'assistant' AND code IS NOT NULL"
            "     THEN 1 ELSE 0 END) AS analyses,"
            "   SUM(CASE WHEN cost_usd IS NULL"
            "     AND (COALESCE(tokens_in, 0) > 0 OR COALESCE(tokens_out, 0) > 0)"
            "     THEN 1 ELSE 0 END) AS unpriced"
            " FROM messages WHERE user_id = :u GROUP BY month"
            "),"
            "per_archive AS ("
            " SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS archives"
            " FROM archives WHERE user_id = :u GROUP BY month"
            "),"
            "months AS ("
            " SELECT month FROM per_message"
            " UNION SELECT month FROM per_archive"
            " UNION SELECT :cur"
            ")"
            " SELECT months.month AS month,"
            "   COALESCE(per_message.tokens_in, 0) AS tokens_in,"
            "   COALESCE(per_message.tokens_out, 0) AS tokens_out,"
            "   COALESCE(per_message.cost_sum, 0) AS cost_sum,"
            "   COALESCE(per_message.analyses, 0) AS analyses,"
            "   COALESCE(per_archive.archives, 0) AS archives,"
            "   COALESCE(per_message.unpriced, 0) AS unpriced"
            " FROM months"
            " LEFT JOIN per_message ON per_message.month = months.month"
            " LEFT JOIN per_archive ON per_archive.month = months.month"
            " ORDER BY months.month DESC LIMIT 12",
            {"u": user_id, "cur": current_month},
        )
        return [
            {
                "month": row["month"],
                "tokens_in": row["tokens_in"],
                "tokens_out": row["tokens_out"],
                "cost_usd": None if row["unpriced"] else row["cost_sum"],
                "cost_known": not row["unpriced"],
                "analyses": row["analyses"],
                "archives": row["archives"],
            }
            for row in rows
        ]

    async def touch_auth_session(
        self,
        token_hash: str,
        min_interval_seconds: int = ACTIVITY_TOUCH_SECONDS,
    ) -> bool:
        """Record activity on a session, at most once per interval (D8).

        The threshold lives in the UPDATE itself, so two concurrent requests
        cannot read-modify-write the same row and an unknown or expired token
        simply matches nothing instead of raising. Returns True when the row was
        actually rewritten.
        """
        cursor = await self.conn.execute(
            "UPDATE auth_sessions SET last_seen_at = datetime('now') "
            "WHERE token_hash = ? "
            "AND last_seen_at < datetime('now', ?)",
            (token_hash, f"{int(min_interval_seconds) * -1} seconds"),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def delete_auth_session_row(self, user_id: int, session_id: int) -> int:
        """Delete one session by id, owner-scoped (D5). Returns rows deleted.

        The row is what makes the closed browser fail: its next authenticated
        request finds no session and gets a 401.
        """
        cursor = await self.conn.execute(
            "DELETE FROM auth_sessions WHERE id = ? AND user_id = ?",
            (session_id, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount

    async def pending_new_session_at(
        self,
        user_id: int,
        current_token_hash: str,
    ) -> str | None:
        """Return when the newest unacknowledged *other* live session that was
        created after this one was created, or None (D4/D9).

        Only younger sessions count (S6: "a session created after mine"): the
        mark is per user, so on the newest session every older one would
        otherwise be announced as a new session, dated before it existed.

        The acknowledgement mark is a session id, not a timestamp: ids are
        monotonic (``AUTOINCREMENT`` never reuses one), while these timestamps
        only have second granularity, so a login in the same second as an
        acknowledgement would otherwise be invisible forever. A NULL mark means
        the user never acknowledged anything, so any younger live session
        counts.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT id, created_at FROM auth_sessions "
            "WHERE user_id = ? AND token_hash != ? "
            "AND expires_at > datetime('now') "
            "AND id > (SELECT id FROM auth_sessions WHERE token_hash = ?) "
            "ORDER BY id DESC LIMIT 1",
            (user_id, current_token_hash, current_token_hash),
        )
        if not rows:
            return None
        newest_id = rows[0]["id"]
        newest_at = rows[0]["created_at"]

        seen = await self.conn.execute_fetchall(
            "SELECT sessions_notice_seen_session_id AS seen_id FROM users WHERE id = ?",
            (user_id,),
        )
        seen_id = seen[0]["seen_id"] if seen else None
        if seen_id is not None and newest_id <= seen_id:
            return None
        return newest_at

    async def mark_sessions_notice_seen(
        self,
        user_id: int,
        current_token_hash: str,
    ) -> None:
        """Acknowledge the new-session notice up to the newest other live
        session (D9).

        Storing the observed id rather than ``now`` keeps the acknowledgement
        idempotent and race-free: a session created after this call still has a
        higher id and will warn again, even inside the same second.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT COALESCE(MAX(id), 0) AS newest_id FROM auth_sessions "
            "WHERE user_id = ? AND token_hash != ? "
            "AND expires_at > datetime('now')",
            (user_id, current_token_hash),
        )
        await self.conn.execute(
            "UPDATE users SET sessions_notice_seen_session_id = ? WHERE id = ?",
            (rows[0]["newest_id"], user_id),
        )
        await self.conn.commit()

    async def get_auth_session_by_token_hash(
        self,
        token_hash: str,
    ) -> dict[str, Any] | None:
        """Look up a non-expired auth session by token_hash.

        Returns None if not found or expired.  This is the ONLY session
        lookup path — ``auth_sessions.id`` is never used for lookup.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, token_hash, created_at, expires_at, last_seen_at "
            "FROM auth_sessions "
            "WHERE token_hash = ? AND expires_at > datetime('now')",
            (token_hash,),
        )
        return dict(rows[0]) if rows else None

    async def delete_auth_session(self, token_hash: str) -> None:
        """Delete one auth session by token_hash (used at logout)."""
        await self.conn.execute(
            "DELETE FROM auth_sessions WHERE token_hash = ?",
            (token_hash,),
        )
        await self.conn.commit()

    async def delete_other_auth_sessions(
        self,
        user_id: int,
        keep_token_hash: str,
    ) -> int:
        """Delete a user's auth sessions except the one identified by token_hash.

        Used at password change: closes every other session while keeping the
        session that made the change alive. Returns the deleted row count.
        """
        cursor = await self.conn.execute(
            "DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?",
            (user_id, keep_token_hash),
        )
        await self.conn.commit()
        return cursor.rowcount

    async def sweep_expired_sessions(self) -> int:
        """Delete all expired auth sessions. Returns count of deleted rows."""
        cursor = await self.conn.execute(
            "DELETE FROM auth_sessions WHERE expires_at < datetime('now')",
        )
        await self.conn.commit()
        return cursor.rowcount

    # ── Auth Tokens ──────────────────────────────────────────────────────────────

    _AUTH_TOKEN_COLUMNS = (
        "id, user_id, token_hash, purpose, email, created_at, expires_at, used_at"
    )

    async def create_auth_token(
        self,
        user_id: int,
        token_hash: str,
        purpose: str,
        ttl_seconds: int,
        email: str | None = None,
    ) -> dict[str, Any]:
        """Issue a one-time token, retiring any live token of the same purpose.

        Asking for a new link must invalidate the previous one (D1): a person
        who clicks "resend" ends up with exactly one redeemable link, so an
        older mail cannot still be used. Only ``token_hash`` is stored -- the
        raw token exists solely in the mailed link. Returns the created row.
        """
        await self.conn.execute(
            "DELETE FROM auth_tokens "
            "WHERE user_id = ? AND purpose = ? AND used_at IS NULL",
            (user_id, purpose),
        )
        cursor = await self.conn.execute(
            "INSERT INTO auth_tokens "
            "(user_id, token_hash, purpose, email, expires_at) "
            "VALUES (?, ?, ?, ?, datetime('now', ? || ' seconds'))",
            (user_id, token_hash, purpose, email, str(ttl_seconds)),
        )
        await self.conn.commit()
        rows = await self.conn.execute_fetchall(
            f"SELECT {self._AUTH_TOKEN_COLUMNS} FROM auth_tokens WHERE id = ?",
            (cursor.lastrowid,),
        )
        return dict(rows[0])

    async def consume_auth_token(
        self,
        token_hash: str,
        purpose: str,
    ) -> dict[str, Any] | None:
        """Redeem a token exactly once, atomically (D2, D12).

        A single ``UPDATE`` proves existence, purpose, "not yet used" and "not
        expired", and stamps ``used_at`` in the same statement. That is what
        makes it one-shot even under two simultaneous clicks: only one UPDATE
        can return a row. Expiry is re-checked here rather than trusted to the
        sweep (D12). Returns the redeemed row, or None when the token is
        unknown, of another purpose, already used, or expired.
        """
        cursor = await self.conn.execute(
            "UPDATE auth_tokens SET used_at = datetime('now') "
            "WHERE token_hash = ? AND purpose = ? AND used_at IS NULL "
            "AND expires_at > datetime('now')",
            (token_hash, purpose),
        )
        await self.conn.commit()
        if cursor.rowcount == 0:
            return None
        rows = await self.conn.execute_fetchall(
            f"SELECT {self._AUTH_TOKEN_COLUMNS} FROM auth_tokens WHERE token_hash = ?",
            (token_hash,),
        )
        return dict(rows[0]) if rows else None

    async def invalidate_user_tokens(self, user_id: int, purpose: str) -> int:
        """Drop every still-redeemable token of a purpose. Returns rows deleted.

        Used after a success so no sibling link survives the act it belonged
        to, and by the sweep for hygiene.
        """
        cursor = await self.conn.execute(
            "DELETE FROM auth_tokens "
            "WHERE user_id = ? AND purpose = ? AND used_at IS NULL",
            (user_id, purpose),
        )
        await self.conn.commit()
        return cursor.rowcount

    async def sweep_expired_auth_tokens(self) -> int:
        """Delete tokens that can no longer be redeemed. Returns rows deleted.

        Expired ones are dead weight; used ones already failed the next
        redemption with the same answer, so keeping them proves nothing.
        """
        cursor = await self.conn.execute(
            "DELETE FROM auth_tokens "
            "WHERE expires_at < datetime('now') OR used_at IS NOT NULL",
        )
        await self.conn.commit()
        return cursor.rowcount

    def attempt_hmac_key(self) -> bytes:
        """The HMAC key the auth attempt limiter must use (F9/S4).

        Derived from the store's own secret (env var or the ``.secret_key``
        file next to the DB), so it is stable across restarts and never stored
        in the database itself.
        """
        return self._secret_box.attempt_hmac_key()

    # ── Auth Attempts (S4) ──────────────────────────────────────────────────────

    async def record_auth_attempt(
        self, key_hash: str, attempted_at: float
    ) -> None:
        """Append one attempt for a hashed limiter key (S4).

        ``key_hash`` is an HMAC-SHA256 digest of the limiter key (secret keyed),
        never the raw IP or email (privacy promise, ``rate_limit.hash_attempt_key``).
        ``attempted_at`` is wall-clock epoch seconds, so the window survives a
        restart.
        """
        await self.conn.execute(
            "INSERT INTO auth_attempts (key_hash, attempted_at) VALUES (?, ?)",
            (key_hash, attempted_at),
        )
        await self.conn.commit()

    async def list_auth_attempts(
        self, key_hash: str, since: float
    ) -> list[float]:
        """Timestamps for *key_hash* newer than *since*, oldest first (S4).

        The strict ``>`` matches the in-memory limiter's window boundary: an
        event exactly on the cutoff has left the window.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT attempted_at FROM auth_attempts "
            "WHERE key_hash = ? AND attempted_at > ? "
            "ORDER BY attempted_at ASC",
            (key_hash, since),
        )
        return [row[0] for row in rows]

    async def clear_auth_attempts(self, key_hash: str) -> int:
        """Forget every attempt for *key_hash* (a successful login). Returns rows."""
        cursor = await self.conn.execute(
            "DELETE FROM auth_attempts WHERE key_hash = ?",
            (key_hash,),
        )
        await self.conn.commit()
        return cursor.rowcount

    async def purge_auth_attempts(self, cutoff: float) -> int:
        """Delete attempts at or before *cutoff*. Returns rows deleted (hygiene)."""
        cursor = await self.conn.execute(
            "DELETE FROM auth_attempts WHERE attempted_at <= ?",
            (cutoff,),
        )
        await self.conn.commit()
        return cursor.rowcount

    # ── Chat Sessions ───────────────────────────────────────────────────────────

    async def list_chat_sessions(self, user_id: int) -> list[dict[str, Any]]:
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, title, created_at, updated_at "
            "FROM chat_sessions WHERE user_id = ? "
            "ORDER BY updated_at DESC",
            (user_id,),
        )
        return [dict(r) for r in rows]

    async def create_chat_session(
        self,
        session_id: str,
        user_id: int,
        title: str = DEFAULT_SESSION_TITLE,
    ) -> dict[str, Any]:
        cursor = await self.conn.execute(
            "INSERT INTO chat_sessions (id, user_id, title) VALUES (?, ?, ?)",
            (session_id, user_id, title),
        )
        await self.conn.commit()
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, title, created_at, updated_at "
            "FROM chat_sessions WHERE id = ?",
            (session_id,),
        )
        return dict(rows[0])

    async def get_chat_session(
        self,
        session_id: str,
        user_id: int,
    ) -> dict[str, Any] | None:
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, title, created_at, updated_at "
            "FROM chat_sessions WHERE id = ? AND user_id = ?",
            (session_id, user_id),
        )
        return dict(rows[0]) if rows else None

    async def delete_chat_session(self, session_id: str, user_id: int) -> int:
        """Delete a chat session owned by *user_id*.

        Returns the number of deleted rows: ``0`` when the session does not
        exist or belongs to another user (the caller uses that to decide
        whether a ``DELETED`` event should be published), ``1`` on success.
        """
        cursor = await self.conn.execute(
            "DELETE FROM chat_sessions WHERE id = ? AND user_id = ?",
            (session_id, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount

    # ── User Settings ────────────────────────────────────────────────────────────

    async def get_user_settings(self, user_id: int) -> dict[str, Any] | None:
        rows = await self.conn.execute_fetchall(
            "SELECT user_id, api_key_enc, default_model, provider_type, base_url, "
            "number_format, date_format, currency_symbol, open_behavior, updated_at "
            "FROM user_settings WHERE user_id = ?",
            (user_id,),
        )
        return self._decrypt_settings_row(dict(rows[0])) if rows else None

    async def get_export_settings(self, user_id: int) -> dict[str, Any] | None:
        """Return the caller's *non-secret* settings for the account export (T5).

        Deliberately narrower than :meth:`get_user_settings`: the encrypted API
        key and the configurable ``base_url`` are never selected, so a future
        refactor cannot accidentally stream credentials into the export zip.
        The stored preferences come back raw (NULL = not chosen); callers
        resolve them with ``effective_preferences``.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT default_model, provider_type, number_format, date_format, "
            "currency_symbol, open_behavior "
            "FROM user_settings WHERE user_id = ?",
            (user_id,),
        )
        return dict(rows[0]) if rows else None

    def _decrypt_settings_row(self, row: dict[str, Any]) -> dict[str, Any]:
        """Return a settings row with ``api_key_enc`` decrypted in place.

        Keeps the dict shape/keys identical; callers keep receiving the API
        key in plaintext.
        """
        row["api_key_enc"] = self._secret_box.decrypt(row.get("api_key_enc"))
        return row

    async def upsert_user_settings(
        self,
        user_id: int,
        *,
        api_key_enc: str | None = None,
        default_model: str | None = None,
        provider_type: str | None = None,
        base_url: str | None = None,
        number_format: str | None = None,
        date_format: str | None = None,
        currency_symbol: str | None = None,
        open_behavior: str | None = None,
        provider_type_provided: bool = False,
        base_url_provided: bool = False,
    ) -> dict[str, Any]:
        # None must keep meaning "leave the existing column untouched"; only a
        # provided key gets encrypted before it is bound to SQL. An empty
        # string is normalized to None so a caller passing "" cannot silently
        # overwrite a stored key with an encrypted empty value.
        if api_key_enc == "":
            api_key_enc = None
        encrypted_key = (
            self._secret_box.encrypt(api_key_enc)
            if api_key_enc is not None
            else None
        )
        await self.conn.execute(
            "INSERT INTO user_settings (user_id, api_key_enc, default_model, provider_type, base_url, "
            "number_format, date_format, currency_symbol, open_behavior, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) "
            "ON CONFLICT(user_id) DO UPDATE SET "
            "  api_key_enc = COALESCE(?, api_key_enc),"
            "  default_model = COALESCE(?, default_model),"
            "  provider_type = CASE WHEN ? THEN ? ELSE provider_type END,"
            "  base_url = CASE WHEN ? THEN ? ELSE base_url END,"
            "  number_format = COALESCE(?, number_format),"
            "  date_format = COALESCE(?, date_format),"
            "  currency_symbol = COALESCE(?, currency_symbol),"
            "  open_behavior = COALESCE(?, open_behavior),"
            "  updated_at = datetime('now')",
            (
                user_id, encrypted_key, default_model, provider_type, base_url,
                number_format, date_format, currency_symbol, open_behavior,
                encrypted_key, default_model,
                int(provider_type_provided), provider_type,
                int(base_url_provided), base_url,
                number_format, date_format, currency_symbol, open_behavior,
            ),
        )
        await self.conn.commit()
        rows = await self.conn.execute_fetchall(
            "SELECT user_id, api_key_enc, default_model, provider_type, base_url, "
            "number_format, date_format, currency_symbol, open_behavior, updated_at "
            "FROM user_settings WHERE user_id = ?",
            (user_id,),
        )
        return self._decrypt_settings_row(dict(rows[0]))

    async def encrypt_legacy_api_keys(self) -> int:
        """Encrypt any plaintext ``api_key_enc`` rows written before encryption.

        Idempotent: rows that already look like Fernet tokens are skipped, so
        this is safe to run on every boot. Returns the number of rows
        re-encrypted.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT user_id, api_key_enc FROM user_settings "
            "WHERE api_key_enc IS NOT NULL"
        )
        re_encrypted = 0
        for row in rows:
            value = row["api_key_enc"]
            if self._secret_box.is_encrypted(value):
                continue
            await self.conn.execute(
                "UPDATE user_settings SET api_key_enc = ? WHERE user_id = ?",
                (self._secret_box.encrypt(value), row["user_id"]),
            )
            re_encrypted += 1
        if re_encrypted:
            await self.conn.commit()
        return re_encrypted

    # ── Messages ──────────────────────────────────────────────────────────────

    async def create_message(
        self,
        user_id: int,
        chat_session: str,
        role: str,
        content_text: str,
        *,
        code: str | None = None,
        artifacts_json: str | None = None,
        model: str | None = None,
        provider: str | None = None,
        tokens_in: int | None = None,
        tokens_out: int | None = None,
        cost_usd: float | None = None,
    ) -> dict[str, Any]:
        """Insert a message and return the full row."""
        cursor = await self.conn.execute(
            "INSERT INTO messages (user_id, chat_session, role, content_text, "
            "code, artifacts_json, model, provider, tokens_in, tokens_out, cost_usd) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (user_id, chat_session, role, content_text, code, artifacts_json,
             model, provider, tokens_in, tokens_out, cost_usd),
        )
        await self.conn.commit()
        row_id = cursor.lastrowid
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, role, content_text, code, "
            "artifacts_json, model, provider, tokens_in, tokens_out, cost_usd, created_at "
            "FROM messages WHERE id = ?",
            (row_id,),
        )
        return dict(rows[0])

    async def list_messages(
        self,
        user_id: int,
        chat_session: str,
        *,
        limit: int | None = 50,
        before_id: int | None = None,
        ascending: bool = False,
    ) -> list[dict[str, Any]]:
        """List messages for a chat session with pagination.

        ``before_id``: return messages with id < before_id (earlier).
        Default results are ordered by created_at DESC, id DESC (newest first;
        the id tiebreaker keeps same-second messages deterministic), so the
        client reverses them for display. ``ascending=True`` flips both the
        ordering and its id tiebreaker to ASC (oldest first). ``limit=None``
        omits the LIMIT clause entirely, returning every matching row.
        """
        order = "created_at ASC, id ASC" if ascending else "created_at DESC, id DESC"
        if before_id is not None:
            sql = (
                "SELECT id, user_id, chat_session, role, content_text, code, "
                "artifacts_json, model, provider, tokens_in, tokens_out, cost_usd, created_at "
                "FROM messages "
                "WHERE user_id = ? AND chat_session = ? AND id < ? "
                f"ORDER BY {order}"
            )
            params: list[Any] = [user_id, chat_session, before_id]
        else:
            sql = (
                "SELECT id, user_id, chat_session, role, content_text, code, "
                "artifacts_json, model, provider, tokens_in, tokens_out, cost_usd, created_at "
                "FROM messages "
                "WHERE user_id = ? AND chat_session = ? "
                f"ORDER BY {order}"
            )
            params = [user_id, chat_session]
        if limit is not None:
            sql += " LIMIT ?"
            params.append(limit)
        rows = await self.conn.execute_fetchall(sql, params)
        return [dict(r) for r in rows]

    async def delete_messages_from(
        self,
        user_id: int,
        chat_session: str,
        from_id: int,
    ) -> int:
        """Delete *from_id* and every later message in the session.

        Truncation for the edit flow: messages are ordered by id and a corrected
        question invalidates every answer that followed it. Returns the number of
        deleted rows.
        """
        cursor = await self.conn.execute(
            "DELETE FROM messages "
            "WHERE user_id = ? AND chat_session = ? AND id >= ?",
            (user_id, chat_session, from_id),
        )
        await self.conn.commit()
        return cursor.rowcount

    async def get_message(
        self,
        message_id: int,
        user_id: int,
    ) -> dict[str, Any] | None:
        """Get a single message, enforcing ownership."""
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, role, content_text, code, "
            "artifacts_json, model, provider, tokens_in, tokens_out, cost_usd, created_at "
            "FROM messages WHERE id = ? AND user_id = ?",
            (message_id, user_id),
        )
        return dict(rows[0]) if rows else None

    async def update_chat_session_timestamp(
        self,
        session_id: str,
        user_id: int,
    ) -> str | None:
        """Bump ``updated_at`` for a chat session, returning the NEW value.

        Returns ``None`` when no row matched (missing or foreign session).
        The timestamp is read back from the DB inside this method so the DB
        stays the single source of truth — it is never computed in Python.
        """
        cursor = await self.conn.execute(
            "UPDATE chat_sessions SET updated_at = datetime('now') "
            "WHERE id = ? AND user_id = ?",
            (session_id, user_id),
        )
        await self.conn.commit()
        if cursor.rowcount == 0:
            return None
        rows = await self.conn.execute_fetchall(
            "SELECT updated_at FROM chat_sessions WHERE id = ? AND user_id = ?",
            (session_id, user_id),
        )
        return rows[0]["updated_at"] if rows else None

    async def update_chat_session_title(
        self,
        session_id: str,
        user_id: int,
        title: str,
    ) -> None:
        """Set a chat session's display title (auto-name from first question)."""
        await self.conn.execute(
            "UPDATE chat_sessions SET title = ? WHERE id = ? AND user_id = ?",
            (title, session_id, user_id),
        )
        await self.conn.commit()

    async def rename_chat_session(
        self,
        session_id: str,
        user_id: int,
        title: str,
    ) -> dict[str, Any] | None:
        """Rename a chat session owned by *user_id*.

        Ownership is enforced in the WHERE clause (same pattern as
        ``delete_chat_session``). Returns the updated row, or ``None`` when
        the session does not exist or belongs to another user — the caller
        maps that to 404 without leaking existence.
        """
        cursor = await self.conn.execute(
            "UPDATE chat_sessions SET title = ? WHERE id = ? AND user_id = ?",
            (title, session_id, user_id),
        )
        await self.conn.commit()
        if cursor.rowcount == 0:
            return None
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, title, created_at, updated_at "
            "FROM chat_sessions WHERE id = ?",
            (session_id,),
        )
        return dict(rows[0])

    # ── Archives ─────────────────────────────────────────────────────────────

    async def create_archive(
        self,
        user_id: int,
        name: str,
        chat_session: str,
        payload_json: str,
    ) -> dict[str, Any]:
        """Create a new archive and return the full row."""
        cursor = await self.conn.execute(
            "INSERT INTO archives (user_id, name, chat_session, payload_json) "
            "VALUES (?, ?, ?, ?)",
            (user_id, name, chat_session, payload_json),
        )
        await self.conn.commit()
        row_id = cursor.lastrowid
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, name, chat_session, payload_json, created_at "
            "FROM archives WHERE id = ?",
            (row_id,),
        )
        return dict(rows[0])

    async def list_archives(
        self,
        user_id: int,
        *,
        limit: int | None = None,
        before_id: int | None = None,
        after_id: int | None = None,
        query: str | None = None,
        newest_first: bool = True,
    ) -> list[dict[str, Any]]:
        """List archives for a user, with optional search and ordering.

        ``limit``/``before_id``/``after_id`` are the keyset-pagination knobs and
        are keyword-only. All default to ``None``, so callers that need the FULL
        list keep today's behavior; only the API route bounds the query.

        - ``newest_first=True`` (default): ``ORDER BY created_at DESC, id DESC``
          and ``before_id`` returns archives with ``id < before_id`` (the oldest
          id of the previous page).
        - ``newest_first=False``: ``ORDER BY created_at ASC, id ASC`` and
          ``after_id`` returns archives with ``id > after_id`` (the newest id of
          the previous page).

        ``query`` filters by literal, case- and accent-insensitive substring on
        the name. It is folded here with the same ``unaccent`` UDF logic and
        bound to ``instr(unaccent(name), ?) > 0`` — ``instr`` (not ``LIKE``)
        means ``%``/``_`` in the query need no escaping.
        """
        sql = (
            "SELECT id, user_id, name, chat_session, payload_json, created_at "
            "FROM archives WHERE user_id = ?"
        )
        params: list[Any] = [user_id]
        if query:
            sql += " AND instr(unaccent(name), ?) > 0"
            params.append(_unaccent(query))
        order = (
            "created_at DESC, id DESC" if newest_first
            else "created_at ASC, id ASC"
        )
        if newest_first:
            if before_id is not None:
                sql += " AND id < ?"
                params.append(before_id)
        elif after_id is not None:
            sql += " AND id > ?"
            params.append(after_id)
        sql += f" ORDER BY {order}"
        if limit is not None:
            sql += " LIMIT ?"
            params.append(limit)
        rows = await self.conn.execute_fetchall(sql, tuple(params))
        return [dict(r) for r in rows]

    async def delete_archive(self, archive_id: int, user_id: int) -> bool:
        """Delete an archive owned by the user; return whether a row went."""
        cursor = await self.conn.execute(
            "DELETE FROM archives WHERE id = ? AND user_id = ?",
            (archive_id, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    async def rename_archive(
        self,
        archive_id: int,
        user_id: int,
        name: str,
    ) -> dict[str, Any] | None:
        """Rename an archive owned by the user; return the updated row or None."""
        cursor = await self.conn.execute(
            "UPDATE archives SET name = ? WHERE id = ? AND user_id = ?",
            (name, archive_id, user_id),
        )
        await self.conn.commit()
        if cursor.rowcount == 0:
            return None
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, name, chat_session, payload_json, created_at "
            "FROM archives WHERE id = ?",
            (archive_id,),
        )
        return dict(rows[0])

    async def get_archive(
        self,
        archive_id: int,
        user_id: int,
    ) -> dict[str, Any] | None:
        """Get a single archive, enforcing ownership."""
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, name, chat_session, payload_json, created_at "
            "FROM archives WHERE id = ? AND user_id = ?",
            (archive_id, user_id),
        )
        return dict(rows[0]) if rows else None

    # ── Files (UploadedFile) ──────────────────────────────────────────────────

    async def create_file(
        self,
        user_id: int,
        chat_session: str,
        filename: str,
        storage_path: str,
        size_bytes: int,
        format_val: str,
        *,
        encoding: str | None = None,
        sheet_name: str | None = None,
        row_count: int | None = None,
    ) -> dict[str, Any]:
        try:
            cursor = await self.conn.execute(
                "INSERT INTO files (user_id, chat_session, filename, storage_path, "
                "size_bytes, format, encoding, sheet_name, row_count) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (user_id, chat_session, filename, storage_path, size_bytes,
                 format_val, encoding, sheet_name, row_count),
            )
            await self.conn.commit()
        except aiosqlite.IntegrityError:
            await self.conn.rollback()
            raise DuplicateError(
                f"file already exists: {filename} in session {chat_session}"
            )
        file_id = cursor.lastrowid
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, filename, storage_path, "
            "size_bytes, format, encoding, sheet_name, row_count, created_at "
            "FROM files WHERE id = ?",
            (file_id,),
        )
        return dict(rows[0])

    async def create_file_with_profile(
        self,
        *,
        user_id: int,
        chat_session: str,
        filename: str,
        storage_path: str,
        size_bytes: int,
        format_val: str,
        schema_json: str,
        stats_json: str,
        sample_json: str,
        encoding: str | None = None,
        sheet_name: str | None = None,
        row_count: int | None = None,
    ) -> dict[str, Any]:
        """Insert a file AND its profile in ONE transaction.

        Either both rows are committed or neither is. This makes the
        upload path atomic: a file row can never become visible without
        its profile (the false ``session/no_dataset`` bug).
        """
        try:
            cursor = await self.conn.execute(
                "INSERT INTO files (user_id, chat_session, filename, storage_path, "
                "size_bytes, format, encoding, sheet_name, row_count) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (user_id, chat_session, filename, storage_path, size_bytes,
                 format_val, encoding, sheet_name, row_count),
            )
            file_id = cursor.lastrowid
            await self.conn.execute(
                "INSERT INTO profiles (file_id, schema_json, stats_json, sample_json) "
                "VALUES (?, ?, ?, ?) "
                "ON CONFLICT(file_id) DO UPDATE SET "
                "  schema_json = excluded.schema_json,"
                "  stats_json = excluded.stats_json,"
                "  sample_json = excluded.sample_json,"
                "  generated_at = datetime('now')",
                (file_id, schema_json, stats_json, sample_json),
            )
            await self.conn.commit()
        except aiosqlite.IntegrityError:
            await self.conn.rollback()
            raise DuplicateError(
                f"file already exists: {filename} in session {chat_session}"
            )
        except Exception:
            await self.conn.rollback()
            raise
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, filename, storage_path, "
            "size_bytes, format, encoding, sheet_name, row_count, created_at "
            "FROM files WHERE id = ?",
            (file_id,),
        )
        return dict(rows[0])

    async def reselect_sheet(
        self,
        *,
        file_id: int,
        user_id: int,
        sheet_name: str,
        row_count: int | None,
        schema_json: str,
        stats_json: str,
        sample_json: str,
    ) -> dict[str, Any] | None:
        """Re-profile a file against a different sheet in ONE transaction.

        Updates ``files.sheet_name``/``row_count`` (ownership enforced in the
        WHERE clause) and upserts the file's single ``profiles`` row, with a
        single ``commit()``. Doing the two writes separately would open a
        window where the profile is sheet B while ``files.sheet_name`` still
        says sheet A.

        Returns the updated file row (same column list as ``get_file``), or
        ``None`` when no row belongs to this user (the route answers 404).
        Any failure rolls back and re-raises, so a failed switch leaves both
        rows exactly as they were.
        """
        try:
            cursor = await self.conn.execute(
                "UPDATE files SET sheet_name = ?, row_count = ? "
                "WHERE id = ? AND user_id = ?",
                (sheet_name, row_count, file_id, user_id),
            )
            if cursor.rowcount == 0:
                await self.conn.rollback()
                return None
            await self.conn.execute(
                "INSERT INTO profiles (file_id, schema_json, stats_json, sample_json) "
                "VALUES (?, ?, ?, ?) "
                "ON CONFLICT(file_id) DO UPDATE SET "
                "  schema_json = excluded.schema_json,"
                "  stats_json = excluded.stats_json,"
                "  sample_json = excluded.sample_json,"
                "  generated_at = datetime('now')",
                (file_id, schema_json, stats_json, sample_json),
            )
            await self.conn.commit()
        except Exception:
            await self.conn.rollback()
            raise
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, filename, storage_path, "
            "size_bytes, format, encoding, sheet_name, row_count, created_at "
            "FROM files WHERE id = ?",
            (file_id,),
        )
        return dict(rows[0]) if rows else None

    async def rename_file(
        self,
        file_id: int,
        user_id: int,
        new_filename: str,
    ) -> dict[str, Any] | None:
        """Rename an uploaded file owned by *user_id*.

        Ownership is enforced in the WHERE clause (same pattern as
        ``rename_chat_session``). Returns the updated row, or ``None`` when the
        file does not exist or belongs to another user — the caller maps that
        to 404 without leaking existence. A collision with
        ``idx_files_unique_name`` (same session + name) is mapped to
        ``DuplicateError`` exactly like ``create_file``, so the insert-race path
        answers the same 409 the route's pre-check does.

        ``storage_path`` and the bytes on disk are never touched: only the
        persisted ``filename`` changes.
        """
        try:
            cursor = await self.conn.execute(
                "UPDATE files SET filename = ? WHERE id = ? AND user_id = ?",
                (new_filename, file_id, user_id),
            )
            await self.conn.commit()
        except aiosqlite.IntegrityError:
            await self.conn.rollback()
            raise DuplicateError(
                f"file already exists: {new_filename}"
            )
        if cursor.rowcount == 0:
            return None
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, filename, storage_path, "
            "size_bytes, format, encoding, sheet_name, row_count, created_at "
            "FROM files WHERE id = ?",
            (file_id,),
        )
        return dict(rows[0]) if rows else None

    async def list_files(
        self,
        user_id: int,
        chat_session: str | None = None,
        *,
        limit: int | None = None,
        before_id: int | None = None,
    ) -> list[dict[str, Any]]:
        """List files for a user, optionally scoped to one chat session.

        ``limit``/``before_id`` are the F10 keyset-pagination knobs and are
        keyword-only. Both default to ``None`` = unlimited, so internal
        callers that need the FULL list (``chat_context``, the archive
        export) keep today's behavior; only the API routes bound the query.
        ``before_id`` returns files with ``id < before_id`` (the oldest id of
        the previous page) and ordering is ``created_at DESC, id DESC`` so the
        id tiebreaker keeps rows deterministic across pages.
        """
        sql = (
            "SELECT f.id, f.user_id, f.chat_session, f.filename, f.storage_path, "
            "f.size_bytes, f.format, f.encoding, f.sheet_name, f.row_count, f.created_at, "
            "f.privacy_level, f.column_aliases_json, "
            "(p.file_id IS NOT NULL) AS has_profile "
            "FROM files f LEFT JOIN profiles p ON p.file_id = f.id "
            "WHERE f.user_id = ?"
        )
        params: list[Any] = [user_id]
        if chat_session:
            sql += " AND f.chat_session = ?"
            params.append(chat_session)
        if before_id is not None:
            sql += " AND f.id < ?"
            params.append(before_id)
        sql += " ORDER BY f.created_at DESC, f.id DESC"
        if limit is not None:
            sql += " LIMIT ?"
            params.append(limit)
        rows = await self.conn.execute_fetchall(sql, tuple(params))
        return [dict(r) for r in rows]

    async def list_files_with_session(
        self,
        user_id: int,
        *,
        limit: int | None = None,
        before_id: int | None = None,
    ) -> list[dict[str, Any]]:
        """List files with session title via LEFT JOIN.

        Returns all files for the user across sessions, with the session
        title from chat_sessions (NULL when the session was deleted).

        ``limit``/``before_id`` mirror ``list_files`` (F10 keyset
        pagination) and both default to ``None`` = unlimited, so callers that
        need the full list are unaffected.
        """
        sql = (
            "SELECT f.id, f.filename, f.format, f.row_count, "
            "       f.size_bytes, f.created_at, f.chat_session, "
            "       f.privacy_level, f.column_aliases_json, "
            "       cs.title AS session_title, "
            "       (p.file_id IS NOT NULL) AS has_profile "
            "FROM files f "
            "LEFT JOIN chat_sessions cs "
            "  ON cs.id = f.chat_session AND cs.user_id = ? "
            "LEFT JOIN profiles p ON p.file_id = f.id "
            "WHERE f.user_id = ?"
        )
        params: list[Any] = [user_id, user_id]
        if before_id is not None:
            sql += " AND f.id < ?"
            params.append(before_id)
        sql += " ORDER BY f.created_at DESC, f.id DESC"
        if limit is not None:
            sql += " LIMIT ?"
            params.append(limit)
        rows = await self.conn.execute_fetchall(sql, tuple(params))
        return [dict(r) for r in rows]

    async def list_file_groups(self, user_id: int) -> list[dict[str, Any]]:
        """List one group header per chat session that has at least one file.

        Additive companion to ``list_files_with_session``: instead of the flat
        file rows, it returns session-level headers with an exact
        ``COUNT(f.id)`` and orders the groups by recent session activity
        (``updated_at DESC, id DESC``; the id tiebreaker keeps equal
        timestamps deterministic). The inner JOIN drops sessions that own no
        files, and the ``cs.user_id`` join condition keeps another user's
        sessions out even though the files row is already user-filtered.
        """
        sql = (
            "SELECT cs.id AS session_id, cs.title AS session_title, "
            "       cs.updated_at, COUNT(f.id) AS file_count "
            "FROM files f "
            "JOIN chat_sessions cs "
            "  ON cs.id = f.chat_session AND cs.user_id = ? "
            "WHERE f.user_id = ? "
            "GROUP BY cs.id, cs.title, cs.updated_at "
            "ORDER BY cs.updated_at DESC, cs.id DESC"
        )
        rows = await self.conn.execute_fetchall(sql, (user_id, user_id))
        return [dict(r) for r in rows]

    async def get_file(self, file_id: int, user_id: int) -> dict[str, Any] | None:
        """Get a file by id, enforcing ownership via user_id filter."""
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, filename, storage_path, "
            "size_bytes, format, encoding, sheet_name, row_count, created_at, "
            "privacy_level, column_aliases_json "
            "FROM files WHERE id = ? AND user_id = ?",
            (file_id, user_id),
        )
        return dict(rows[0]) if rows else None

    async def get_file_by_name(
        self,
        user_id: int,
        chat_session: str,
        filename: str,
    ) -> dict[str, Any] | None:
        """Get a file by case-insensitive filename within one session.

        The name match uses :meth:`str.casefold` (Unicode-correct) rather than
        SQL ``COLLATE NOCASE``/``lower()``: SQLite folds ASCII only and has no
        ICU, so a NOCASE comparison would not collide ``AÑO.csv`` with
        ``año.csv``. This method is the single choke point shared by the upload
        and rename pre-checks, so both paths enforce the same broader rule.

        Layering: this application rule is a SUPERSET of the DB's ASCII-only
        ``NOCASE`` unique index (migration 0004), which is the race backstop.
        The app therefore never ALLOWS a name the index would reject.

        Ownership is enforced by the ``user_id`` filter. Used to reject a
        same-name re-upload/rename in the same session (the Files UI provides
        deletion, so the user deletes the old file first instead of silently
        duplicating rows).
        """
        rows = await self.conn.execute_fetchall(
            "SELECT id, user_id, chat_session, filename, storage_path, "
            "size_bytes, format, encoding, sheet_name, row_count, created_at, "
            "privacy_level, column_aliases_json "
            "FROM files WHERE user_id = ? AND chat_session = ?",
            (user_id, chat_session),
        )
        wanted = filename.casefold()
        for row in rows:
            if row["filename"].casefold() == wanted:
                return dict(row)
        return None

    async def total_size_by_user(
        self,
        user_id: int,
        chat_session: str | None = None,
    ) -> int:
        """Return total stored bytes for a user, optionally in one session.

        Backs the upload route's best-effort quota check. An empty result
        yields 0 via ``COALESCE``.
        """
        if chat_session is not None:
            rows = await self.conn.execute_fetchall(
                "SELECT COALESCE(SUM(size_bytes), 0) FROM files "
                "WHERE user_id = ? AND chat_session = ?",
                (user_id, chat_session),
            )
        else:
            rows = await self.conn.execute_fetchall(
                "SELECT COALESCE(SUM(size_bytes), 0) FROM files WHERE user_id = ?",
                (user_id,),
            )
        return int(rows[0][0]) if rows else 0

    async def delete_file(self, file_id: int, user_id: int) -> bool:
        """Delete a file, enforcing ownership. Returns True if a row was deleted."""
        cursor = await self.conn.execute(
            "DELETE FROM files WHERE id = ? AND user_id = ?",
            (file_id, user_id),
        )
        await self.conn.commit()
        return cursor.rowcount > 0

    # ── Privacy levels (F6) ───────────────────────────────────────────────────

    async def get_session_privacy(
        self,
        user_id: int,
        chat_session: str,
    ) -> dict[str, Any] | None:
        """Read the session's privacy level, enforcing ownership."""
        rows = await self.conn.execute_fetchall(
            "SELECT privacy_level FROM chat_sessions "
            "WHERE id = ? AND user_id = ?",
            (chat_session, user_id),
        )
        return dict(rows[0]) if rows else None

    async def set_session_privacy(
        self,
        user_id: int,
        chat_session: str,
        privacy_level: str,
    ) -> dict[str, Any] | None:
        """Set the session's privacy level. Returns the stored row or None."""
        cursor = await self.conn.execute(
            "UPDATE chat_sessions SET privacy_level = ? "
            "WHERE id = ? AND user_id = ?",
            (privacy_level, chat_session, user_id),
        )
        await self.conn.commit()
        if cursor.rowcount == 0:
            return None
        return await self.get_session_privacy(user_id, chat_session)

    async def get_file_privacy(
        self,
        file_id: int,
        user_id: int,
    ) -> dict[str, Any] | None:
        """Read a file's privacy override, enforcing ownership."""
        rows = await self.conn.execute_fetchall(
            "SELECT privacy_level, column_aliases_json FROM files "
            "WHERE id = ? AND user_id = ?",
            (file_id, user_id),
        )
        return dict(rows[0]) if rows else None

    async def set_file_privacy(
        self,
        file_id: int,
        user_id: int,
        privacy_level: str | None,
        column_aliases_json: str | None,
    ) -> dict[str, Any] | None:
        """Set a file's privacy override. ``None`` means inherit the session."""
        cursor = await self.conn.execute(
            "UPDATE files SET privacy_level = ?, column_aliases_json = ? "
            "WHERE id = ? AND user_id = ?",
            (privacy_level, column_aliases_json, file_id, user_id),
        )
        await self.conn.commit()
        if cursor.rowcount == 0:
            return None
        return await self.get_file_privacy(file_id, user_id)

    # ── Profiles ──────────────────────────────────────────────────────────────

    # ── Dataset crossings (F5) ───────────────────────────────────────────────────

    # Read shape shared by the crossing reads: the recipe plus both filenames, so
    # the frontend labels the pair (and the sandbox prompt names the datasets)
    # without a second round trip.
    _CROSSING_SELECT = (
        "SELECT c.id, c.chat_session, c.left_file_id, c.right_file_id, "
        "c.left_key, c.right_key, c.how, c.created_at, "
        "lf.filename AS left_filename, rf.filename AS right_filename "
        "FROM dataset_crossings c "
        "JOIN files lf ON lf.id = c.left_file_id "
        "JOIN files rf ON rf.id = c.right_file_id "
    )

    async def upsert_crossing(
        self,
        *,
        user_id: int,
        chat_session: str,
        left_file_id: int,
        right_file_id: int,
        left_key: str,
        right_key: str,
        how: str,
    ) -> dict[str, Any] | None:
        """Store THE active crossing of *chat_session*, replacing any previous one.

        One crossing stays active per session (S5): the UNIQUE index on
        ``chat_session`` turns the insert into an in-place update of the same
        row, so a second confirmation can never leave two active recipes.

        Returns the stored recipe with both filenames, or ``None`` when the
        session vanished between the route's check and this write.
        """
        try:
            await self.conn.execute(
                "INSERT INTO dataset_crossings (user_id, chat_session, "
                "left_file_id, right_file_id, left_key, right_key, how) "
                "VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(chat_session) DO UPDATE SET "
                "  left_file_id = excluded.left_file_id,"
                "  right_file_id = excluded.right_file_id,"
                "  left_key = excluded.left_key,"
                "  right_key = excluded.right_key,"
                "  how = excluded.how,"
                "  created_at = datetime('now')",
                (
                    user_id,
                    chat_session,
                    left_file_id,
                    right_file_id,
                    left_key,
                    right_key,
                    how,
                ),
            )
            await self.conn.commit()
        except Exception:
            await self.conn.rollback()
            raise
        return await self.get_crossing(user_id, chat_session)

    async def get_crossing(
        self,
        user_id: int,
        chat_session: str,
    ) -> dict[str, Any] | None:
        """Get the active crossing of *chat_session*, enforcing ownership."""
        rows = await self.conn.execute_fetchall(
            f"{self._CROSSING_SELECT} WHERE c.chat_session = ? AND c.user_id = ?",
            (chat_session, user_id),
        )
        return dict(rows[0]) if rows else None

    async def delete_crossing(
        self,
        user_id: int,
        chat_session: str,
    ) -> int:
        """Delete the active crossing of *chat_session*.

        Returns the number of deleted rows, so the route can answer 204 either
        way: a session without a crossing has nothing to remove.
        """
        try:
            cursor = await self.conn.execute(
                "DELETE FROM dataset_crossings WHERE chat_session = ? AND user_id = ?",
                (chat_session, user_id),
            )
            await self.conn.commit()
        except Exception:
            await self.conn.rollback()
            raise
        return cursor.rowcount

    async def upsert_profile(
        self,
        file_id: int,
        schema_json: str,
        stats_json: str,
        sample_json: str,
    ) -> dict[str, Any]:
        await self.conn.execute(
            "INSERT INTO profiles (file_id, schema_json, stats_json, sample_json) "
            "VALUES (?, ?, ?, ?) "
            "ON CONFLICT(file_id) DO UPDATE SET "
            "  schema_json = excluded.schema_json,"
            "  stats_json = excluded.stats_json,"
            "  sample_json = excluded.sample_json,"
            "  generated_at = datetime('now')",
            (file_id, schema_json, stats_json, sample_json),
        )
        await self.conn.commit()
        rows = await self.conn.execute_fetchall(
            "SELECT file_id, schema_json, stats_json, sample_json, generated_at "
            "FROM profiles WHERE file_id = ?",
            (file_id,),
        )
        return dict(rows[0]) if rows else {}

    async def get_profile_with_ownership(
        self,
        file_id: int,
        user_id: int,
    ) -> dict[str, Any] | None:
        """Get a profile by file_id, enforcing ownership via JOIN files.

        Decision #14: file_id alone is never trusted for ownership.
        Profile reads MUST JOIN files ON profiles.file_id = files.id
        AND filter by files.user_id = current_user.id.
        """
        rows = await self.conn.execute_fetchall(
            "SELECT p.file_id, p.schema_json, p.stats_json, p.sample_json, p.generated_at "
            "FROM profiles p "
            "JOIN files f ON f.id = p.file_id "
            "WHERE p.file_id = ? AND f.user_id = ?",
            (file_id, user_id),
        )
        return dict(rows[0]) if rows else None


# ── Whole-file checkpoint, copy and verification ─────────────────────────────
#
# Copying the database for a folder move is a store-boundary operation: only
# this sanctioned module may import sqlite3 or write SQL, so the primitives live
# here and the filesystem orchestration (staging, copytree, promote, rollback)
# lives in ``server.services.data_folder_move``. Both helpers are module-level
# because the move must work on the live file from outside any one store
# instance.


class DatabaseCopyError(RuntimeError):
    """A database could not be checkpointed, verified or path-repaired."""


@dataclass(frozen=True)
class ReanchorResult:
    """What the startup path repair did to the ``files`` rows.

    ``reanchored`` counts rows whose stored path was rewritten to an existing
    file under the current uploads folder; ``left_alone`` counts rows that could
    not be repaired because their target does not exist (D3), so the log can
    report both without inventing a verdict.
    """

    reanchored: int
    left_alone: int


# Directory name (under the data folder) that holds uploaded files; the moved
# install's stale paths carry it as a component before ``<user>/<session>``.
_UPLOADS_DIRNAME = "uploads"


def checkpoint_and_table_counts(db_path: str | Path) -> dict[str, int]:
    """Flush the WAL and return the per-table row counts of a database.

    The checkpoint (``PRAGMA wal_checkpoint(TRUNCATE)``) is the ONLY write this
    function performs: it moves committed-but-unflushed rows into the main
    database file and truncates the WAL, so a single copy of that file is
    complete (a just-written row cannot be left behind). ``PRAGMA
    integrity_check`` then proves the source is structurally sound.

    When another connection still holds the WAL the checkpoint cannot complete
    (``busy`` non-zero), so this raises instead of returning counts for a file
    that would be copied incomplete. The database is opened read-write for the
    checkpoint; no row is inserted, updated or deleted.
    """
    conn = sqlite3.connect(str(db_path))
    try:
        row = conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
        if row is not None and row[0]:
            raise DatabaseCopyError(
                "The WAL could not be checkpointed: another connection is "
                "still using the database."
            )
        integrity = conn.execute("PRAGMA integrity_check").fetchall()
        if integrity != [("ok",)]:
            raise DatabaseCopyError(
                "The database failed PRAGMA integrity_check."
            )
        return _data_table_counts(conn)
    except DatabaseCopyError:
        raise
    except sqlite3.Error as exc:
        raise DatabaseCopyError(
            f"The database could not be prepared for copying: {exc}"
        ) from exc
    finally:
        conn.close()


def verify_database_copy(
    source_counts: dict[str, int], db_path: str | Path
) -> dict[str, int]:
    """Open a copied database read-only and prove it matches *source_counts*.

    Verification NEVER writes: the copy is opened with the read-only URI mode
    and only ``PRAGMA integrity_check`` and ``COUNT(*)`` reads run. It returns
    the copy's per-table row counts, raising when the file is not intact or its
    counts differ from the ones the source reported, so a caller never switches
    to a bad copy.
    """
    conn = sqlite3.connect(f"{Path(db_path).resolve().as_uri()}?mode=ro", uri=True)
    try:
        integrity = conn.execute("PRAGMA integrity_check").fetchall()
        if integrity != [("ok",)]:
            raise DatabaseCopyError(
                "The copied database failed PRAGMA integrity_check."
            )
        destination_counts = _data_table_counts(conn)
    except DatabaseCopyError:
        raise
    except sqlite3.Error as exc:
        raise DatabaseCopyError(
            f"The copied database could not be verified: {exc}"
        ) from exc
    finally:
        conn.close()

    if destination_counts != source_counts:
        raise DatabaseCopyError(
            "The copy does not match the source: per-table row counts differ."
        )
    return destination_counts


def _data_table_counts(conn: sqlite3.Connection) -> dict[str, int]:
    """Row count of every real table, discovered from ``sqlite_master``.

    A table added by a future migration is verified without editing a list
    here. Internal ``sqlite_*`` tables are skipped: they are not data and their
    layout is not ours to compare.
    """
    names = [
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' "
            "AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
    ]
    counts: dict[str, int] = {}
    for name in names:
        quoted = '"' + name.replace('"', '""') + '"'
        counts[name] = conn.execute(
            f"SELECT COUNT(*) FROM {quoted}"
        ).fetchone()[0]
    return counts


def rewrite_upload_paths(
    db_path: str | Path,
    source_uploads: str | Path,
    destination_uploads: str | Path,
) -> int:
    """Swap one uploads prefix for another in ``files.storage_path`` (D4).

    A row is rewritten only when its stored path is *inside* ``source_uploads``;
    the source prefix is replaced by ``destination_uploads`` and the rest of the
    path is kept component by component. That is prefix mapping, not a loose
    text replacement: a sibling like ``uploads-backup`` or a path that merely
    contains the folder's name is never touched.

    The move calls this on its STAGING copy, never the live database (D1), so a
    failure here cannot leave the running install with paths that do not match
    its folder. Returns the number of rows rewritten; a database without a
    ``files`` table (migration 0001 never applied) is a no-op.
    """
    conn = sqlite3.connect(str(db_path))
    try:
        if not _table_exists(conn, "files"):
            return 0
        source = Path(source_uploads)
        destination = Path(destination_uploads)
        updates: list[tuple[str, int]] = []
        for file_id, stored in conn.execute(
            "SELECT id, storage_path FROM files"
        ):
            if not stored:
                continue
            try:
                tail = Path(stored).relative_to(source)
            except ValueError:
                continue
            updates.append((str(destination / tail), file_id))
        if updates:
            conn.executemany(
                "UPDATE files SET storage_path = ? WHERE id = ?", updates
            )
            conn.commit()
        return len(updates)
    except sqlite3.Error as exc:
        raise DatabaseCopyError(
            f"The copied file paths could not be rewritten: {exc}"
        ) from exc
    finally:
        conn.close()


def read_file_storage_paths(db_path: str | Path) -> list[tuple[int, str]]:
    """Return every ``files`` row as ``(id, storage_path)``, read-only.

    Used by the pre-pointer check (S3): after the rewrite ran on the staging
    copy, each stored path says where the file must be once the copy is
    promoted, so the caller can prove they all exist before the switch.
    """
    conn = sqlite3.connect(
        f"{Path(db_path).resolve().as_uri()}?mode=ro", uri=True
    )
    try:
        rows = conn.execute(
            "SELECT id, storage_path FROM files ORDER BY id"
        ).fetchall()
        return [(row[0], row[1] or "") for row in rows]
    except sqlite3.Error as exc:
        raise DatabaseCopyError(
            f"The copied database's file paths could not be read: {exc}"
        ) from exc
    finally:
        conn.close()


def reanchor_file_paths(
    db_path: str | Path, uploads_dir: str | Path
) -> ReanchorResult:
    """Re-anchor file rows left pointing at a folder this install no longer uses.

    Startup repair for an install moved while the old bug existed (S4). For
    each ``files`` row whose stored path is OUTSIDE ``uploads_dir``, the
    ``uploads/<user>/<session>/<file>`` tail is resolved against the current
    uploads folder, and the row is rewritten only when that target EXISTS (D3).
    The tail is searched from the end backwards, so a folder (or file) named
    ``uploads`` above the real one cannot mislead it; a row whose target is
    missing -- or whose stored path carries no ``uploads`` segment -- is left
    exactly as it is and counted in ``left_alone``.

    Nothing is deleted, moved or copied (S5): the only change is the stored
    string. A row already inside ``uploads_dir`` is healthy and untouched.
    Idempotent: on a second run every repaired row is already inside the
    current uploads folder, so no row is rewritten again.
    """
    conn = sqlite3.connect(str(db_path))
    try:
        if not _table_exists(conn, "files"):
            return ReanchorResult(reanchored=0, left_alone=0)
        current = Path(uploads_dir)
        updates: list[tuple[str, int]] = []
        left_alone = 0
        for file_id, stored in conn.execute(
            "SELECT id, storage_path FROM files ORDER BY id"
        ):
            if not stored:
                left_alone += 1
                continue
            stored_path = Path(stored)
            if _is_within(stored_path, current):
                continue
            candidate = _existing_upload_target(stored_path, current)
            if candidate is None:
                left_alone += 1
                continue
            updates.append((str(candidate), file_id))
        if updates:
            conn.executemany(
                "UPDATE files SET storage_path = ? WHERE id = ?", updates
            )
            conn.commit()
        return ReanchorResult(
            reanchored=len(updates), left_alone=left_alone
        )
    except sqlite3.Error as exc:
        raise DatabaseCopyError(
            f"The file paths could not be re-anchored: {exc}"
        ) from exc
    finally:
        conn.close()


def _existing_upload_target(stored: Path, current: Path) -> Path | None:
    """The existing file under *current* a stale stored path points at, if any.

    Tries each ``uploads`` component from the end backwards and returns the
    first candidate that is a real file. Returns ``None`` when no candidate
    exists: the repair never invents a path (D3).
    """
    parts = stored.parts
    for index in range(len(parts) - 1, -1, -1):
        if parts[index] != _UPLOADS_DIRNAME:
            continue
        tail = Path(*parts[index + 1:])
        if not tail.parts:
            continue
        candidate = current / tail
        if candidate.is_file():
            return candidate
    return None


def _is_within(path: Path, folder: Path) -> bool:
    """Whether *path* resolves inside *folder* (component-wise, not textual)."""
    try:
        path.resolve().relative_to(folder.resolve())
        return True
    except ValueError:
        return False


def _table_exists(conn: sqlite3.Connection, name: str) -> bool:
    """Whether a real table named *name* exists in this database."""
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (name,),
    ).fetchone()
    return row is not None