"""User settings router: GET/PUT per-user settings (default_model + API key
presence).

The stored API key material NEVER leaves the server: GET returns only a
boolean ``has_api_key``; PUT accepts a new key (empty/omitted keeps the
current one, via the store's COALESCE upsert).
"""

from __future__ import annotations

import os
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from server.api.deps import current_user, get_store
from server.limits import get_limits
from server.services.base_url_guard import BaseUrlRejected, validate_base_url
from server.services.preferences import effective_preferences
from server.services.provider_registry import fetch_models
from server.services.sqlite_store import SqliteStore

router = APIRouter(prefix="/api/settings", tags=["settings"])

# Known OpenAI chat models accepted for default_model. The chat provider
# resolves this string per request, so an invalid value would only fail
# later (at chat time) — reject it here instead, at save time.
_BASE_MODELS = frozenset(
    {
        "gpt-4o",
        "gpt-4o-mini",
        "gpt-4.1",
        "gpt-4.1-mini",
        "gpt-4.1-nano",
        "gpt-4o-2024-08-06",  # Default model in chat.py
    }
)

# Curated slugs from the frontend recommended catalog
# (web/src/routes/settings/recommended.ts). They MUST be accepted here:
# otherwise the wizard's submit-time whitelist guard and the chat-time
# model gate reject models the UI actively recommends. Kept in sync with
# _MODEL_COST_MAP in server/services/llm_openai.py (priced at boot).
_RECOMMENDED_MODELS = frozenset(
    {
        "anthropic/claude-sonnet-5.5",
        "anthropic/claude-opus-5.5",
        "openai/gpt-6.1-sol",
        "meta/muse-spark-1.3",
        "inclusionai/ling-3.1-flash",
        "thinkingmachines/inkling:free",
        "nvidia/nemotron-3-ultra-550b-a55b:free",
        "google/gemma-4-31b-it:free",
    }
)


def _load_allowed_models() -> frozenset[str]:
    """Base whitelist + recommended catalog + DATARA_ALLOWED_MODELS.

    The extension supports alternative OpenAI-compatible backends (e.g.
    OpenRouter model slugs like ``z-ai/glm-4.7-flash``) pointed at via
    OPENAI_BASE_URL. Read once at import; restart the server to apply.
    """
    extra = os.environ.get("DATARA_ALLOWED_MODELS", "")
    return _BASE_MODELS | _RECOMMENDED_MODELS | {
        m.strip() for m in extra.split(",") if m.strip()
    }


ALLOWED_MODELS = _load_allowed_models()

# D6 — provider-aware model gate. The curated whitelist is OpenRouter/OpenAI
# centric, so enforcing it for every provider turned Groq / Ollama / LM Studio
# / Custom into dead-ends at chat time (model_not_allowed). These providers
# own their model catalogs and are trusted; only OpenRouter and the legacy
# env-fallback (provider_type is None) stay gated.
#
# This frozenset is the source of truth. The web UI mirrors it in
# web/src/routes/settings/modelGate.ts so the wizard and the hub render the
# model list the server will accept; tests/unit/architecture/
# test_model_gate_parity.py fails the build when the mirror drifts.
_UNRESTRICTED_PROVIDERS = frozenset({"groq", "ollama", "lmstudio", "custom"})


def allowed_models_for_provider(provider_type: str | None) -> frozenset[str] | None:
    """Return the curated whitelist for a provider, or ``None`` when ungated.

    D6 provider-aware gate: ``None`` means "no gate" — the caller must skip
    the model check entirely. Only OpenRouter and the legacy env fallback
    (``provider_type is None``) are restricted to ``ALLOWED_MODELS``; Groq,
    Ollama, LM Studio and Custom return ``None``.
    """
    if provider_type in _UNRESTRICTED_PROVIDERS:
        return None
    return ALLOWED_MODELS


class SettingsResponse(BaseModel):
    user_id: int
    has_api_key: bool = False
    default_model: str | None = None
    allowed_models: list[str] = []
    provider_type: Literal["openrouter", "ollama", "lmstudio", "groq", "custom"] | None = None
    base_url: str | None = None
    # Display preferences. GET always answers with the effective value, so a
    # user without a settings row still sees the behavior that was in place
    # before preferences existed.
    number_format: Literal["es", "intl"] = "es"
    date_format: Literal["relative", "absolute"] = "relative"
    currency_symbol: Literal["US$", "$", "USD", "none"] = "US$"
    open_behavior: Literal["new_session", "last_session"] = "new_session"
    # Resolved per-file upload cap in bytes, read from the environment on every
    # request (server/limits.py), so the Archivos size bar measures a file
    # against the cap the server will actually enforce. ``None`` means "not
    # read": the client draws its unknown state instead of assuming 100 MB.
    max_upload_bytes: int | None = None


