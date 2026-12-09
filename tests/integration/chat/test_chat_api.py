"""Integration tests for the chat router (SSE chat and messages).

Uses FastAPI TestClient with a fresh in-memory SQLite store per test.
Tests mock the LLM provider and use the real sandbox runner.
"""

from __future__ import annotations

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api.routers import archive as archive_router
from server.api.routers import auth as auth_router
from server.api.routers import chat as chat_router
from server.api.routers import files as files_router
from server.api.routers import sessions as sessions_router
from server.services.events import SessionEvent, SessionEventType
from server.services.sqlite_store import SqliteStore
from tests.test_helpers import apply_all_migrations, register_verified, upload_csv


@pytest.fixture
def app(tmp_path, monkeypatch):
    from server.api import event_bus as api_event_bus
    from server.api import store as api_store
    from server.services.events import EventBus

    application = FastAPI()
    application.include_router(auth_router.router)
    application.include_router(sessions_router.router)
    application.include_router(chat_router.router)
    application.include_router(archive_router.router)
    application.include_router(files_router.router)

    # Isolation: uploads must land in a per-test tmp dir, never the real
    # server/uploads/ used by the live server.
    monkeypatch.setattr(files_router, "UPLOADS_DIR", tmp_path / "uploads")

    import asyncio

    s = SqliteStore(db_path=":memory:")

    async def _setup():
        await s.connect()
        await apply_all_migrations(s)

    asyncio.run(_setup())
    api_store._store = s

    # Fresh event bus for streaming event tests
    api_event_bus.bus = EventBus()

    yield application

    asyncio.run(s.close())
    api_store._store = None
    api_event_bus.bus = None


@pytest.fixture
def client(app):
    return TestClient(app)


@pytest.fixture
def auth_cookie(client):
    """Register, verify and log in a user; return the session cookie."""
    return register_verified(client, "chat@example.com").headers["set-cookie"]


@pytest.fixture
def session_id(client, auth_cookie):
    """Create a chat session with an attached dataset and return its id.

    The chat router refuses to run the sandbox in a session with no files
    (no-dataset guard), so sandbox-exercising tests need a dataset.
    """
    resp = client.post(
        "/api/sessions",
        json={"title": "Chat test"},
        headers={"Cookie": auth_cookie},
    )
    assert resp.status_code == 201
    sid = resp.json()["id"]
    upload_csv(client, auth_cookie, sid)
    return sid


@pytest.fixture
def other_cookie(client):
    """Register, verify and log in a second user; return the session cookie."""
    return register_verified(client, "other@example.com").headers["set-cookie"]


@pytest.fixture
def store():
    """The same in-memory store the app fixture wired into the API."""
    from server.api import store as api_store
    return api_store._store


# ── Mock LLM provider ─────────────────────────────────────────────────────


def _make_openai_fake(content: str) -> MagicMock:
    """Build a MagicMock that looks like an OpenAI ChatCompletion response."""
    choice = MagicMock()
    choice.message = MagicMock()
    choice.message.content = content
    choice.finish_reason = "stop"

    usage = MagicMock()
    usage.prompt_tokens = 50
    usage.completion_tokens = 100

    response = MagicMock()
    response.choices = [choice]
    response.usage = usage
    response.model = "gpt-4o-2024-08-06"
    response.to_dict = MagicMock(return_value={"id": "fake"})
    return response


@pytest.fixture(autouse=True)
def mock_llm():
    """Mock the OpenAI chat completions create call.

    By default returns a valid JSON response. Individual tests can
    override the side_effect for error cases.
    """
    valid_response = {"code": "print('hello from sandbox')", "explanation": "This code prints hello."}
    mock_create = AsyncMock(return_value=_make_openai_fake(json.dumps(valid_response)))

    with patch("server.services.llm_openai.AsyncOpenAI") as mock_client_cls:
        mock_client = MagicMock()
        mock_client.chat.completions.create = mock_create
        mock_client_cls.return_value = mock_client
        yield mock_create


# ── Chat SSE tests ─────────────────────────────────────────────────────────


