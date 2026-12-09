"""Chat router: SSE chat stream and message history.

- ``POST /api/sessions/{id}/chat`` — returns ``text/event-stream``
  (SSE events: ``status``, ``token``, ``artifact``, ``done``, ``error``)
- ``GET /api/sessions/{id}/messages`` — paginated message history

Flow per design Chat Flow steps 1–9:
1. Validate ownership
2. Persist user message
3. Load context (profiles + message window)
4. Call LLM (non-streamed, json_schema)
5. Emit status(llm done) → token deltas
6. Run sandbox (bounded auto-repair: runtime_error → 1 repair attempt)
7. Second-pass grounded narrative (pre-persist rewrite: replaces the
   streamed approach in the persisted message so the refetched
   answer carries only real computed numbers)
8. Persist assistant message BEFORE emitting artifacts (persist-then-emit)
9. Emit artifact → narrative deltas → status(done) → done {message_id}
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from core.errors import (
    LLMError,
    SandboxError,
    SandboxImportError,
    SandboxMemoryError,
    SandboxRuntimeError,
    SandboxSyntaxError,
    SandboxTimeoutError,
)
from server.api import event_bus as _event_bus_module
from server.api.deps import current_user, get_store
from server.api.routers.sessions import DEFAULT_SESSION_TITLE
from server.services.chat_context import build_chat_context
from server.services.error_taxonomy import (
    FILE_NOT_PROFILED_CODE,
    INTERNAL_ERROR_CODE,
    NO_DATASET_CODE,
    llm_code,
    sandbox_code,
)
from server.services.events import SessionEvent, SessionEventType
from server.services.llm_openai import OpenAIProvider
from server.services.preferences import (
    NUMBER_FORMAT_ES,
    effective_preferences,
    grounding_number_instruction,
    narrative_number_instruction,
)
from server.services.sandbox_local import run_code
from server.services.sqlite_store import SqliteStore
from server.services.provider_registry import build_provider, ProviderType
from server.api.routers import settings as settings_module

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/sessions", tags=["chat"])

# Legacy English default title. Rows created before the Spanish default may
# still carry it, so the auto-title sentinel treats it as untitled too.
LEGACY_SESSION_TITLE = "New chat"

# Titles that mean "still untitled": the empty string (kept as before), the
# current Spanish default, and the legacy English one for backward compat.
UNTITLED_SESSION_TITLES = ("", DEFAULT_SESSION_TITLE, LEGACY_SESSION_TITLE)

# JSON schema for chat LLM responses (Decision #6)
_CHAT_JSON_SCHEMA: dict[str, Any] = {
    "type": "json_schema",
    "json_schema": {
        "name": "code_gen",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "code": {"type": "string"},
                "explanation": {"type": "string"},
            },
            "required": ["code", "explanation"],
            "additionalProperties": False,
        },
    },
}

# Default LLM model
_DEFAULT_MODEL = "gpt-4o-2024-08-06"


# ── Request / Response schemas ─────────────────────────────────────────────────


class ChatRequest(BaseModel):
    question: str
    # Retry re-runs the last failed turn: the question is NOT re-persisted
    # (it is already in history) and failed turns persist nothing.
    retry: bool = False
    # Edit question (truncate): delete this user message and every later turn,
    # then ask the edited question as a normal turn. A corrected question
    # invalidates every answer computed from the previous one.
    edit_message_id: int | None = None


class MessageResponse(BaseModel):
    id: int
    role: str
    content_text: str
    code: str | None = None
    artifacts: list[dict] | None = None
    model: str | None = None
    # LLM token usage (assistant turns). NULL for user messages and for
    # rows persisted before usage capture existed — the UI hides the meta
    # line when these are null.
    tokens_in: int | None = None
    tokens_out: int | None = None
    cost_usd: float | None = None
    created_at: str | None = None


# ── Provider resolution ────────────────────────────────────────────────────────


async def _resolve_model(
    store: SqliteStore,
    user_id: int,
) -> str:
    """Resolve the model for a user, checking against whitelist.
    
    Returns the resolved model name.
    """
    settings = await store.get_user_settings(user_id)
    model = _DEFAULT_MODEL
    
    if settings and settings.get("default_model"):
        model = settings["default_model"]
    
    return model


async def _resolve_provider_type(
    store: SqliteStore,
    user_id: int,
) -> str | None:
    """Resolve the user's saved provider_type.

    Returns ``None`` when unset, which is the legacy env fallback (still
    gated by the curated whitelist per D6).
    """
    settings = await store.get_user_settings(user_id)
    if settings and settings.get("provider_type"):
        return settings["provider_type"]
    return None


async def _resolve_provider(
    store: SqliteStore,
    user_id: int,
) -> OpenAIProvider:
    """Resolve the LLM provider for a user.

    Uses saved provider_type, api_key_enc, base_url if available.
    Resolution order for base_url: saved → OPENAI_BASE_URL env → default.
    provider_type=custom with empty base_url → env fallback without error.
    """
    settings = await store.get_user_settings(user_id)
    api_key = None
    model = _DEFAULT_MODEL
    provider_type: ProviderType | None = None
    base_url: str | None = None
    
    if settings:
        if settings.get("api_key_enc"):
            api_key = settings["api_key_enc"]
        if settings.get("default_model"):
            model = settings["default_model"]
        if settings.get("provider_type"):
            provider_type = settings["provider_type"]  # type: ignore
        if settings.get("base_url"):
            base_url = settings["base_url"]
    
    # provider_type=custom with empty base_url → env fallback without error
    # (mirrors api_key fallback)
    if provider_type == "custom" and not base_url:
        # Let build_provider handle env fallback (base_url=None)
        base_url = None
    
    return build_provider(
        provider_type=provider_type,
        api_key=api_key,
        model=model,
        base_url=base_url,
        timeout=120.0,
    )


# ── SSE helpers ────────────────────────────────────────────────────────────────


def _sse_event(event: str, data: object) -> str:
    """Format a single SSE frame."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def _emit_token_deltas(
    text: str,
    chunk_size: int = 80,
) -> AsyncIterator[str]:
    """Yield progressive token deltas of the already-complete explanation text.

    Per Decision #11: the LLM call is non-streamed (json_schema), but the
    explanation text is delivered as progressive ``token`` SSE deltas so
    the user sees reasoning as it's "typed out."
    """
    for i in range(0, len(text), chunk_size):
        yield _sse_event("token", text[i : i + chunk_size])
        await asyncio.sleep(0.01)  # small delay for human-readable pacing