class SettingsUpdateRequest(BaseModel):
    api_key: str | None = None
    default_model: str | None = None
    provider_type: Literal["openrouter", "ollama", "lmstudio", "groq", "custom"] | None = None
    base_url: str | None = Field(default=None, min_length=0)  # empty string allowed → clear
    number_format: Literal["es", "intl"] | None = None
    date_format: Literal["relative", "absolute"] | None = None
    currency_symbol: Literal["US$", "$", "USD", "none"] | None = None
    open_behavior: Literal["new_session", "last_session"] | None = None

    @field_validator("default_model")
    @classmethod
    def _normalize_default_model(cls, v: str | None) -> str | None:
        # Normalize only: empty/whitespace means "keep current value".
        # The whitelist check lives in update_settings (handler), where the
        # stored value is visible — re-saving an unchanged model that is no
        # longer whitelisted (e.g. server rebooted without
        # DATARA_ALLOWED_MODELS) must not block unrelated updates.
        if v is None:
            return None
        v = v.strip()
        return v or None

    @field_validator("base_url")
    @classmethod
    def _normalize_base_url(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        return v or None


class ModelInfo(BaseModel):
    """Model information returned by POST /api/settings/models."""
    id: str
    name: str


class FetchModelsError(BaseModel):
    """Error information returned by POST /api/settings/models on failure."""
    code: Literal["no_provider", "provider_error", "timeout", "network"]
    message: str


class ModelsResponse(BaseModel):
    """Response for POST /api/settings/models."""
    models: list[ModelInfo]
    error: FetchModelsError | None


@router.get("", response_model=SettingsResponse)
async def get_settings(
    store: SqliteStore = Depends(get_store),
    user: dict = Depends(current_user),
):
    """Return the current user's settings (no key material)."""
    settings = await store.get_user_settings(user["id"])
    preferences = effective_preferences(settings)
    if settings is None:
        return SettingsResponse(
            user_id=user["id"],
            allowed_models=sorted(ALLOWED_MODELS),
            max_upload_bytes=get_limits().max_upload_bytes,
            **preferences,
        )
    return SettingsResponse(
        user_id=settings["user_id"],
        has_api_key=bool(settings.get("api_key_enc")),
        default_model=settings["default_model"],
        provider_type=settings["provider_type"],
        base_url=settings["base_url"],
        allowed_models=sorted(ALLOWED_MODELS),
        max_upload_bytes=get_limits().max_upload_bytes,
        **preferences,
    )


@router.put("", response_model=SettingsResponse)
async def update_settings(
    body: SettingsUpdateRequest,
    store: SqliteStore = Depends(get_store),
    user: dict = Depends(current_user),
):
    """Update the current user's settings.

    Only provided fields are updated; omitted/empty fields keep their
    current value (the store upsert uses COALESCE for api_key/default_model,
    CASE flags for provider_type/base_url).

    Whitelist validation for default_model is now at chat time (Work Unit 4).
    This endpoint accepts any non-empty default_model string.
    """
    # Whitelist validation moved to chat time (Work Unit 4)
    # Any non-empty default_model is accepted here

    # Determine effective provider_type for SSRF guard: use provided value if
    # present, otherwise fetch current settings to know what's already stored.
    # Also need to preserve stored value for the upsert when omitted.
    effective_provider_type = body.provider_type
    stored_provider_type = None
    if "provider_type" not in body.model_fields_set:
        # provider_type omitted → need stored value for SSRF guard AND to keep it
        current = await store.get_user_settings(user["id"])
        stored_provider_type = current["provider_type"] if current else None
        effective_provider_type = stored_provider_type
    elif effective_provider_type is None and "provider_type" in body.model_fields_set:
        # provider_type was explicitly set to null → clear
        effective_provider_type = None
        stored_provider_type = None  # will be cleared

    # SSRF guard for base_url if provided (including empty string to clear)
    if "base_url" in body.model_fields_set:
        if body.base_url is not None and body.base_url != "":
            try:
                await validate_base_url(
                    body.base_url, provider_type=effective_provider_type
                )
            except BaseUrlRejected as e:
                raise HTTPException(
                    status_code=422,
                    detail={"code": e.code, "message": e.reason},
                )
        # empty string "" is normalized to None by the validator → clear

    # Determine which fields were provided for the CASE-flag upsert
    provider_type_provided = "provider_type" in body.model_fields_set
    base_url_provided = "base_url" in body.model_fields_set

    # Use stored_provider_type when omitted, otherwise body.provider_type
    upsert_provider_type = stored_provider_type if stored_provider_type is not None else body.provider_type

    result = await store.upsert_user_settings(
        user["id"],
        api_key_enc=body.api_key or None,
        default_model=body.default_model,
        provider_type=upsert_provider_type,
        base_url=body.base_url,  # None or normalized value
        provider_type_provided=provider_type_provided,
        base_url_provided=base_url_provided,
        number_format=body.number_format,
        date_format=body.date_format,
        currency_symbol=body.currency_symbol,
        open_behavior=body.open_behavior,
    )
    return SettingsResponse(
        user_id=result["user_id"],
        has_api_key=bool(result.get("api_key_enc")),
        default_model=result["default_model"],
        provider_type=result["provider_type"],
        base_url=result["base_url"],
        allowed_models=sorted(ALLOWED_MODELS),
        # The mutation answers with the same shape the GET does, so a cached
        # settings read never loses the limit after a preference update.
        max_upload_bytes=get_limits().max_upload_bytes,
        **effective_preferences(result),
    )


@router.post("/models", response_model=ModelsResponse)
async def fetch_available_models(
    store: SqliteStore = Depends(get_store),
    user: dict = Depends(current_user),
):
    """Fetch available models from the configured provider.
    
    Uses saved provider settings (provider_type, base_url, api_key) to
    query the provider's model list endpoint. Always returns HTTP 200
    with {models: [...], error: null|{code, message}} shape.
    
    The returned models are NOT filtered by DATARA_ALLOWED_MODELS.
    """
    settings = await store.get_user_settings(user["id"])
    if not settings:
        return ModelsResponse(
            models=[],
            error=FetchModelsError(
                code="no_provider",
                message="No provider configured",
            ),
        )
    
    provider_type = settings.get("provider_type")
    api_key = settings.get("api_key_enc")
    base_url = settings.get("base_url")
    
    result = await fetch_models(
        provider_type=provider_type,
        api_key=api_key,
        base_url=base_url,
    )
    
    return ModelsResponse(
        models=result["models"],
        error=FetchModelsError(**result["error"]) if result["error"] else None,
    )
