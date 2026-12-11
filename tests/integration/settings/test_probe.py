"""Integration tests for the settings connection probe (POST /api/settings/probe).

The probe exists because the "connection test" used to be
``POST /api/settings/models``, which only lists models: OpenRouter's model
list is public, so a garbage key still returned 200 and the app said
"Guardado · Conectado" (S8). The probe performs a real, minimal completion
with the stored credentials, exercising the key itself.
"""

import asyncio

import httpx
import openai
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from core.errors import LLMError, LLMTimeoutError
from server.api import store as api_store
from server.api.routers.auth import router as auth_router
from server.api.routers.settings import router as settings_router
from server.services.sqlite_store import SqliteStore
from tests.test_helpers import apply_all_migrations, register_verified

DEFAULT_MODEL = "anthropic/claude-sonnet-5.5"


@pytest.fixture
def app():
    application = FastAPI()
    application.include_router(auth_router)
    application.include_router(settings_router)

    s = SqliteStore(db_path=":memory:")

    async def _setup():
        await s.connect()
        await apply_all_migrations(s)

    asyncio.run(_setup())
    api_store._store = s

    yield application

    asyncio.run(s.close())
    api_store._store = None


@pytest.fixture
def client(app):
    return TestClient(app)


@pytest.fixture
def auth_client(client):
    return register_verified(client, "probe@example.com").headers["set-cookie"]


class _FakeProvider:
    """Stand-in for the provider built by ``build_provider``.

    Records the ``complete`` call so the test can prove the handler used the
    one-token minimal call, and raises the configured error (if any) to
    exercise the mapping.
    """

    def __init__(self, error=None):
        self.error = error
        self.calls = []

    async def complete(self, messages, *, max_tokens=4096, **kwargs):
        self.calls.append((messages, max_tokens))
        if self.error is not None:
            raise self.error
        return object()


def _patch_provider(monkeypatch, *, error=None):
    """Patch the symbol the router calls and capture its build arguments."""
    fake = _FakeProvider(error)
    captured = {}

    def fake_build_provider(**kwargs):
        captured.update(kwargs)
        return fake

    monkeypatch.setattr(
        "server.api.routers.settings.build_provider", fake_build_provider
    )
    return fake, captured


def _set_provider(client, cookie, **overrides):
    body = {
        "provider_type": "openrouter",
        "base_url": "https://openrouter.ai/api/v1",
        "api_key": "sk-test-key",
        "default_model": DEFAULT_MODEL,
    }
    body.update(overrides)
    resp = client.put("/api/settings", json=body, headers={"Cookie": cookie})
    assert resp.status_code == 200, resp.text


def _auth_error(status=401):
    """Build the SDK error a rejected credential produces."""
    request = httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions")
    response = httpx.Response(
        status, request=request, json={"error": {"message": "rejected"}}
    )
    error_cls = (
        openai.AuthenticationError if status == 401 else openai.PermissionDeniedError
    )
    return error_cls(
        "rejected", response=response, body={"error": {"message": "rejected"}}
    )


class TestProbe:
    """Four cases for POST /api/settings/probe."""

    def test_no_provider(self, client, auth_client):
        """No saved settings row → ok false, code no_provider, HTTP 200."""
        resp = client.post("/api/settings/probe", headers={"Cookie": auth_client})
        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is False
        assert data["model"] is None
        assert data["error"] is not None
        assert data["error"]["code"] == "no_provider"

    def test_rejected_credential(self, client, auth_client, monkeypatch):
        """A rejected key → ok false, code provider_error, Spanish message."""
        _set_provider(client, auth_client)
        _patch_provider(monkeypatch, error=_auth_error(401))

        resp = client.post("/api/settings/probe", headers={"Cookie": auth_client})

        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is False
        assert data["error"]["code"] == "provider_error"
        assert (
            data["error"]["message"]
            == "La clave no es válida o el proveedor la rechazó."
        )

    def test_forbidden_wrapped_as_plain_error_keeps_the_friendly_copy(
        self, client, auth_client, monkeypatch
    ):
        """A 403 reaches the router as a plain LLMError with the SDK's English text.

        The provider wrapper types a 401 (AuthInvalidKeyError) but re-raises any
        other status error as LLMError, so a 403 used to surface on screen as
        "Client error '403 Forbidden' for url ...". An authentication rejection
        gets the same sentence whatever status carried it.
        """
        _set_provider(client, auth_client)
        _patch_provider(
            monkeypatch,
            error=LLMError(
                "Client error '403 Forbidden' for url "
                "'https://openrouter.ai/api/v1/chat/completions'"
            ),
        )

        resp = client.post("/api/settings/probe", headers={"Cookie": auth_client})

        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is False
        assert data["error"]["code"] == "provider_error"
        assert (
            data["error"]["message"]
            == "La clave no es válida o el proveedor la rechazó."
        )

    def test_unknown_model_gets_a_readable_message(
        self, client, auth_client, monkeypatch
    ):
        """A 404 for a model the provider does not serve must not leak the SDK text."""
        _set_provider(client, auth_client)
        _patch_provider(
            monkeypatch,
            error=LLMError(
                "Error code: 404 - {'error': {'message': 'The model "
                "`anthropic/claude-sonnet-5.5` does not exist', 'code': "
                "'model_not_found'}}"
            ),
        )

        resp = client.post("/api/settings/probe", headers={"Cookie": auth_client})

        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is False
        assert data["error"]["code"] == "provider_error"
        assert (
            data["error"]["message"]
            == "El proveedor no reconoce ese modelo. Elige otro o revisa el nombre."
        )

    def test_valid_credential(self, client, auth_client, monkeypatch):
        """A working credential → ok true with the model echoed."""
        _set_provider(client, auth_client)
        fake, captured = _patch_provider(monkeypatch)

        resp = client.post("/api/settings/probe", headers={"Cookie": auth_client})

        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is True
        assert data["error"] is None
        assert data["model"] == DEFAULT_MODEL
        # The stored credential and model reached build_provider, and the
        # call was the one-token minimal completion.
        assert captured["provider_type"] == "openrouter"
        assert captured["api_key"] == "sk-test-key"
        assert captured["model"] == DEFAULT_MODEL
        assert captured["base_url"] == "https://openrouter.ai/api/v1"
        assert captured["timeout"] == 20
        assert fake.calls[0][1] == 1

    def test_timeout(self, client, auth_client, monkeypatch):
        """A provider timeout → ok false, code timeout."""
        _set_provider(client, auth_client)
        _patch_provider(monkeypatch, error=LLMTimeoutError("too slow"))

        resp = client.post("/api/settings/probe", headers={"Cookie": auth_client})

        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is False
        assert data["error"]["code"] == "timeout"