# Narrative number format: Spanish convention (dot thousands, comma decimal),
# matching the UI (ChatMessage.formatThousands/formatCost). The formatter only
# fires on 7+ fractional digits — a backstop for full-precision floats the model
# leaks despite the prompt rule; short decimals pass through untouched.
_NARRATIVE_NUMBER = re.compile(
    r"(?<![\d.,])"
    r"(?:"
    r"\d{1,3}(?:\.\d{3})+,\d{7,}"   # Spanish grouped, comma decimal
    r"|\d{1,3}(?:,\d{3})+\.\d{7,}"  # English grouped, dot decimal
    r"|\d+[.,]\d{7,}"               # ungrouped, either separator
    r")"
    # Reject a following digit, or a separator followed by a digit (partial
    # match into a longer decimal), but allow a sentence-terminating "." / ",".
    r"(?!\d|[.,]\d)"
)


def _parse_narrative_number(token: str) -> float:
    """Parse a numeric literal in either English or Spanish convention.

    When both separators appear the LAST one is the decimal separator and the
    other is grouping; a repeated single separator is grouping; a lone
    separator is decimal.
    """
    has_dot = "." in token
    has_comma = "," in token
    if has_dot and has_comma:
        if token.rfind(",") > token.rfind("."):
            return float(token.replace(".", "").replace(",", "."))
        return float(token.replace(",", ""))
    if has_comma:
        return float(token.replace(",", "."))
    if token.count(".") > 1:
        return float(token.replace(".", ""))
    return float(token)


def _to_spanish_number(english: str) -> str:
    """Swap an English-formatted number (1,234.5) to Spanish (1.234,5)."""
    return english.replace(",", "\x00").replace(".", ",").replace("\x00", ".")


def _format_narrative_numbers(text: str, number_format: str = NUMBER_FORMAT_ES) -> str:
    """Cap decimal places of numeric literals in narrative text to 6.

    Rewrites matched literals to the user's chosen convention (Spanish by
    default: dot thousands, comma decimal; ``intl``: comma thousands, dot
    decimal) rounded to 6 places with trailing zeros stripped. Shorter
    decimals, integers, and non-numeric tokens (prod_004, dates) pass through.
    """
    def _repl(match: re.Match[str]) -> str:
        value = _parse_narrative_number(match.group(0))
        english = f"{value:,.6f}".rstrip("0").rstrip(".")
        return english if number_format == "intl" else _to_spanish_number(english)

    return _NARRATIVE_NUMBER.sub(_repl, text)


def _build_repair_feedback(error: dict[str, Any]) -> str:
    """Build the repair-pass feedback user message from a sandbox error.

    Carries the taxonomy code, the error message and the traceback when
    the payload provides one. It deliberately carries NO trace of the
    failed attempt's explanation or generated code: the repair LLM call
    regenerates from the fresh context (spec automatic-repair REQ-3).
    The traceback embeds the failing source line, which is sufficient
    for regeneration; on a hard crash (no traceback) the message embeds
    the stderr tail.
    """
    lines = [
        "The Python code you generated failed during execution.",
        f"Error type: {sandbox_code(error.get('type', 'runtime_error'))}",
        f"Error message: {error.get('message', '')}",
    ]
    if error.get("traceback"):
        lines += ["Traceback:", error["traceback"]]
    lines.append(
        "Generate corrected Python code that fixes this failure and answers "
        "the original question. Respond with the same JSON format "
        "({'code': ..., 'explanation': ...})."
    )
    return "\n".join(lines)


def _staged_label_for_file(
    profiles: list[dict[str, Any]] | None,
    file_id: Any,
) -> str | None:
    """The staged name (``dataset_N.ext``) of the profile for *file_id*.

    Profiles are matched by ``file_id`` (F6-advisories S7): F6 neutralizes the
    outgoing ``filename``/``path`` to the staged label, so the crossing's real
    ``left_filename``/``right_filename`` no longer identify a profile. A
    missing id matches nothing: without this guard a ``None`` lookup would
    equal a profile that has no ``file_id`` at all (F6-advisories-2 S4).
    """
    if file_id is None:
        return None
    for profile in profiles or []:
        if profile.get("file_id") == file_id:
            return profile.get("path")
    return None


def _crossing_datasets_are_profiled(
    profiles: list[dict[str, Any]] | None,
    crossing: dict[str, Any] | None,
) -> bool:
    """Whether both sides of *crossing* are datasets this prompt describes.

    The crossing block points the model at "its 'path' above", so rendering it
    while one side is missing from ``profiles`` would send the model looking for
    a path the prompt never gave it — a file deleted from disk cannot be
    re-profiled by the lazy path either. With no profile for that side the
    no-datasets branch already refuses to write code, and emitting both
    instructions at once would contradict itself.

    Matching is by ``file_id`` (F6-advisories S7), because F6 sends only staged
    filenames: the crossing's real filenames must not decide this.
    """
    if not crossing:
        return False
    return (
        _staged_label_for_file(profiles, crossing.get("left_file_id")) is not None
        and _staged_label_for_file(profiles, crossing.get("right_file_id")) is not None
    )