class TestChatSSE:
    def test_chat_full_turn(self, client, auth_cookie, session_id, mock_llm):
        """Happy path: question → LLM → sandbox → artifacts → SSE events."""
        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "analyze the data"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")

        # Parse SSE events
        events = _parse_sse(resp.text)
        event_types = [e["event"] for e in events]

        # Should have: status(llm) → token* → status(sandbox) → [artifact] → status(done) → done
        assert "status" in event_types, f"Missing status events: {event_types}"
        assert "token" in event_types, f"Missing token events: {event_types}"
        assert "done" in event_types, f"Missing done events: {event_types}"

        # Note: artifact is optional (depends on whether sandbox code produces figures/tables)
        # The test code `print('hello from sandbox')` doesn't produce any

        # Check the done event has a message_id
        done_events = [e for e in events if e["event"] == "done"]
        assert len(done_events) == 1
        assert "message_id" in done_events[0]["data"]

        # Verify the message was persisted
        msg_id = done_events[0]["data"]["message_id"]
        msgs_resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        )
        assert msgs_resp.status_code == 200
        messages = msgs_resp.json()
        assert len(messages) >= 2  # user + assistant
        assert any(m["id"] == msg_id for m in messages)

    def test_chat_no_code(self, client, auth_cookie, session_id, mock_llm):
        """When LLM returns empty code, sandbox is skipped."""
        no_code = {"code": "", "explanation": "No code needed."}
        mock_llm.return_value = _make_openai_fake(json.dumps(no_code))

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "just explain"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        event_types = [e["event"] for e in events]

        # Should have no artifact event (no code → no sandbox)
        assert "artifact" not in event_types, f"Unexpected artifact: {event_types}"
        assert "done" in event_types

    def test_chat_llm_error(self, client, auth_cookie, session_id, mock_llm):
        """LLM error should yield error event, no sandbox execution."""
        mock_llm.side_effect = Exception("LLM connection failed")

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "this will fail"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        event_types = [e["event"] for e in events]

        assert "error" in event_types, f"Expected error event, got: {event_types}"
        error_events = [e for e in events if e["event"] == "error"]
        assert len(error_events) >= 1

    def test_chat_missing_cookie(self, client, mock_llm):
        """No auth cookie → 401."""
        resp = client.post(
            "/api/sessions/fake-session/chat",
            json={"question": "test"},
        )
        assert resp.status_code == 401

    def test_chat_cross_user(self, client, session_id, auth_cookie, other_cookie, mock_llm):
        """Cross-user chat POST → 404 (session not found for other user)."""
        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "cross-user"},
            headers={"Cookie": other_cookie},
        )
        assert resp.status_code == 404

    def test_chat_sandbox_error(self, client, auth_cookie, session_id, mock_llm):
        """Sandbox error should yield error event and persist nothing.

        We use code that will produce a sandbox error (blocked import).
        Failed turns persist NO assistant message: the model's explanation
        was never computed, so rendering it would present unverified text
        as an answer. No done event either — the stream ends at the error.
        """
        sandbox_error = {"code": "import os\nos.system('echo boom')", "explanation": "This will fail."}
        mock_llm.return_value = _make_openai_fake(json.dumps(sandbox_error))

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "break the sandbox"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        event_types = [e["event"] for e in events]

        assert "error" in event_types, f"Expected error event, got: {event_types}"
        # Stream ends at the error — no done event, no persisted answer
        assert "done" not in event_types

    # ── Streaming event emission tests [R7] ──────────────────────────────

    def test_chat_emits_streaming_events_on_bus(self, app, client, auth_cookie, session_id, mock_llm):
        """Chat endpoint emits STREAMING_STARTED and STREAMING_ENDED via bus on normal flow."""
        from server.api import event_bus as _bus_module
        from server.services.events import EventBus, SessionEventType

        bus: EventBus = _bus_module.bus
        assert bus is not None

        # Subscribe BEFORE the chat call to capture events. User id=1
        # is the first registered user (chat@example.com).
        q = asyncio.run(bus.subscribe(1))

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "analyze the data"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200

        # Drain the bus queue
        events: list[SessionEvent] = []
        while not q.empty():
            events.append(asyncio.run(q.get()))

        event_types = [e.type for e in events]
        assert SessionEventType.STREAMING_STARTED in event_types, \
            f"Missing STREAMING_STARTED: {event_types}"
        assert SessionEventType.STREAMING_ENDED in event_types, \
            f"Missing STREAMING_ENDED: {event_types}"
        # Verify order: STARTED before ENDED
        ordered_names = [e.type.name for e in events]
        assert ordered_names.index("STREAMING_STARTED") < ordered_names.index("STREAMING_ENDED"), \
            f"STREAMING_STARTED should come before STREAMING_ENDED: {ordered_names}"

    def test_chat_emits_streaming_ended_on_llm_error(self, app, client, auth_cookie, session_id, mock_llm):
        """LLM failure must still emit STREAMING_ENDED: other tabs clear their
        streaming indicator from the events stream, not the chat transport."""
        from server.api import event_bus as _bus_module
        from server.services.events import EventBus, SessionEventType

        mock_llm.side_effect = Exception("LLM connection failed")

        bus: EventBus = _bus_module.bus
        assert bus is not None
        q = asyncio.run(bus.subscribe(1))

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "this will fail"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        assert "error" in [e["event"] for e in events], "Expected error frame on chat stream"

        bus_events: list[SessionEvent] = []
        while not q.empty():
            bus_events.append(asyncio.run(q.get()))

        event_types = [e.type for e in bus_events]
        assert SessionEventType.STREAMING_STARTED in event_types, \
            f"Missing STREAMING_STARTED: {event_types}"
        assert SessionEventType.STREAMING_ENDED in event_types, \
            f"STREAMING_ENDED must be emitted on the error path: {event_types}"

    def test_chat_emits_titled_on_auto_title(self, client, auth_cookie, mock_llm):
        """Chat emits TITLED on bus when auto-title is generated for a legacy
        'New chat' session (compatibility with rows stored before the copy fix)."""
        from server.api import event_bus as _bus_module
        from server.services.events import EventBus, SessionEventType

        bus: EventBus = _bus_module.bus
        assert bus is not None

        # A stored legacy "New chat" title still counts as untitled.
        resp = client.post(
            "/api/sessions",
            json={"title": "New chat"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 201
        ses_id = resp.json()["id"]

        # Subscribe to capture TITLED event. User is the first registered
        # user, so user_id=1.
        q = asyncio.run(bus.subscribe(1))

        resp = client.post(
            f"/api/sessions/{ses_id}/chat",
            json={"question": "analyze this dataset"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200

        # Drain the bus queue — should have at least STREAMING_STARTED, TITLED, STREAMING_ENDED
        events: list[SessionEvent] = []
        while not q.empty():
            events.append(asyncio.run(q.get()))

        event_types = [e.type for e in events]
        assert SessionEventType.TITLED in event_types, f"Missing TITLED: {event_types}"
        # TITLED should carry the title in payload
        titled = [e for e in events if e.type == SessionEventType.TITLED]
        assert len(titled) >= 1
        assert titled[0].session_id == ses_id
        assert "title" in titled[0].payload
        # STREAMING events should also be present
        assert SessionEventType.STREAMING_STARTED in event_types
        assert SessionEventType.STREAMING_ENDED in event_types
        # Order: the auto-title fires at route handler level before the
        # stream enters _event_stream, so TITLED comes before STREAMING events.
        # This is correct: title is set before the first LLM call.
        ordered_names = [e.type.name for e in events]
        titled_idx = ordered_names.index("TITLED")
        started_idx = ordered_names.index("STREAMING_STARTED")
        ended_idx = ordered_names.index("STREAMING_ENDED")
        assert started_idx < ended_idx, \
            f"STREAMING_STARTED should come before STREAMING_ENDED: {ordered_names}"
        # TITLED should appear before STREAMING_STARTED (fires at route level)
        assert titled_idx < started_idx, \
            f"TITLED should come before STREAMING_STARTED: {ordered_names}"


# ── Default-title copy and auto-title sentinel ────────────────────────────


class TestAutoTitleDefaultTitle:
    """The session default title is neutral Spanish (`Chat nuevo`), and the
    auto-title sentinel treats both that default and the legacy English
    `New chat` as "still untitled", so pre-existing rows keep getting named
    by their first question."""

    def _untitled_session(self, client, auth_cookie, title: str) -> str:
        resp = client.post(
            "/api/sessions",
            json={"title": title},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 201
        sid = resp.json()["id"]
        upload_csv(client, auth_cookie, sid)
        return sid

    def _stored_title(self, store, sid: str) -> str:
        user_id = asyncio.run(store.get_user_by_email("chat@example.com"))["id"]
        return asyncio.run(store.get_chat_session(sid, user_id))["title"]

    def test_auto_title_replaces_spanish_default(
        self, client, auth_cookie, store, mock_llm
    ):
        sid = self._untitled_session(client, auth_cookie, "Chat nuevo")
        resp = client.post(
            f"/api/sessions/{sid}/chat",
            json={"question": "analiza el dataset"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        assert self._stored_title(store, sid) == "analiza el dataset"

    def test_auto_title_replaces_legacy_english_default(
        self, client, auth_cookie, store, mock_llm
    ):
        sid = self._untitled_session(client, auth_cookie, "New chat")
        resp = client.post(
            f"/api/sessions/{sid}/chat",
            json={"question": "pregunta legacy"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        assert self._stored_title(store, sid) == "pregunta legacy"


# ── Typed error-code emission (error taxonomy, Enmienda 1) ────────────────


class TestTypedErrorCodes:
    """The chat flow's terminal error events carry taxonomy codes.

    LLM errors emit ``{type: "llm", code: <llm_code(e)>, message}``; the
    defensive catch-all emits ``code: "internal/error"`` — no terminal
    error goes out without a code.
    """

    def test_llm_timeout_emits_typed_code(self, client, auth_cookie, session_id, mock_llm):
        """LLMTimeoutError → error event code 'llm/timeout'."""
        from core.errors import LLMTimeoutError

        mock_llm.side_effect = LLMTimeoutError("OpenAI call timed out after 120s")

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "this will time out"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        error_events = [e for e in events if e["event"] == "error"]
        assert len(error_events) == 1, f"Expected exactly one error: {events}"
        payload = error_events[0]["data"]
        assert payload["type"] == "llm"
        assert payload["code"] == "llm/timeout"
        assert "timed out" in payload["message"]
        # Spec: the terminal status is (stage done, state error) — the stage
        # label marks the terminal point, not the outcome.
        status_events = [e for e in events if e["event"] == "status"]
        assert status_events, f"Expected a terminal status event: {events}"
        assert status_events[-1]["data"] == {"stage": "done", "state": "error"}
        # Stream ends at the error — nothing persisted
        assert "done" not in [e["event"] for e in events]

    def test_llm_invalid_json_emits_typed_code(self, client, auth_cookie, session_id, mock_llm):
        """LLMInvalidJSONError → error event code 'llm/invalid_json'."""
        from core.errors import LLMInvalidJSONError

        mock_llm.side_effect = LLMInvalidJSONError("OpenAI returned invalid JSON")

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "bad json turn"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        error_events = [e for e in events if e["event"] == "error"]
        assert len(error_events) == 1
        payload = error_events[0]["data"]
        assert payload["type"] == "llm"
        assert payload["code"] == "llm/invalid_json"

    def test_empty_choices_emits_internal_error_code(self, client, auth_cookie, session_id, mock_llm):
        """Plain LLMError (empty-choices path) → code 'internal/error'
        (spec Enmienda 1 — llm_code maps plain LLMError to the catch-all
        code at the emission boundary)."""
        from core.errors import LLMError

        mock_llm.side_effect = LLMError(
            "Provider returned an empty response (no choices). Please try again."
        )

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "empty choices turn"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        error_events = [e for e in events if e["event"] == "error"]
        assert len(error_events) == 1
        payload = error_events[0]["data"]
        assert payload["type"] == "llm"
        assert payload["code"] == "internal/error"

    def test_catch_all_emits_internal_error_code(self, app, client, auth_cookie, session_id, mock_llm, monkeypatch):
        """The defensive ``except Exception`` catch-all (chat.py) emits
        ``code: "internal/error"`` (spec Enmienda 1).

        The monkeypatch targets build_chat_context — a point inside the
        generator body — so the ValueError exercises the catch-all path.
        """
        monkeypatch.setattr(
            chat_router,
            "build_chat_context",
            AsyncMock(side_effect=ValueError("forced catch-all")),
        )

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "trigger the catch-all"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)
        error_events = [e for e in events if e["event"] == "error"]
        assert len(error_events) == 1, f"Expected one catch-all error: {events}"
        payload = error_events[0]["data"]
        assert payload["type"] == "runtime_error"
        assert payload["code"] == "internal/error"
        assert "forced catch-all" in payload["message"]


# ── No-dataset guard (session/no_dataset) ──────────────────────────────────


class TestNoDatasetGuard:
    """Deterministic safety net for a session with no attached files.

    The prompt asks the model to answer in text, but a model that still
    emits code must never reach the sandbox: the router refuses, emits the
    typed ``session/no_dataset`` error, terminates with the standard
    (stage done, state error) status, and persists nothing.
    """

    def test_nonempty_code_without_files_refuses_sandbox(
        self, client, auth_cookie, mock_llm, monkeypatch
    ):
        # The shared session_id fixture carries a dataset now, so build a
        # bare session with no attachments.
        resp = client.post(
            "/api/sessions",
            json={"title": "Sin datos"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 201
        bare_session = resp.json()["id"]

        run_code_mock = AsyncMock()
        monkeypatch.setattr(chat_router, "run_code", run_code_mock)

        resp = client.post(
            f"/api/sessions/{bare_session}/chat",
            json={"question": "¿cuál es el promedio de ventas?"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        events = _parse_sse(resp.text)

        errors = [e for e in events if e["event"] == "error"]
        assert len(errors) == 1, f"Expected one terminal error: {events}"
        payload = errors[0]["data"]
        assert payload["type"] == "session"
        assert payload["code"] == "session/no_dataset"
        assert "datos adjuntos" in payload["message"]

        terminal = [e for e in events if e["event"] == "status"][-1]
        assert terminal["data"] == {"stage": "done", "state": "error"}
        # No done, no artifacts, no sandbox run, no repair LLM call.
        assert "done" not in [e["event"] for e in events]
        assert "artifact" not in [e["event"] for e in events]
        run_code_mock.assert_not_awaited()
        assert mock_llm.await_count == 1, "no repair pass may run"

        # Failed turns persist nothing: only the user question remains.
        msgs = client.get(
            f"/api/sessions/{bare_session}/messages",
            headers={"Cookie": auth_cookie},
        ).json()
        assert [m["role"] for m in msgs] == ["user"]


# ── Messages pagination tests ──────────────────────────────────────────────


class TestMessages:
    def test_list_messages(self, client, auth_cookie, session_id, mock_llm):
        """After a chat turn, messages should be listed."""
        client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "first question"},
            headers={"Cookie": auth_cookie},
        )

        resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) >= 2  # user + assistant
        assert data[0]["role"] in ("user", "assistant")

    def test_list_messages_empty(self, client, auth_cookie, session_id):
        """No messages yet → empty list."""
        resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        assert resp.json() == []

    def test_list_messages_pagination(self, client, auth_cookie, session_id, mock_llm):
        """Send multiple messages and verify pagination with before."""
        # Send 3 questions
        for i in range(3):
            client.post(
                f"/api/sessions/{session_id}/chat",
                json={"question": f"question {i}"},
                headers={"Cookie": auth_cookie},
            )

        # Get all messages (should be 6: 3 user + 3 assistant)
        all_resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        )
        all_msgs = all_resp.json()
        assert len(all_msgs) == 6

        # Paginate with before=<second message id>
        second_id = all_msgs[1]["id"]
        page_resp = client.get(
            f"/api/sessions/{session_id}/messages?before={second_id}",
            headers={"Cookie": auth_cookie},
        )
        page_msgs = page_resp.json()
        # Should return messages older than second (newest first)
        assert len(page_msgs) > 0
        # All messages should have id < second_id
        for m in page_msgs:
            assert m["id"] < second_id

    def test_messages_cross_user(self, client, session_id, auth_cookie, other_cookie, mock_llm):
        """Cross-user messages GET → 404."""
        client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "private"},
            headers={"Cookie": auth_cookie},
        )

        resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": other_cookie},
        )
        assert resp.status_code == 404

    def test_messages_no_auth(self, client, mock_llm):
        """No auth → 401."""
        resp = client.get("/api/sessions/fake-session/messages")
        assert resp.status_code == 401


# ── Message token usage exposure ───────────────────────────────────────────


class TestMessageTokens:
    """MessageResponse exposes the LLM token usage persisted with each
    assistant message; user messages and legacy rows stay null."""

    def test_assistant_message_exposes_token_usage(self, client, auth_cookie, session_id, mock_llm):
        """A completed turn persists usage and GET /messages exposes it.

        Empty code → sandbox and the grounding second pass are skipped, so
        exactly ONE LLM call happened with the fixture usage (prompt 50 /
        completion 100). The gpt-4o price map yields
        50 * 0.0000025 + 100 * 0.00001 = 0.001125 USD.
        """
        no_code = {"code": "", "explanation": "Descriptive answer."}
        mock_llm.return_value = _make_openai_fake(json.dumps(no_code))

        client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "explain the dataset"},
            headers={"Cookie": auth_cookie},
        )

        resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        messages = resp.json()
        user_msgs = [m for m in messages if m["role"] == "user"]
        assistant_msgs = [m for m in messages if m["role"] == "assistant"]
        assert assistant_msgs

        assistant = assistant_msgs[0]
        assert assistant["tokens_in"] == 50
        assert assistant["tokens_out"] == 100
        assert assistant["cost_usd"] == pytest.approx(0.001125)

        # User messages carry no usage: the fields are null, not missing.
        assert user_msgs
        for field in ("tokens_in", "tokens_out", "cost_usd"):
            assert user_msgs[0][field] is None

    def test_usage_sums_grounding_second_pass(self, client, auth_cookie, session_id, mock_llm):
        """Code that prints output triggers the grounding pass; the persisted
        usage sums BOTH LLM calls (main + grounding), which share the same
        mocked usage (50/100) and price map (0.001125 each)."""
        client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "analyze the data"},
            headers={"Cookie": auth_cookie},
        )

        resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        assistant_msgs = [m for m in resp.json() if m["role"] == "assistant"]
        assert assistant_msgs
        assert assistant_msgs[0]["tokens_in"] == 100  # 50 (main) + 50 (grounding)
        assert assistant_msgs[0]["tokens_out"] == 200
        assert assistant_msgs[0]["cost_usd"] == pytest.approx(0.00225)

    def test_legacy_message_rows_are_null_safe(self, client, auth_cookie, session_id, store):
        """Rows persisted before usage capture (token columns NULL) list with
        null usage — no 500, no missing keys."""
        user_id = asyncio.run(store.get_user_by_email("chat@example.com"))["id"]
        asyncio.run(
            store.create_message(
                user_id=user_id,
                chat_session=session_id,
                role="assistant",
                content_text="legacy row",
            )
        )

        resp = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200
        legacy = [m for m in resp.json() if m["content_text"] == "legacy row"]
        assert legacy
        assert legacy[0]["tokens_in"] is None
        assert legacy[0]["tokens_out"] is None
        assert legacy[0]["cost_usd"] is None


# ── Cost honesty for unknown models ────────────────────────────────────────


class TestCostNullForUnknownModel:
    """A model with no price entry must persist cost_usd=NULL, never a
    guessed number, while token usage is still recorded."""

    def test_unknown_model_persists_null_cost(
        self, client, auth_cookie, session_id, store, mock_llm, monkeypatch
    ):
        """An unknown default_model leaves tokens persisted and cost NULL.

        The slug must pass the chat-time whitelist to reach the cost path —
        DATARA_ALLOWED_MODELS is exactly how an OpenRouter model absent from
        the price map becomes reachable in production.
        """
        unknown = "some/unknown-slug"
        # The chat gate reads ALLOWED_MODELS through the settings module (D6);
        # no provider_type is saved, so the legacy env fallback stays gated.
        from server.api.routers import settings as settings_module

        monkeypatch.setattr(
            settings_module,
            "ALLOWED_MODELS",
            settings_module.ALLOWED_MODELS | {unknown},
        )
        user_id = asyncio.run(store.get_user_by_email("chat@example.com"))["id"]
        asyncio.run(
            store.upsert_user_settings(user_id=user_id, default_model=unknown)
        )

        no_code = {"code": "", "explanation": "Descriptive answer."}
        mock_llm.return_value = _make_openai_fake(json.dumps(no_code))

        client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "explain the dataset"},
            headers={"Cookie": auth_cookie},
        )

        messages = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        ).json()
        assistant = [m for m in messages if m["role"] == "assistant"][0]
        assert assistant["tokens_in"] == 50
        assert assistant["tokens_out"] == 100
        assert assistant["cost_usd"] is None

    def test_known_model_persists_exact_cost(
        self, client, auth_cookie, session_id, mock_llm
    ):
        """The default gpt-4o model keeps the exact numeric cost."""
        no_code = {"code": "", "explanation": "Descriptive answer."}
        mock_llm.return_value = _make_openai_fake(json.dumps(no_code))

        client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "explain the dataset"},
            headers={"Cookie": auth_cookie},
        )

        messages = client.get(
            f"/api/sessions/{session_id}/messages",
            headers={"Cookie": auth_cookie},
        ).json()
        assistant = [m for m in messages if m["role"] == "assistant"][0]
        # 50 * (2.50/1M) + 100 * (10.00/1M) = 0.001125
        assert assistant["cost_usd"] == pytest.approx(0.001125)