def build_system_prompt(
    profiles: list[dict[str, Any]] | None = None,
    number_format: str = NUMBER_FORMAT_ES,
    crossing: dict[str, Any] | None = None,
) -> str:
    """Assemble the chat system prompt.

    Single source of truth shared by the chat router and the regression
    bench (scripts/bench.py). The bench previously used a hand-copied
    template that had drifted from this assembly AND never included the
    profile JSON, so it validated a prompt the app did not run.

    ``number_format`` is the user's preference ("es" or "intl"); the default
    reproduces the pre-preference Spanish prompt byte-for-byte.

    ``crossing`` is the session's confirmed crossing recipe (F5) or ``None``.
    Per Decision A3 it travels as EXACT instructions — which files, which keys,
    which join kind, end in ``df_result`` — never as code injected into the
    sandbox, so the model still writes the merge itself from one source of
    truth. With ``crossing=None`` the prompt is byte-identical to before.
    """
    system_prompt = (
        "You are a data analysis assistant. The user's datasets are described below. "
        "Generate Python code (pandas, numpy, plotly) to answer their question. "
        "For any chart or plot, use plotly (px or go) and assign the figure to a "
        "variable named fig — matplotlib does not exist in the sandbox and any "
        "matplotlib import fails. "
        "Return valid JSON with 'code' and 'explanation' fields only."
    )
    if profiles:
        system_prompt += f"\n\nAvailable datasets:\n{json.dumps(profiles, indent=2)}"
        system_prompt += (
            "\n\nIMPORTANT — file access: the code runs in a FRESH temporary "
            "working directory and the datasets are staged there under the "
            "'path' values above. Read each dataset with EXACTLY its 'path' "
            "value (a filename in the working directory), e.g. "
            "df = pd.read_csv('<path>'). Never invent paths."
        )
        if any(p.get("sheet_index") is not None for p in profiles):
            # F3: a selected XLSX sheet must drive the read. The dataset
            # carries the sheet's ordinal index, never the user-typed label
            # (F6-advisories-2 S6), so the label cannot leak into the prompt.
            # Conditional on a non-null 'sheet_index' so CSV/TSV/JSON sessions
            # keep the exact read_csv guidance above.
            system_prompt += (
                "\n\nIMPORTANT — selected Excel sheet: a dataset whose entry "
                "above has a non-null 'sheet_index' is an Excel workbook and "
                "MUST be read from that sheet by position, e.g. "
                "df = pd.read_excel('<path>', sheet_name=<sheet_index>) — "
                "the index is an integer: pass it unquoted, not as a string. "
                "Do NOT use read_csv for a dataset that has a 'sheet_index'. "
                "Datasets with a null 'sheet_index' keep the read_csv example "
                "above."
            )
        system_prompt += (
            "\n\nIMPORTANT — dataset facts (citation discipline): each "
            "dataset has an authoritative 'row_count' = total data rows. "
            "When stating how many rows a dataset has, cite that number "
            "EXACTLY — never derive dataset size from per-column stats. "
            "In the stats, 'unique_count' is the number of DISTINCT values "
            "in that ONE column, not the dataset size. Describe date "
            "coverage only from explicit min/max when present, or from "
            "dates your code actually computed — never infer a range from "
            "the 5 sample values. Quote means/mins/maxes exactly as they "
            "appear in the profile; do not round or retype them."
        )
    else:
        system_prompt += (
            "\n\nIMPORTANT — no datasets: no dataset file is attached to "
            "this session. If the user's request needs data, do NOT write "
            "or run code, and do NOT invent, synthesize, fabricate or "
            "assume a dataframe. Reply in plain text asking the user to "
            "attach a dataset file to this session first (CSV, TSV, XLSX "
            "or JSON) and then ask again. General, non-data questions "
            "(greetings, conceptual questions) may still be answered "
            "normally in text."
        )
    if _crossing_datasets_are_profiled(profiles, crossing):
        # F5 / T3: the analyst confirmed this recipe, so the turn's dataset is
        # the crossing's RESULT. The instruction ends on the label the sandbox
        # publishes (df_result), which is the only table the user will see.
        # S7: each side is named by its staged label (the profile's 'path'),
        # never the real filename the crossing carries.
        left_label = _staged_label_for_file(profiles, crossing.get("left_file_id"))
        right_label = _staged_label_for_file(profiles, crossing.get("right_file_id"))
        system_prompt += (
            "\n\nIMPORTANT — dataset crossing (confirmed by the user):"
            f"\n- left dataset: '{left_label}' "
            "(read it from its 'path' above), "
            f"key '{crossing.get('left_key', '')}'"
            f"\n- right dataset: '{right_label}' "
            "(read it from its 'path' above), "
            f"key '{crossing.get('right_key', '')}'"
            f"\n- join kind: '{crossing.get('how', '')}'"
            "\nThe user's questions in this session are about the joined "
            "dataset, not about either file alone. Build the crossed dataset "
            "with pd.merge(...) using exactly those keys and that join kind, "
            "and assign the merged frame to a variable named df_result — it "
            "is the dataset the user's questions are about, and the existing "
            "capture rule only publishes df_result. Never re-derive the keys, "
            "never pick a different join kind and never cross any other pair "
            "of datasets."
        )
    system_prompt += (
        "\n\nIMPORTANT — execution model: every turn runs in a completely "
        "fresh sandbox. NOTHING persists between turns: no variables, no "
        "imports, no previous DataFrames. Your code must load the data "
        "itself and define every variable it uses, starting from scratch. "
        "Never reference df or any variable defined in a previous turn."
        "\n\nIMPORTANT — locale restriction: the sandbox runs with only the "
        "C/POSIX locale. NEVER use locale.setlocale (it raises locale.Error "
        "for any non-C locale) or any other locale-dependent formatting. "
        "If the answer needs localized names (e.g. weekday or month names "
        "in Spanish), map them yourself with a plain list or dict of names."
        "\n\nIMPORTANT — output size: keep 'explanation' under 120 words "
        "and never echo the question back. The JSON must always be "
        "complete and properly closed; prefer shorter code over an "
        "incomplete answer."
        "\n\nIMPORTANT — surfacing results: the chat UI only displays "
        "figures (variables named fig, fig1, fig2...), ONE result table "
        "(a DataFrame named df_result or df_<name>) and printed output. "
        "The user NEVER sees console output unless it is printed or "
        "assigned to such variables. So: (1) assign the single result "
        "table to a DataFrame variable named df_result (or one "
        "df_<name>); if the question seems to need several tables, still "
        "surface ONLY the main result as df_result and give any other "
        "frame a non-df name so it never renders; (2) print() the key "
        "metrics; (3) state the main numbers directly in 'explanation' — "
        "never just describe what the code computes. Load the raw dataset "
        "into 'df' and do NOT reassign 'df' with a filtered/aggregated "
        "result: use a new df_<name> variable instead, so the raw dataset "
        "preview is not the table the user sees."
        "\n\nIMPORTANT — monthly aggregation: when grouping or "
        "resampling by month, anchor each label to the FIRST day of "
        "the month (resample('MS') or .dt.to_period('M').dt.start_time), "
        "never month-end ('M'), so chart bars align under the correct "
        "month label. On monthly charts force one tick per month: "
        "fig.update_xaxes(dtick='M1', tickformat='%b %Y')."
        "\n\nIMPORTANT — empty results: if a filter or groupby returns "
        "zero rows, SAY that plainly in 'explanation' (e.g. 'no hay "
        "ventas de ese producto en esas ciudades') and do NOT plot the "
"empty frame. NEVER invent, estimate or use placeholder values "
        "(no X, Y, Z, W): every number in 'explanation' must be one you "
        "actually computed. Write plain text: no Markdown, no **."
        "\n\nIMPORTANT — intent routing: First classify whether the user's question is descriptive or analytical. "
        "Descriptive questions ask about dataset characteristics (e.g., '¿De qué trata este dataset?', 'what are the columns?', 'how many rows?') "
        "— answer these with a narrative-only response citing row_count and key profile facts. Return empty code (\"code\": \"\") and emit zero artifacts. "
        "Analytical questions ask for computation, aggregation, filtering, or visualization — generate Python code to compute the answer, then "
        "write a grounded explanation that cites the computed numbers. "
        "IMPORTANT: in the pre-code explanation describe WHAT you will compute — NEVER invent or estimate specific result values; "
        "the exact numbers only exist after the code executes."
        "\n\nIMPORTANT — narrative quality: Write natural professional Spanish. Start with the conclusion or key finding. "
        + narrative_number_instruction(number_format)
        + "Never dump raw column listings or generate unsolicited charts. "
        "No Markdown formatting: use plain text, no **bold**, no bullet lists."
        "\n\nIMPORTANT — single result table: assign the final result to EXACTLY ONE df_ variable (df_result or df_<name>). "
        "Never store the same data under two df_ names (each df_ renders as a separate table): reuse and overwrite the same variable instead. "
        "Intermediate or filtered frames must use non-df names (aux, filtrado) so they don't render as tables."
    )
    return system_prompt