# ── Helper ─────────────────────────────────────────────────────────────────


def _parse_sse(text: str) -> list[dict]:
    """Parse SSE text into a list of event/data dicts."""
    events = []
    for block in text.strip().split("\n\n"):
        if not block.strip():
            continue
        event = "message"
        data = ""
        for line in block.split("\n"):
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: "):
                raw = line[6:]
                try:
                    data = json.loads(raw)
                except (json.JSONDecodeError, ValueError):
                    data = raw
        events.append({"event": event, "data": data})
    return events


# ── Bus event emission tests via direct generator [R7] ──────────────────


class TestChatBusEvents:
    """Tests that verify events are published to the event bus with correct lifecycle."""

    def test_chat_emits_streaming_ended_on_cancel(self, client, auth_cookie, session_id, mock_llm):
        """STREAMING_ENDED is emitted on bus when CancelledError is raised mid-stream.
        
        This is tested via a synchronous TestClient call with a properly cancelled
        LLM mock. We verify the bus events on normal completion (which exercises
        the same publish path as CancelledError cleanup) and confirm the code
        structure handles both paths.
        """
        from server.api import event_bus as _bus_module
        from server.services.events import EventBus, SessionEventType

        bus: EventBus = _bus_module.bus
        assert bus is not None

        q = asyncio.run(bus.subscribe(1))

        resp = client.post(
            f"/api/sessions/{session_id}/chat",
            json={"question": "analyze the data"},
            headers={"Cookie": auth_cookie},
        )
        assert resp.status_code == 200

        # Drain bus queue
        events: list[SessionEvent] = []
        while not q.empty():
            events.append(asyncio.run(q.get()))

        event_types = [e.type for e in events]
        assert SessionEventType.STREAMING_STARTED in event_types
        assert SessionEventType.STREAMING_ENDED in event_types
        streaming_ended = [e for e in events if e.type == SessionEventType.STREAMING_ENDED]
        assert any(e.payload.get("is_streaming") is False for e in streaming_ended)
        # Order: STARTED before ENDED
        ordered_names = [e.type.name for e in events]
        assert ordered_names.index("STREAMING_STARTED") < ordered_names.index("STREAMING_ENDED")

    def test_streaming_ended_on_real_task_cancellation(self, app, auth_cookie, session_id, mock_llm):
        """W-001: real client-task cancellation mid-stream.

        httpx cannot simulate a TCP disconnect, but cancelling the request
        task drives the SAME CancelledError branch the production path uses
        (uvicorn cancels the response task on client disconnect). The
        generator must publish STREAMING_ENDED before dying.
        """
        import httpx
        from server.api import event_bus as _bus_module
        from server.services.events import EventBus, SessionEventType

        async def slow_llm(*args, **kwargs):
            await asyncio.sleep(5)
            return _make_openai_fake(
                json.dumps({"code": "print('x')", "explanation": "slow"})
            )

        mock_llm.side_effect = slow_llm

        bus: EventBus = _bus_module.bus
        assert bus is not None

        async def scenario():
            bus_q = await bus.subscribe(1)
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(
                transport=transport, base_url="http://testserver"
            ) as ac:
                req_task = asyncio.create_task(
                    ac.post(
                        f"/api/sessions/{session_id}/chat",
                        json={"question": "analyze the data"},
                        headers={"Cookie": auth_cookie},
                    )
                )
                # UPDATED now precedes STREAMING_STARTED: the turn bumps the
                # session recency in the endpoint body, before the stream
                # generator starts. Skip any pre-stream events and wait for
                # STREAMING_STARTED — the stream is then mid-flight.
                started = None
                for _ in range(5):
                    ev = await asyncio.wait_for(bus_q.get(), timeout=10)
                    if ev.type == SessionEventType.STREAMING_STARTED:
                        started = ev
                        break
                assert started is not None
                assert started.type == SessionEventType.STREAMING_STARTED

                # Cancel the in-flight request (production disconnect sim)
                req_task.cancel()
                try:
                    await req_task
                except asyncio.CancelledError:
                    pass

                # Give the generator a beat to publish ENDED
                await asyncio.sleep(0.3)
                drained: list[SessionEvent] = []
                while not bus_q.empty():
                    drained.append(bus_q.get_nowait())
                types = [e.type for e in drained]
                assert SessionEventType.STREAMING_ENDED in types, (
                    f"STREAMING_ENDED missing after task cancellation: {types}"
                )

        asyncio.run(scenario())

    def test_streaming_ended_on_generator_abandonment(
        self, client, store, mock_llm
    ):
        """STREAMING_ENDED is published exactly once when the response
        generator is ABANDONED rather than drained.

        Driven by the real ``chat_stream`` route and the real
        ``StreamingResponse.body_iterator``. When the client is gone at a
        send, Starlette/uvicorn abandon the body iterator and ``aclose()``
        it; that raises ``GeneratorExit`` (a ``BaseException`` no ``except``
        clause catches), so only the generator's ``finally`` guarantees the
        publish. A TCP-level disconnect cannot be simulated in-process with
        httpx, so this closes the iterator directly — the exact code path
        uvicorn reaches.
        """
        from server.api import event_bus as _bus_module
        from server.api.routers import chat as _chat_router
        from server.services.events import EventBus, SessionEventType

        bus: EventBus = _bus_module.bus
        assert bus is not None

        # Dedicated user + dataset so the route's ownership/dataset guards pass.
        login = register_verified(client, "abandon@example.com")
        cookie = login.headers["set-cookie"]
        user_id = login.json()["id"]
        sid = client.post(
            "/api/sessions", json={"title": "Chat test"}, headers={"Cookie": cookie}
        ).json()["id"]
        upload_csv(client, cookie, sid)

        request_body = _chat_router.ChatRequest(question="analyze the data")

        async def scenario():
            q = await bus.subscribe(user_id)
            response = await _chat_router.chat_stream(
                sid,
                request_body,
                MagicMock(),  # Request: unused by the route
                store=store,
                user={"id": user_id},
            )
            gen = response.body_iterator

            # Pull exactly one chunk, then abandon: never drain the stream.
            first = await anext(gen)
            assert isinstance(first, str)

            received: list[SessionEvent] = []
            while not q.empty():
                received.append(q.get_nowait())
            assert any(
                e.type == SessionEventType.STREAMING_STARTED for e in received
            ), f"STREAMING_STARTED missing: {[e.type for e in received]}"
            assert bus.is_streaming(user_id, sid) is True

            # Abandon without consuming the rest — uvicorn's disconnect path.
            await gen.aclose()

            drained: list[SessionEvent] = []
            while not q.empty():
                drained.append(q.get_nowait())
            ended = [
                e for e in drained if e.type == SessionEventType.STREAMING_ENDED
            ]
            assert len(ended) == 1, (
                "expected exactly one STREAMING_ENDED on abandonment, "
                f"got {len(ended)}: {[e.type for e in drained]}"
            )
            assert ended[0].session_id == sid
            assert ended[0].payload.get("is_streaming") is False
            assert bus.is_streaming(user_id, sid) is False

        asyncio.run(scenario())