# ── Routes ─────────────────────────────────────────────────────────────────────


@router.post("/{session_id}/chat")
async def chat_stream(
    session_id: str,
    body: ChatRequest,
    request: Request,
    store: SqliteStore = Depends(get_store),
    user: dict = Depends(current_user),
):
    """Chat endpoint — returns a ``text/event-stream`` SSE response.

    The client sends a question and receives a stream of SSE events:
    ``status``, ``token``, ``artifact``, ``done``, ``error``.
    """
    user_id = user["id"]

    # Step 1: Validate chat session ownership
    session = await store.get_chat_session(session_id, user_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Chat session not found")
    
    # Chat-time model whitelist enforcement (design D8), provider-aware (D6).
    # Must happen BEFORE user message persistence and BEFORE SSE stream starts.
    model = await _resolve_model(store, user_id)
    provider_type = await _resolve_provider_type(store, user_id)
    allowed = settings_module.allowed_models_for_provider(provider_type)
    if allowed is not None and model not in allowed:
        allowed_list = ", ".join(sorted(allowed))
        raise HTTPException(
            status_code=422,
            detail={
                "code": "model_not_allowed",
                "message": f"El modelo '{model}' no está permitido. Modelos permitidos: {allowed_list}."
            }
        )

    # Edit question (truncate): replacing a user message invalidates that turn
    # and every later turn, so delete them all and then persist the edited
    # question exactly like a normal turn below.
    if body.edit_message_id is not None:
        if body.retry:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "invalid_request",
                    "message": (
                        "No se puede editar una pregunta y reintentar el mismo "
                        "turno a la vez."
                    ),
                },
            )
        # Ownership is enforced in get_message; a foreign session id is
        # indistinguishable from a missing message (no existence leak).
        target = await store.get_message(body.edit_message_id, user_id)
        if target is None or target["chat_session"] != session_id:
            raise HTTPException(status_code=404, detail="Message not found")
        if target["role"] != "user":
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "invalid_edit_target",
                    "message": "Solo se puede editar una pregunta tuya.",
                },
            )
        await store.delete_messages_from(user_id, session_id, body.edit_message_id)
        # A truncated history invalidates the clients' pagination chain: the
        # deleted rows are gone and the re-asked turn gets HIGHER ids, so a
        # client cannot tell its stale windows from live ones locally. Every
        # tab of this user must drop its loaded windows. Persist-then-emit: the
        # truncation is committed before this event; the payload names the
        # first deleted id.
        bus = _event_bus_module.bus
        if bus is not None:
            bus.publish(
                user_id,
                SessionEvent(
                    type=SessionEventType.HISTORY_TRUNCATED,
                    session_id=session_id,
                    timestamp=time.time(),
                    payload={"from_message_id": body.edit_message_id},
                ),
            )
        # Keep the sidebar honest when the corrected question is the one that
        # named the chat. Retitle ONLY when the current title provably equals
        # the auto-title derived from the replaced question — a manual rename
        # can never match and is never clobbered.
        current_title = (session.get("title") or "").strip()
        if current_title and current_title == target["content_text"].strip()[:48]:
            new_title = body.question.strip()[:48] or DEFAULT_SESSION_TITLE
            await store.update_chat_session_title(session_id, user_id, new_title)
            # Publish TITLED after the title write completes [R7].
            bus = _event_bus_module.bus
            if bus is not None:
                bus.publish(
                    user_id,
                    SessionEvent(
                        type=SessionEventType.TITLED,
                        session_id=session_id,
                        timestamp=time.time(),
                        payload={"title": new_title},
                    ),
                )

    # Step 2: Persist user message (skipped on retry — the failed turn's
    # question is already in history; re-persisting would duplicate it)
    if not body.retry:
        await store.create_message(
            user_id=user_id,
            chat_session=session_id,
            role="user",
            content_text=body.question,
        )
    # Auto-title: name the session after its first real question so the
    # sidebar is navigable (all sessions used to read the default title).
    current_title = (session.get("title") or "").strip()
    if current_title in UNTITLED_SESSION_TITLES:
        new_title = body.question.strip()[:48] or DEFAULT_SESSION_TITLE
        await store.update_chat_session_title(
            session_id, user_id, new_title
        )
        # Emit TITLED event after title write completes [R7]
        bus = _event_bus_module.bus
        if bus is not None:
            bus.publish(
                user_id,
                SessionEvent(
                    type=SessionEventType.TITLED,
                    session_id=session_id,
                    timestamp=time.time(),
                    payload={"title": new_title},
                ),
            )
    updated_at = await store.update_chat_session_timestamp(session_id, user_id)
    if updated_at is not None:
        # Persist-then-emit: the session just became the most recent one, so
        # every tab must re-sort its sidebar. Payload carries ONLY the new
        # ``updated_at`` — never ``is_streaming`` (the client must not be able
        # to clobber the streaming dot from this event). Fires for normal,
        # retry and edit turns alike, which is correct.
        bus = _event_bus_module.bus
        if bus is not None:
            bus.publish(
                user_id,
                SessionEvent(
                    type=SessionEventType.UPDATED,
                    session_id=session_id,
                    timestamp=time.time(),
                    payload={"updated_at": updated_at},
                ),
            )

    # At-most-once guard for STREAMING_ENDED on this stream. Every exit path
    # — including the six explicit early-return call sites AND the generator's
    # ``finally`` — funnels through ``_publish_streaming_ended``; the guard
    # makes the later calls no-ops so the event is published exactly once.
    _streaming_ended_published = False

    def _publish_streaming_ended() -> None:
        nonlocal _streaming_ended_published
        # [R7] Every stream exit path must publish STREAMING_ENDED so other
        # tabs clear their streaming indicators. This includes the error
        # paths below, whose early `return` would otherwise skip the
        # generator's finally-clause, and generator abandonment via
        # ``aclose()`` (``GeneratorExit``), which no ``except`` clause catches.
        if _streaming_ended_published:
            return
        _streaming_ended_published = True
        bus = _event_bus_module.bus
        if bus is not None:
            bus.publish(
                user_id,
                SessionEvent(
                    type=SessionEventType.STREAMING_ENDED,
                    session_id=session_id,
                    timestamp=time.time(),
                    payload={"is_streaming": False},
                ),
            )

    async def _event_stream():
        # Emit STREAMING_STARTED at stream entry [R7]
        bus = _event_bus_module.bus
        if bus is not None:
            bus.publish(
                user_id,
                SessionEvent(
                    type=SessionEventType.STREAMING_STARTED,
                    session_id=session_id,
                    timestamp=time.time(),
                    payload={"is_streaming": True},
                ),
            )
        try:
            # Step 3: Load context
            context = await build_chat_context(store, user_id=user_id, chat_session=session_id)

            # The user's display preference decides which number convention the
            # prompt asks for AND which one the deterministic backstop below
            # rewrites to ("una regla de formato por llamada": every call
            # carries its own rule).
            number_format = effective_preferences(
                await store.get_user_settings(user_id)
            )["number_format"]

            # Build the system prompt with profiles (single source of truth,
            # shared with the regression bench)
            system_prompt = build_system_prompt(
                context["profiles"],
                number_format=number_format,
                crossing=context.get("crossing"),
            )

            llm_messages = [{"role": "system", "content": system_prompt}]
            llm_messages.extend(context["messages"])
            # On retry the failed turn's question is already in history —
            # drop that trailing copy so the LLM receives it exactly once.
            if body.retry and llm_messages and llm_messages[-1]["role"] == "user":
                llm_messages.pop()
            llm_messages.append({"role": "user", "content": body.question})

            # Step 4: Resolve provider and call LLM
            provider = await _resolve_provider(store, user_id)

            try:
                llm_response = await provider.complete(
                    messages=llm_messages,
                    response_format=_CHAT_JSON_SCHEMA,
                    max_tokens=8192,
                    temperature=0.1,
                )
            except LLMError as e:
                # Typed error emission: `code` carries the taxonomy code
                # (llm/timeout, llm/invalid_json, llm/rate_limit,
                # auth/invalid_key, auth/no_credits, or internal/error for
                # the plain-LLMError empty-choices path — spec Enmienda 1).
                yield _sse_event("error", {
                    "type": "llm",
                    "code": llm_code(e),
                    "message": str(e),
                })
                # Terminal status: stage "done" + state "error". The stage
                # label marks the terminal point, not the outcome; every
                # other terminal path in this router already emits "done"
                # (spec: "...followed by status (stage done, state error)").
                yield _sse_event("status", {"stage": "done", "state": "error"})
                _publish_streaming_ended()
                return

            # Cost/token honesty across the chain (spec automatic-repair
            # REQ-4): on the repair path the rebind below replaces
            # llm_response with the repair response, so the FIRST call's
            # usage travels as an extra term summed at the persist block
            # (first + repair + grounding calls). A model with no price
            # entry propagates NULL through that sum rather than a fake
            # number.
            extra_usage = None

            structured = llm_response.structured_data or {}
            explanation = _format_narrative_numbers(
                structured.get("explanation", llm_response.text) or "",
                number_format=number_format,
            )
            code = structured.get("code", "")

            # Step 5: Emit SSE — status(llm done) → token deltas
            yield _sse_event("status", {"stage": "llm", "state": "done"})
            async for token_event in _emit_token_deltas(explanation):
                yield token_event

            # Stage the session's uploads into the sandbox cwd so generated
            # code can read them by filename (empty when the session has no
            # attached files). The outgoing profiles carry only the neutral
            # staged name; the sandbox needs the real storage path to copy
            # each file into its working directory.
            session_files = context.get("sandbox_files") or {}

            # Deterministic dataset guard: with no usable dataset there is
            # nothing to read, so generated code can only fail or improvise
            # an inline frame. Refuse to run the sandbox at all — no
            # run_code, no repair attempt, nothing persisted. When files ARE
            # attached but none could be profiled, say so honestly instead of
            # claiming the session has no data (the false no_dataset bug).
            if code.strip() and not session_files:
                unprofiled = context.get("unprofiled_files") or []
                if unprofiled:
                    names = ", ".join(f["filename"] for f in unprofiled)
                    yield _sse_event("error", {
                        "type": "session",
                        "code": FILE_NOT_PROFILED_CODE,
                        "message": (
                            f"Hay archivos adjuntos en esta sesión ({names}) que "
                            "no se pudieron procesar. Vuelve a subirlos o bórralos "
                            "y prueba de nuevo."
                        ),
                    })
                else:
                    yield _sse_event("error", {
                        "type": "session",
                        "code": NO_DATASET_CODE,
                        "message": (
                            "Esta sesión no tiene datos adjuntos. Adjunta un "
                            "archivo (CSV, TSV, XLSX o JSON) y vuelve a preguntar."
                        ),
                    })
                yield _sse_event("status", {"stage": "done", "state": "error"})
                _publish_streaming_ended()
                return

            yield _sse_event("status", {"stage": "sandbox", "state": "running"})

            # Step 6: Run sandbox (single-shot).
            # Memory default 2048MB: plotly.express + pandas virtual memory
            # exceeds the original 512MB budget (empirically verified).
            sandbox_limits = {
                "cpu_seconds": 30,
                # 2048MB: RLIMIT_AS counts VIRTUAL memory; plotly.express +
                # pandas + numpy resident footprint pushes past 1024MB on
                # some systems and hard-kills the subprocess (empty stdout,
                # "possible hard OOM"). Empirically reproduced twice.
                "memory_mb": int(os.environ.get("DATARA_SANDBOX_MEMORY_MB", "2048")),
                "timeout_seconds": int(os.environ.get("DATARA_SANDBOX_TIMEOUT", "30")),
            }
            sandbox_result: dict[str, Any] = {}
            if code.strip():
                try:
                    sandbox_result = await run_code(code, limits=sandbox_limits, files=session_files or None)
                except Exception as e:
                    sandbox_result = {
                        "status": "error",
                        "error": {"type": "runtime_error", "message": str(e)},
                        "figures": [], "tables": [], "text": "",
                    }

            # Handle sandbox errors: a runtime_error payload with generated
            # code enters the bounded repair pass (exactly one attempt);
            # every other failure terminates immediately with its typed
            # taxonomy code (spec automatic-repair REQ-2). The bound is
            # enforced BY CONSTRUCTION: this branch is reachable only from
            # the FIRST failure and every failure exit below returns
            # unconditionally — no loop, no re-entry (a repair can never
            # repair a repair).
            sandbox_error: dict | None = sandbox_result.get("error")
            if sandbox_result.get("status") == "error" and sandbox_error:
                sandbox_type = sandbox_error.get("type", "runtime_error")
                repairable = (
                    sandbox_type == "runtime_error" and bool(code.strip())
                )
                if not repairable:
                    error_payload = {
                        "type": "sandbox",
                        "code": sandbox_code(sandbox_type),
                        "message": sandbox_error.get(
                            "message", "Sandbox execution failed"
                        ),
                    }
                    if sandbox_error.get("traceback"):
                        error_payload["traceback"] = sandbox_error["traceback"]
                    yield _sse_event("error", error_payload)
                    yield _sse_event("status", {"stage": "done", "state": "error"})
                    # Failed turns persist NOTHING: persisting here would render
                    # the model's unverified explanation as if it were an answer
                    # (the sandbox never computed it). History keeps the question;
                    # the client offers Retry to re-run the turn.
                    _publish_streaming_ended()
                    return

                # Exactly ONE non-terminal status between the first failure
                # and the repair outcome: ChatView only clears streaming on
                # state done/error, so the client stays in streaming state.
                yield _sse_event("status", {"stage": "repair", "state": "running"})

                # Fresh repair context by reuse: llm_messages already holds
                # [system prompt, original history, original question] and is
                # never mutated after construction — the failed attempt's
                # explanation/code were streamed to SSE but never appended.
                repair_messages = [
                    *llm_messages,
                    {"role": "user", "content": _build_repair_feedback(sandbox_error)},
                ]
                try:
                    repair_response = await provider.complete(
                        messages=repair_messages,
                        response_format=_CHAT_JSON_SCHEMA,
                        max_tokens=8192,
                        temperature=0.1,
                    )
                except LLMError as e:
                    yield _sse_event("error", {
                        "type": "llm",
                        "code": llm_code(e),
                        "message": str(e),
                    })
                    yield _sse_event("status", {"stage": "done", "state": "error"})
                    _publish_streaming_ended()
                    return

                repair_structured = repair_response.structured_data or {}
                repair_code = repair_structured.get("code", "")
                repair_explanation = _format_narrative_numbers(
                    repair_structured.get("explanation", repair_response.text) or "",
                    number_format=number_format,
                )
                if not repair_code.strip():
                    # No code produced: terminate with the FIRST failure's
                    # context — the chain's terminal cause (there was no
                    # second sandbox run to reflect).
                    error_payload = {
                        "type": "sandbox",
                        "code": sandbox_code(sandbox_type),
                        "message": sandbox_error.get(
                            "message", "Sandbox execution failed"
                        ),
                    }
                    if sandbox_error.get("traceback"):
                        error_payload["traceback"] = sandbox_error["traceback"]
                    yield _sse_event("error", error_payload)
                    yield _sse_event("status", {"stage": "done", "state": "error"})
                    _publish_streaming_ended()
                    return

                # Second sandbox run (same limits/files as the first).
                try:
                    sandbox_result = await run_code(
                        repair_code,
                        limits=sandbox_limits,
                        files=session_files or None,
                    )
                except Exception as e:
                    sandbox_result = {
                        "status": "error",
                        "error": {"type": "runtime_error", "message": str(e)},
                        "figures": [], "tables": [], "text": "",
                    }

                second_error = sandbox_result.get("error")
                if sandbox_result.get("status") == "error" and second_error:
                    # Surface the SECOND failure (it reflects the attempted
                    # fix); per spec Enmienda 1 the code maps the second
                    # run's ACTUAL payload type — reporting runtime_error
                    # for a second-run timeout would misinform the user.
                    second_type = second_error.get("type", "runtime_error")
                    error_payload = {
                        "type": "sandbox",
                        "code": sandbox_code(second_type),
                        "message": second_error.get(
                            "message", "Sandbox execution failed"
                        ),
                    }
                    if second_error.get("traceback"):
                        error_payload["traceback"] = second_error["traceback"]
                    yield _sse_event("error", error_payload)
                    yield _sse_event("status", {"stage": "done", "state": "error"})
                    _publish_streaming_ended()
                    return

                # Repair succeeded: rebind and fall through to the shared
                # post-sandbox block (artifacts → grounding → persist →
                # done), so a successful repair is indistinguishable from a
                # normal turn by construction — same code path. The repair
                # explanation is NOT streamed as token deltas (deliberate
                # spec decision, no retraction needed); the client keeps
                # the stale first-pass text until the done-refetch clears
                # it and the persisted message carries the grounded
                # narrative (rewrite semantics).
                extra_usage = llm_response.usage  # first call's usage
                llm_response = repair_response
                code = repair_code
                explanation = repair_explanation

            # Build artifacts JSON
            artifacts: list[dict] = []
            for fig in sandbox_result.get("figures", []):
                plotly_payload = fig.get("plotly", {})
                if isinstance(plotly_payload, str):
                    # plotly's figure.to_json() returns a JSON string; the
                    # browser's PlotlyChart expects the parsed object.
                    try:
                        plotly_payload = json.loads(plotly_payload)
                    except ValueError:
                        plotly_payload = {}
                artifacts.append({"kind": "figure", "name": fig.get("name", ""), "payload": plotly_payload})
            for tbl in sandbox_result.get("tables", []):
                artifacts.append({"kind": "table", "name": tbl.get("name", ""), "payload": {"columns": tbl.get("columns", []), "rows": tbl.get("rows", []), "total_rows": tbl.get("total_rows")}})
            # Printed results reach the chat: the sandbox captures print()
            # stdout, but figures/tables alone left numeric answers invisible
            # ("los resultados se imprimen en consola"). Cap to keep the SSE
            # and persisted payloads bounded.
            # When a result table already renders the same data, the raw
            # stdout box is redundant noise for the user (scientific
            # notation, index numbers) — suppress it and keep the stdout
            # box only for stdout-only answers.
            stdout_text = ""
            if sandbox_result.get("status") == "ok":
                stdout_text = str(sandbox_result.get("text") or "").strip()
            has_table = any(a["kind"] == "table" for a in artifacts)
            if stdout_text and not has_table:
                artifacts.append({
                    "kind": "text",
                    "name": "stdout",
                    "payload": {"text": stdout_text[:4000]},
                })

            # Step 7: Second-pass grounded narrative for analytical turns.
            # Runs BEFORE persisting so the persisted message row is the
            # single source of truth: ChatView clears streaming text and
            # refetches messages on done, so a narrative emitted after
            # persist-but-not-persisted is discarded by the refetch.
            # The grounding call receives the EXACT table values: stdout
            # prints large floats in scientific notation (9.407413e+08),
            # which silently loses precision — narratives built from it
            # rounded (940,741,300 vs the table's 940,741,259.01).
            table_context = ""
            for tbl in artifacts:
                if tbl["kind"] != "table":
                    continue
                lines = [
                    f"{tbl['name']}: columns={tbl['payload']['columns']}",
                    *(
                        "  " + " | ".join(str(cell) for cell in row)
                        for row in tbl["payload"]["rows"]
                    ),
                ]
                table_context += "\nResult table (exact values):\n" + "\n".join(lines)
            # F5 / T3: with a crossing active, the table the narrator is
            # describing IS the crossing's result. Without one this stays
            # empty, so the grounding message is byte-identical to before.
            crossing = context.get("crossing")
            table_identity = ""
            crossing_profiles = context.get("profiles")
            if _crossing_datasets_are_profiled(crossing_profiles, crossing):
                # S7: the narrator names each side by its staged label too.
                left_label = _staged_label_for_file(
                    crossing_profiles, crossing.get("left_file_id")
                )
                right_label = _staged_label_for_file(
                    crossing_profiles, crossing.get("right_file_id")
                )
                table_identity = (
                    "\n\nThe table shown is the result of crossing "
                    f"'{left_label}' with "
                    f"'{right_label}' on "
                    f"'{crossing.get('left_key', '')}' = "
                    f"'{crossing.get('right_key', '')}' "
                    f"('{crossing.get('how', '')}' join)."
                )
            grounded_narrative = ""
            grounding_usage = None
            if code.strip() and sandbox_result.get("status") == "ok":
                sandbox_output = str(sandbox_result.get("text") or "").strip()
                if sandbox_output:
                    try:
                        grounding_messages = [
                            {"role": "system", "content": (
                                "You are a data analysis assistant. The user asked a question and received an initial answer. "
                                "The code has now executed and produced results below. "
                                "Rewrite the explanation to be grounded in the ACTUAL computed numbers. "
                                "Copy numeric values EXACTLY as they appear in the provided results — never round them. "
                                + grounding_number_instruction(number_format)
                                + "Keep every key computed value, do not drop any. For long results never enumerate every row: "
                                "highlight only the top 2-3 inline and refer to the table for the rest. "
                                "Do not keep the original estimates: the rewritten narrative must contain ONLY the real computed values. "
                                "Refer to results naturally (e.g. 'la tabla', 'el gráfico'), never by variable names like df_result. "
                                "Plain text only: no Markdown, no **bold**, no bullet lists. "
                                "Keep the response concise (under 80 words). Write in natural professional Spanish."
                            )},
                            {"role": "user", "content": f"Original question: {body.question}\n\nOriginal explanation: {explanation}\n\nExecution output:\n{sandbox_output}{table_identity}{table_context}"}
                        ]
                        grounding_response = await provider.complete(
                            messages=grounding_messages,
                            max_tokens=500,
                            temperature=0.1,
                        )
                        grounded_narrative = _format_narrative_numbers(
                            grounding_response.text.strip(),
                            number_format=number_format,
                        )
                        grounding_usage = grounding_response.usage
                        if grounded_narrative:
                            # Rewrite semantics (spec R2): the grounded
                            # narrative REPLACES the streamed approach in the
                            # persisted message. Appending both left the
                            # approach's invented estimates contradicting the
                            # computed numbers in the final message.
                            explanation = grounded_narrative
                    except Exception as e:
                        logger.warning("Second-pass LLM failed, continuing with original explanation: %s", e)
                        # Continue with original explanation if second-pass fails

            # Step 8: Persist assistant message BEFORE emitting artifacts (persist-then-emit)
            # Cost across the chain is None-propagating: a model with no
            # price entry yields cost_usd=None, so the total stays NULL
            # (rendered as "costo no disponible") instead of a fake number.
            _cost_terms: list[float | None] = [llm_response.usage.cost_usd]
            if extra_usage is not None:
                _cost_terms.append(extra_usage.cost_usd)
            if grounding_usage is not None:
                _cost_terms.append(grounding_usage.cost_usd)
            if any(term is None for term in _cost_terms):
                _total_cost: float | None = None
            else:
                _total_cost = sum(term for term in _cost_terms if term is not None)
            message = await store.create_message(
                user_id=user_id,
                chat_session=session_id,
                role="assistant",
                content_text=explanation,
                code=code,
                artifacts_json=json.dumps(artifacts, allow_nan=False) if artifacts else None,
                model=llm_response.model,
                provider=llm_response.provider,
                tokens_in=llm_response.usage.tokens_in
                + (extra_usage.tokens_in if extra_usage else 0)
                + (grounding_usage.tokens_in if grounding_usage else 0),
                tokens_out=llm_response.usage.tokens_out
                + (extra_usage.tokens_out if extra_usage else 0)
                + (grounding_usage.tokens_out if grounding_usage else 0),
                cost_usd=_total_cost,
            )

            # Step 9: Emit — artifact → grounded narrative deltas → status(done) → done
            if artifacts:
                yield _sse_event("artifact", {
                    "figures": sandbox_result.get("figures", []),
                    "tables": sandbox_result.get("tables", []),
                    "texts": [
                        a["payload"]["text"]
                        for a in artifacts
                        if a["kind"] == "text"
                    ],
                })

            if grounded_narrative:
                async for token_event in _emit_token_deltas("\n\n" + grounded_narrative):
                    yield token_event

            yield _sse_event("status", {"stage": "done", "state": "done"})
            yield _sse_event("done", {"message_id": message["id"]})

        except asyncio.CancelledError:
            # Publish before re-raise on client abort [R7]; the finally below
            # is the guarantee, this call just keeps the ordering explicit.
            _publish_streaming_ended()
            raise
        except Exception as e:
            logger.exception("Unhandled error in chat stream")
            # Emit STREAMING_ENDED on the error path too: other tabs rely on
            # the events stream to clear their streaming indicators [R7].
            _publish_streaming_ended()
            # Defensive catch-all: no terminal error without a taxonomy
            # code (spec Enmienda 1) — internal/error is the catch-all
            # code; the frontend degrades safely via the unknown-code
            # fallback.
            yield _sse_event("error", {
                "type": "runtime_error",
                "code": INTERNAL_ERROR_CODE,
                "message": f"Internal server error: {e}",
            })
        finally:
            # Guaranteed STREAMING_ENDED on EVERY exit: normal completion,
            # error, cancellation, and — critically — generator abandonment
            # (``GeneratorExit`` raised by ``aclose()`` when the client is
            # gone), which neither ``except`` clause catches. Publishing is
            # synchronous, so this finally introduces no await. The
            # at-most-once guard keeps it a no-op when an earlier path ran.
            _publish_streaming_ended()

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/{session_id}/messages", response_model=list[MessageResponse])
async def list_messages(
    session_id: str,
    limit: int = Query(50, ge=1, le=200),
    before: int | None = Query(None, alias="before"),
    store: SqliteStore = Depends(get_store),
    user: dict = Depends(current_user),
):
    """List messages for a chat session (ownership enforced).

    Supports cursor-based pagination: pass ``before=<message_id>`` to get
    older messages. Results are newest-first in the raw response; the
    client reverses them for display.
    """
    user_id = user["id"]

    # Verify ownership
    session = await store.get_chat_session(session_id, user_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Chat session not found")

    messages = await store.list_messages(
        user_id,
        session_id,
        limit=limit,
        before_id=before,
    )

    return [
        MessageResponse(
            id=m["id"],
            role=m["role"],
            content_text=m["content_text"],
            code=m.get("code"),
            artifacts=json.loads(m["artifacts_json"]) if m.get("artifacts_json") else None,
            model=m.get("model"),
            tokens_in=m.get("tokens_in"),
            tokens_out=m.get("tokens_out"),
            cost_usd=m.get("cost_usd"),
            created_at=m.get("created_at"),
        )
        for m in messages
    ]


