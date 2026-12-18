import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate, Link, useLocation } from "react-router-dom";
import { useSessions, useCreateSession, useDeleteSession, useRenameSession } from "../queries/useSessions";
import { useMessages } from "../queries/useMessages";
import { useUploadFile, UploadError } from "../queries/useFiles";
import { useCreateArchive } from "../queries/useArchives";
import { ApiError } from "../lib/api";
import { useChatStore } from "../stores/useChatStore";
// The analysis onboarding (wizard 3) has no entry point of its own; the empty
// chat state opens it by hand (D33).
import { useWizardStore } from "../stores/useWizardStore";
import { streamChat } from "../lib/sse";
import { isKnownErrorCode, resolveErrorPresentation } from "../lib/errorCodes";
// Composer attach control: accepted formats come from the shared client source
// of truth, which mirrors the server allow-list (`.tab` is deliberately out).
import { SUPPORTED_UPLOAD_EXTENSIONS, UPLOAD_ACCEPT_ATTR } from "../lib/uploadFormats";
import ChatMessage, { StreamingStatus } from "../components/ChatMessage";
import { ActionMenu } from "../components/ActionMenu";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorCard, QueryError } from "../components/ErrorCard";
// F7 (S3/T10): the shared state pieces for this screen.
import { queryUiState } from "../lib/queryState";
import { Loading } from "../components/Loading";
import { EmptyState } from "../components/EmptyState";
import { SheetPicker } from "../components/SheetPicker";
import { SaveAnalysisDialog } from "../components/SaveAnalysisDialog";
// F6 (T6): session/file privacy controls and the outgoing-payload viewer.
import { PrivacyPanel } from "../components/PrivacyPanel";
import { palette } from "../design/tokens";
// The shell's shared drawer value: the chat drawer and the nav drawer read and
// write the same state, so the two can never be open together (S7).
import { useShellDrawer } from "./AppShell";
// F5 (S5): the crossing panel of the open session. It renders nothing until
// the session holds at least two files, and owns its own reads.
import CrossingPanel from "../components/CrossingPanel";
// Direction A (S14): the analysis onboarding is an inline sheet inside the Chat
// route, not a modal. The shell still decides *when* it opens; the sheet renders
// here, in the chat route's main area.
import { WizardOverlay } from "../components/WizardOverlay";

/**
 * Maps a failed create-archive request to user-facing neutral Spanish copy.
 * 413 and 422 carry a server message worth surfacing; anything else degrades
 * to a generic retry hint.
 */
function resolveSaveAnalysisError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 413) {
      return "El análisis supera el tamaño máximo permitido (32 MB).";
    }
    if (e.status === 422) {
      const detail = (e.body as { detail?: { message?: string } } | null)?.detail;
      if (detail && typeof detail.message === "string") return detail.message;
      return "El nombre no es válido.";
    }
    if (e.status === 404) return "No se encontró la sesión.";
  }
  return "No se pudo guardar el análisis. Inténtalo de nuevo.";
}

export default function ChatView() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    data: sessions,
    error: sessionsError,
    isError: sessionsIsError,
    isPending: sessionsPending,
    isFetching: sessionsFetching,
    fetchStatus: sessionsFetchStatus,
    refetch: refetchSessions,
  } = useSessions();
  const {
    messages,
    refetch: refetchMessages,
    error: messagesError,
    hasMore,
    loadOlder,
    isLoadingOlder,
    loadOlderError,
    isPending: messagesPending,
    isFetching: messagesFetching,
    fetchStatus: messagesFetchStatus,
  } = useMessages(sessionId ?? null);
  // F7 (T10): resolve the real observer state, so a paused (offline) query is
  // never mistaken for an empty list.
  const sessionsState = queryUiState({
    isPending: sessionsPending,
    isError: sessionsIsError,
    isFetching: sessionsFetching,
    fetchStatus: sessionsFetchStatus,
  });
  const messagesState = queryUiState({
    isPending: messagesPending,
    isError: !!messagesError,
    isFetching: messagesFetching,
    fetchStatus: messagesFetchStatus,
  });
  const createSession = useCreateSession();
  const deleteSession = useDeleteSession();
  const renameSession = useRenameSession();
  const createArchive = useCreateArchive();

  // Inline rename editor state: which sidebar row is being renamed and the
  // value currently in its input. Null renamingId = no row in edit mode.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  // Session awaiting confirmation before the irreversible delete.
  const [sessionToDelete, setSessionToDelete] = useState<{ id: string; title: string } | null>(null);
  // Failure copy shown inside the confirmation dialog: the dialog stays open
  // so the user can retry or cancel instead of losing the feedback.
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const store = useChatStore();
  // The sheet takes over this route's main area while the onboarding is open
  // (S14). Closing it (or finishing) restores the chat below. Read the whole
  // state (no selector): the store is a singleton this screen only observes,
  // and the selector-free read keeps the naive test doubles (which return the
  // state object regardless of a selector) honest.
  const wizardOpen = useWizardStore().open;
  const [question, setQuestion] = useState("");
  const [chatError, setChatError] = useState<{
    type: string;
    code: string | null;
    message: string;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Last question sent in this session — the Retry button re-runs it.
  const lastQuestionRef = useRef("");
  // Set when THIS tab's own turn settles (terminal event or abort). The
  // cross-tab stream-end effect consumes it so this tab never refetches twice
  // for a turn it already resynced in onDone/onError/finally.
  const ownTurnSettledRef = useRef(false);
  // Composer attach control: in-flight upload + its abort handle + its copy.
  const uploadFileMut = useUploadFile();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  // Distinguishes the user pressing "Cancelar" from the abort fired on
  // session change/unmount: only the former may report "Carga cancelada.",
  // otherwise that copy would leak into the session the user just opened.
  const uploadCanceledByUserRef = useRef(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  // Set after attaching a multi-sheet workbook so the picker can be shown
  // inline before the first sheet silently becomes the analyzed one.
  const [attachSheets, setAttachSheets] = useState<{
    fileId: number;
    sheets: string[];
    sheetName: string | null;
  } | null>(null);
  // Save-analysis dialog: open flag, in-dialog error copy and the composer
  // success notice. All three belong to the session they happened in.
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState(false);
  // F6 privacy dialog. Owns its own reads; closed by default.
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isPinnedRef = useRef(true);
  // Viewport restore after "load older": captured before the fetch, applied
  // once the prepended messages commit (see the effect below).
  const pendingScrollRestoreRef = useRef<{
    sessionId: string | undefined;
    prevHeight: number;
    prevTop: number;
  } | null>(null);

  // Chat drawer (S6): below 1024px the 260px panel is an overlay drawer. It
  // shares one open value with the shell's nav drawer (S7); when mounted
  // without the shell (unit tests) `useShellDrawer` falls back to local state.
  const { openDrawer, setOpenDrawer } = useShellDrawer();
  const chatsOpen = openDrawer === "chats";
  const chatsToggleRef = useRef<HTMLButtonElement>(null);
  const chatsDrawerRef = useRef<HTMLElement>(null);

  const closeChats = useCallback(
    (returnFocus: boolean) => {
      setOpenDrawer(null);
      if (returnFocus) chatsToggleRef.current?.focus();
    },
    [setOpenDrawer],
  );

  // Move focus to the first control when the drawer opens; it is its × button.
  useEffect(() => {
    if (!chatsOpen) return;
    chatsDrawerRef.current?.querySelector<HTMLElement>("button, a, input")?.focus();
  }, [chatsOpen]);

  // Escape closes the drawer and hands focus back to its `Chats` trigger.
  // Scoped to the drawer element so an Escape meant for a control elsewhere on
  // the page (a rename field, the header menu) does not also close it; focus
  // already lands inside the drawer on open, so the drawer's own Escape works.
  useEffect(() => {
    if (!chatsOpen) return;
    const drawer = chatsDrawerRef.current;
    if (!drawer) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeChats(true);
    };
    drawer.addEventListener("keydown", onKeyDown);
    return () => drawer.removeEventListener("keydown", onKeyDown);
  }, [chatsOpen, closeChats]);

  // Set active session and drop any banner from the previous session: a
  // failure that happened in one chat must never leak into another.
  useEffect(() => {
    store.setActiveSessionId(sessionId ?? null);
    setChatError(null);
    // An attach failure/notice belongs to the session it happened in — never
    // leak it into the next chat.
    setAttachError(null);
    setAttachNotice(null);
    setAttachSheets(null);
    // A save dialog/notice belongs to the session it happened in too.
    setSaveDialogOpen(false);
    setSaveError(null);
    setSaveNotice(false);
    setPrivacyOpen(false);
    // A pending delete confirmation belongs to the session it opened in.
    setSessionToDelete(null);
    setDeleteError(null);
  }, [sessionId]);

  // Populate the composer from a wizard handoff. Keyed on `location.state`:
  // each wizard finish performs a fresh navigation carrying a new state object,
  // so a second (or third) wizard run re-populates the field. Plain re-renders
  // keep the same state identity, so they never clobber what the user is typing.
  useEffect(() => {
    const suggestedQuestion = (location.state as { suggestedQuestion?: string } | null)?.suggestedQuestion;
    if (suggestedQuestion) {
      setQuestion(suggestedQuestion);
    }
  }, [location.state]);

  // Bottom-pinned scrolling: charts and tables finish rendering AFTER the
  // message list updates (plotly mutates the DOM from its own effect), so a
  // one-shot scrollIntoView on message change lands mid-content. A
  // ResizeObserver re-pins on every content height change; when the user
  // scrolls up to read, the pin releases and we stop yanking the viewport.
  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content || typeof ResizeObserver === "undefined") return;
    const repin = () => {
      if (isPinnedRef.current) scroller.scrollTop = scroller.scrollHeight;
    };
    repin();
    const observer = new ResizeObserver(repin);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // "Load older" grows the content ABOVE the viewport. After the prepended
  // messages commit, compensate the scroll position by the height delta so
  // the user keeps reading exactly where they were; the bottom pin was
  // released when the button was clicked, so the ResizeObserver cannot yank
  // the viewport to the bottom during this window.
  useEffect(() => {
    const pending = pendingScrollRestoreRef.current;
    if (!pending || pending.sessionId !== sessionId) return;
    pendingScrollRestoreRef.current = null;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight - pending.prevHeight + pending.prevTop;
  }, [messages, sessionId]);

  const handleNewSession = async () => {
    const session = await createSession.mutateAsync();
    navigate(`/app/chat/${session.id}`);
  };

  const startRename = (id: string, title: string) => {
    setRenamingId(id);
    setRenameTitle(title);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameTitle("");
  };

  const submitRename = () => {
    if (!renamingId) return;
    // The server trims and rejects empty titles (422); guard here so the
    // button never fires a doomed request.
    const title = renameTitle.trim();
    if (!title) return;
    renameSession.mutate(
      { id: renamingId, title },
      { onSuccess: () => cancelRename() },
    );
  };

  // The DELETE request only fires after the user confirms in the dialog. The
  // dialog stays open while the request is pending and after a failure: it only
  // closes on success, so a failed delete is always visible.
  const handleConfirmDeleteSession = useCallback(() => {
    if (!sessionToDelete) return;
    const { id } = sessionToDelete;
    setDeleteError(null);
    deleteSession.mutate(id, {
      onSuccess: () => {
        setSessionToDelete(null);
        setDeleteError(null);
        // If we just deleted the open session, leave cleanly instead of
        // staying on a ghost chat.
        if (id === sessionId) navigate("/app/chat");
      },
      onError: () => {
        setDeleteError("No se pudo eliminar el chat. Inténtalo de nuevo.");
      },
    });
  }, [sessionToDelete, deleteSession, sessionId, navigate]);

  const handleCancelDeleteSession = useCallback(() => {
    setSessionToDelete(null);
    setDeleteError(null);
  }, []);

  const runTurn = useCallback(
    async (q: string, retry: boolean, editMessageId?: number) => {
      if (!sessionId || !q.trim() || store.isStreaming) return;

      if (!retry) setQuestion("");
      store.clearStreamingText();
      store.setPendingArtifacts(null);
      store.setStreaming(true);
      setChatError(null);
      lastQuestionRef.current = q;

      abortRef.current = new AbortController();

      // Set true only by terminal SSE events (done/error). Any other way
      // the stream ends — user abort via Detener, dropped connection,
      // thrown fetch — leaves it false, so the finally block resyncs the
      // history from the DB (persist-then-emit) and drops streaming
      // residue from the global store.
      let turnSettled = false;

      try {
        await streamChat(
          sessionId,
          q,
          {
            onStatus: (_stage, state) => {
              if (state === "done" || state === "error") {
                store.setStreaming(false);
              }
            },
            onToken: (delta) => store.appendStreamingText(delta),
            onArtifact: (figures, tables, texts) =>
              store.setPendingArtifacts({ figures, tables, texts }),
            onDone: () => {
              turnSettled = true;
              ownTurnSettledRef.current = true;
              store.setStreaming(false);
              // The turn's message is persisted server-side; drop the live
              // streaming state so the refetched list is the single source of
              // truth (otherwise the same answer renders twice: once from the
              // list and once from this block).
              store.clearStreamingText();
              store.setPendingArtifacts(null);
              refetchMessages();
            },
            onError: (type, code, message) => {
              // Surface WHY the turn failed (bad API key, unknown model,
              // sandbox error...) instead of silently stopping. Failed turns
              // persist nothing server-side, so the history keeps just the
              // question and the Retry button re-runs it.
              turnSettled = true;
              ownTurnSettledRef.current = true;
              store.setStreaming(false);
              store.clearStreamingText();
              store.setPendingArtifacts(null);
              refetchMessages();
              setChatError({ type, code, message });
            },
          },
          abortRef.current.signal,
          { retry, editMessageId }
        );
      } catch (e) {
        // streamChat throws on network failures / non-SSE responses. Without
        // this catch, isStreaming stays true forever and the composer bricks.
        setChatError({
          type: "connection_error",
          code: null,
          message:
            e instanceof Error ? e.message : "No se pudo enviar el mensaje",

        });
      } finally {
        store.setStreaming(false);
        abortRef.current = null;
        // Any way this tab's own turn ends marks the settle so the cross-tab
        // effect does not double-fetch when the sessions cache flips to false.
        ownTurnSettledRef.current = true;
        if (!turnSettled) {
          // Aborted or silently-ended stream: the server only persisted the
          // question (before the stream started), so resync the history and
          // clear the live streaming residue. The Retry affordance lights up
          // from the trailing user message in the refetched list.
          store.clearStreamingText();
          store.setPendingArtifacts(null);
          void refetchMessages();
        }
      }
    },
    [sessionId, store.isStreaming, refetchMessages]
  );

  const handleSend = useCallback(() => {
    const q = question.trim();
    if (!q) return;
    void runTurn(q, false);
  }, [question, runTurn]);

  const handleStop = useCallback(() => {
    // Aborting makes streamChat return without surfacing an error
    // (AbortError is swallowed there); runTurn's finally then drops the
    // streaming residue and resyncs the persisted history.
    abortRef.current?.abort();
  }, []);

  const handleAttachFile = useCallback(
    async (file: File) => {
      if (!sessionId || store.isStreaming || uploadFileMut.isPending) return;

      const trimmedName = file.name.trim();
      const dot = trimmedName.lastIndexOf(".");
      const ext = dot >= 0 ? trimmedName.slice(dot).toLowerCase() : "";
      if (!SUPPORTED_UPLOAD_EXTENSIONS.includes(ext)) {
        // No extension must not print an empty parenthesis.
        const shownExt = ext || "sin extensión";
        setAttachError(
          `Formato no soportado (${shownExt}). Usa CSV, TSV, XLSX o JSON.`,
        );
        return;
      }

      setAttachError(null);
      setAttachNotice(null);
      setAttachSheets(null);
      uploadCanceledByUserRef.current = false;
      const controller = new AbortController();
      uploadAbortRef.current = controller;
      try {
        const result = await uploadFileMut.mutateAsync({
          sessionId,
          file,
          signal: controller.signal,
        });
        setAttachNotice(`${file.name} adjuntado a esta sesión.`);
        if (result?.sheets && result.sheets.length > 1) {
          setAttachSheets({
            fileId: result.id,
            sheets: result.sheets,
            sheetName: result.sheet_name ?? null,
          });
        }
      } catch (e) {
        if ((e as Error)?.name === "AbortError") {
          // Silent when the abort came from leaving the session: the new
          // session must not inherit a message about the previous upload.
          if (uploadCanceledByUserRef.current) setAttachError("Carga cancelada.");
        } else if (e instanceof UploadError && e.status === 409) {
          setAttachError(
            "Ya hay un archivo con ese nombre en esta sesión. Bórralo antes de volver a subirlo.",
          );
        } else if (e instanceof UploadError && e.status === 400) {
          setAttachError(
            "No se pudo leer el archivo. Verifica el formato y el contenido.",
          );
        } else {
          setAttachError("No se pudo adjuntar el archivo. Reintenta.");
        }
      } finally {
        uploadAbortRef.current = null;
      }
    },
    [sessionId, store.isStreaming, uploadFileMut],
  );

  const handleSaveAnalysis = useCallback(
    async (name: string) => {
      if (!sessionId || createArchive.isPending) return;
      setSaveError(null);
      try {
        await createArchive.mutateAsync({ chat_session: sessionId, name });
        setSaveDialogOpen(false);
        setSaveNotice(true);
      } catch (e) {
        // Keep the dialog open so the user can retry or adjust the name.
        setSaveError(resolveSaveAnalysisError(e));
      }
    },
    [sessionId, createArchive],
  );

  const handleCancelSave = useCallback(() => {
    setSaveDialogOpen(false);
    setSaveError(null);
  }, []);

  const handleLoadOlder = useCallback(() => {
    const el = scrollRef.current;
    if (el) {
      pendingScrollRestoreRef.current = {
        sessionId,
        prevHeight: el.scrollHeight,
        prevTop: el.scrollTop,
      };
      // Loading prepends content above the viewport: release the bottom pin
      // so it cannot fight the position restore while the DOM grows.
      isPinnedRef.current = false;
    }
    void loadOlder();
  }, [sessionId, loadOlder]);

  // Abort any in-flight turn when leaving the session — on unmount or when
  // navigating to another chat — so the stream never keeps running in the
  // background and the global streaming state cannot bleed into the next
  // session's view. runTurn's finally clears the store state afterwards.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      // An upload must not outlive the session view either.
      uploadAbortRef.current?.abort();
    };
  }, [sessionId]);

  // Cross-tab streaming state for the OPEN session, derived from the sessions
  // cache that also drives the sidebar dot. Unknown/not-found degrades to
  // false so the Retry formula below keeps today's behavior exactly.
  const openSession = sessions?.find((s) => s.id === sessionId);
  const openSessionIsStreaming = openSession?.is_streaming === true;

  // Save-analysis gate: nothing to archive without an open, idle, non-empty
  // session, and no double-submit while a create request is in flight.
  const canSaveAnalysis =
    !!sessionId &&
    !store.isStreaming &&
    !openSessionIsStreaming &&
    !createArchive.isPending &&
    messages.length > 0;
  const saveGateTitle = !sessionId
    ? "Crea o selecciona una sesión para guardar el análisis"
    : store.isStreaming || openSessionIsStreaming
      ? "Espera a que termine la respuesta en curso"
      : createArchive.isPending
        ? "Guardando el análisis…"
        : messages.length === 0
          ? "Envía al menos un mensaje para guardar el análisis"
          : "Guardar este análisis";

  // When the open session's cross-tab stream ends, pull the assistant answer
  // into this observing tab. The previous-value ref is seeded with the CURRENT
  // value so mounting while is_streaming is already true never fires a fetch.
  const prevOpenStreamingRef = useRef(openSessionIsStreaming);
  useEffect(() => {
    const wasStreaming = prevOpenStreamingRef.current;
    prevOpenStreamingRef.current = openSessionIsStreaming;
    if (!wasStreaming && openSessionIsStreaming) {
      // A new stream began; a previous own-turn settle no longer applies.
      ownTurnSettledRef.current = false;
      return;
    }
    if (wasStreaming && !openSessionIsStreaming) {
      // The tab that ran the turn already resynced in onDone/onError/finally.
      if (ownTurnSettledRef.current) {
        ownTurnSettledRef.current = false;
        return;
      }
      // useMessages.refetch() demotes the previous newest window before
      // refetching, so the sliding window cannot drop history (a bare
      // invalidate would bypass that and leave a gap in long sessions).
      void refetchMessages();
    }
  }, [openSessionIsStreaming, refetchMessages]);

  // A trailing user message (no assistant reply after it) is a persisted
  // failed/aborted turn — keep the Retry affordance available across
  // navigation and reloads instead of tying it to ephemeral error state. A
  // cross-tab stream in flight suppresses it: the turn is alive elsewhere, so
  // offering Retry would contradict the sidebar dot for the same session.
  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : undefined;
  const retryAvailable =
    !!sessionId &&
    !store.isStreaming &&
    !openSessionIsStreaming &&
    lastMessage?.role === "user";

  const handleRetryTurn = useCallback(() => {
    // Prefer the persisted history: the failed turn's question survives
    // navigation and reloads, unlike component state (chatError /
    // lastQuestionRef die on remount — that's how B4 red happened).
    const q =
      lastQuestionRef.current ||
      (lastMessage?.role === "user" ? lastMessage.content_text : "");
    if (q) void runTurn(q, true);
  }, [runTurn, lastMessage]);

  // Edit question (truncate): the server deletes this message and every later
  // turn, then re-asks the edited text as a normal turn.
  const handleEditMessage = useCallback(
    (messageId: number, text: string) => {
      if (!sessionId || store.isStreaming) return;
      void runTurn(text, false, messageId);
    },
    [sessionId, store.isStreaming, runTurn],
  );

  // Regenerate: re-run the LAST user question through the edit path with the
  // SAME text. The server truncates that turn (including the previous answer)
  // before re-asking, so the model starts clean. Deliberately NOT retry, which
  // keeps the old answer in context and tends to repeat it.
  const handleRegenerate = useCallback(() => {
    if (!sessionId || store.isStreaming) return;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        void runTurn(messages[i].content_text, false, messages[i].id);
        return;
      }
    }
  }, [sessionId, store.isStreaming, messages, runTurn]);

  // Last user question in the loaded history. An edit can only start a turn
  // when the session is present and neither this tab nor another tab is
  // streaming it — the same states that disable the composer.
  const lastUserId = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") return messages[i].id;
    }
    return undefined;
  })();
  const canEditMessage =
    !!sessionId && !store.isStreaming && !openSessionIsStreaming;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Typed error presentation: the taxonomy code selects the ErrorCard
  // variant and action. Missing/unknown codes degrade to today's verbatim
  // `${type}: ${message}` banner format (safe fallback, never crashes).
  const errorPresentation = chatError
    ? resolveErrorPresentation(chatError.code)
    : null;
  const errorMessage = chatError
    ? isKnownErrorCode(chatError.code)
      ? errorPresentation?.action === "go-settings"
        ? // Auth failures: point the user at the API-key configuration.
          `${chatError.message} Configura tu API key en Ajustes y vuelve a intentarlo.`
        : chatError.message
      : `${chatError.type}: ${chatError.message}`
    : undefined;

  // The analysis onboarding sheet (direction A) replaces the chat layout while
  // it is open: same main area, no overlay and no scrim (S14).
  if (wizardOpen) return <WizardOverlay />;

  return (
    <div className="d-chat-layout">
      {/* Chat header (S6): below 1024px it carries the `Chats` drawer toggle,
          the active chat title and the active chat's `⋯` menu. At 1024px and
          up it is hidden and the 260px column stands exactly as before. */}
      <header className="d-chat-head">
        <button
          ref={chatsToggleRef}
          type="button"
          className="d-chats-toggle"
          aria-expanded={chatsOpen}
          aria-controls="d-chats"
          onClick={() => (chatsOpen ? closeChats(true) : setOpenDrawer("chats"))}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
          Chats
        </button>
        {/* The active title is the header's flex spacer. With no session there
            is no title (and no `⋯` menu), so the heading is simply absent and
            the `Chats` toggle keeps its left alignment. */}
        {openSession?.title ? (
          <h2 className="d-chat-head-title">{openSession.title}</h2>
        ) : null}
        {openSession && (
          <ActionMenu
            label="Opciones del chat"
            placement="down"
            triggerClassName="d-icon-btn d-icon-btn-row"
            items={[
              {
                label: "Renombrar",
                onSelect: () => startRename(openSession.id, openSession.title),
              },
              {
                label: "Eliminar",
                onSelect: () => {
                  setDeleteError(null);
                  setSessionToDelete({
                    id: openSession.id,
                    title: openSession.title,
                  });
                },
              },
            ]}
          >
            ⋯
          </ActionMenu>
        )}
      </header>

      {/* Sessions panel: the fixed 260px column at 1024px and up, the overlay
          drawer below it. Each row keeps its title and streaming dot; the row
          actions live behind one `⋯` menu. */}
      <aside
        id="d-chats"
        ref={chatsDrawerRef}
        className="d-chats"
        data-open={chatsOpen}
        aria-label="Tus chats"
      >
        <div className="d-chats-head">
          <h3 className="d-chats-head-title">Tus chats</h3>
          <button
            type="button"
            className="d-chats-close"
            aria-label="Cerrar la lista de chats"
            onClick={() => closeChats(true)}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          className="d-btn d-btn-secondary d-chats-new"
          onClick={() => {
            closeChats(false);
            void handleNewSession();
          }}
        >
          Nuevo chat
        </button>
        <QueryError
          error={sessionsError as Error | null}
          onRetry={refetchSessions}
        >
          {sessionsState === "paused" && (
            <ErrorCard
              variant="warning"
              title="Sin conexión"
              message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
              actionLabel="Reintentar"
              onRetry={refetchSessions}
            />
          )}
          {sessionsState === "loading" && <Loading label="Cargando chats…" />}
          {sessionsState === "ready" && (sessions?.length ?? 0) === 0 && (
            <EmptyState
              title="Todavía no tienes chats"
              message="Crea uno para empezar a preguntar por tus datos."
            />
          )}
          <ul className="d-chat-list">
            {sessions?.map((s) => (
              <li
                key={s.id}
                className="d-chat-item"
                data-active={s.id === sessionId}
              >
                {renamingId === s.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitRename();
                    }}
                    style={{ display: "flex", gap: 4, flex: 1, alignItems: "center" }}
                  >
                    <input
                      value={renameTitle}
                      onChange={(e) => setRenameTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") cancelRename();
                      }}
                      autoFocus
                      maxLength={200}
                      aria-label="Nuevo nombre de la sesión"
                      style={{ flex: 1, minWidth: 0, padding: "2px 6px", fontSize: "inherit" }}
                    />
                    <button
                      type="submit"
                      className="d-btn d-btn-primary d-btn-sm"
                      disabled={!renameTitle.trim() || renameSession.isPending}
                    >
                      Guardar
                    </button>
                    <button
                      type="button"
                      className="d-btn d-btn-secondary d-btn-sm"
                      onClick={cancelRename}
                    >
                      Cancelar
                    </button>
                  </form>
                ) : (
                  <>
                    <Link
                      to={`/app/chat/${s.id}`}
                      className="d-chat-title"
                      aria-current={s.id === sessionId ? "true" : undefined}
                      onClick={() => closeChats(false)}
                    >
                      <span className="d-chat-name">{s.title}</span>
                      {s.is_streaming && (
                        <span
                          className="d-chat-dot d-pulse"
                          role="img"
                          aria-label="Respuesta en curso"
                          title="Respuesta en curso"
                        />
                      )}
                    </Link>
                    <ActionMenu
                      label="Opciones de la sesión"
                      placement="down"
                      triggerClassName="d-icon-btn"
                      items={[
                        {
                          label: "Renombrar",
                          onSelect: () => startRename(s.id, s.title),
                        },
                        {
                          label: "Eliminar",
                          onSelect: () => {
                            setDeleteError(null);
                            setSessionToDelete({ id: s.id, title: s.title });
                          },
                        },
                      ]}
                    >
                      ⋯
                    </ActionMenu>
                  </>
                )}
              </li>
            ))}
          </ul>
        </QueryError>
      </aside>

      {/* Scrim at 40% black (S6): a real button that closes the drawer. It is
          drawn only below 1024px and only while the drawer is open. */}
      <button
        type="button"
        className="d-chats-scrim"
        data-open={chatsOpen}
        aria-label="Cerrar la lista de chats"
        tabIndex={-1}
        onClick={() => closeChats(true)}
      />

      {/* Chat area.
          `minWidth: 0` is required: a flex item's automatic minimum size is
          its content's min-content width, so without it a wide artifact (a
          plotly figure that kept a large pixel width, a wide table) forces
          the whole row wider than the viewport and the page scrolls
          sideways permanently. */}
      <div className="d-chat-main">
        <div
          ref={scrollRef}
          data-testid="chat-scroll"
          onScroll={() => {
            const el = scrollRef.current;
            if (!el) return;
            isPinnedRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          style={{ flex: 1, overflowY: "auto", padding: 16 }}
        >
          <div ref={contentRef} className="d-chat-column">
          {!sessionId && (
            <div style={{ marginTop: 80, maxWidth: 420, marginInline: "auto" }}>
              <EmptyState
                title="Elige un chat o crea uno nuevo"
                message="Cada chat guarda sus archivos y su historial."
              >
              {/* Datara has three wizards and each has its own entry point.
                  The tour (wizard 1) is one-pass on first entry, so it has no
                  button. The provider flow (wizard 2) lives at /app/setup and
                  Ajustes. This slot is the analysis onboarding's (wizard 3),
                  which has no other way back; the `true` bypasses the
                  dismissed latch so it opens after an earlier skip (D33). */}
              <button
                type="button"
                onClick={() => useWizardStore.getState().openWizard(true)}
                className="d-btn d-btn-secondary"
                style={{ marginTop: "16px" }}
              >
                Ver cómo empezar
              </button>
              </EmptyState>
            </div>
          )}
          <QueryError
            error={messagesError as Error | null}
            onRetry={refetchMessages}
          >
            {sessionId && messagesState === "paused" && (
              <ErrorCard
                variant="warning"
                title="Sin conexión"
                message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
                actionLabel="Reintentar"
                onRetry={() => void refetchMessages()}
              />
            )}
            {sessionId && messagesState === "loading" && (
              <Loading label="Cargando mensajes…" />
            )}
            {hasMore && (
              <div style={{ textAlign: "center", marginBottom: 12 }}>
                {loadOlderError && (
                  <p
                    role="alert"
                    style={{
                      color: palette.errorText,
                      margin: "0 0 8px",
                      fontSize: "0.9em",
                    }}
                  >
                    No se pudieron cargar los mensajes anteriores.
                  </p>
                )}
                <button
                  onClick={handleLoadOlder}
                  disabled={isLoadingOlder}
                  style={{ padding: "6px 14px" }}
                >
                  {isLoadingOlder ? "Cargando..." : "Cargar mensajes anteriores"}
                </button>
              </div>
            )}
            {messages.map((m) => (
              <ChatMessage
                key={m.id}
                role={m.role}
                content={m.content_text}
                code={m.code}
                messageId={m.role === "user" ? m.id : undefined}
                onEdit={
                  m.role === "user" && canEditMessage
                    ? handleEditMessage
                    : undefined
                }
                onRegenerate={
                  m.role === "assistant" &&
                  m.id === lastMessage?.id &&
                  canEditMessage
                    ? handleRegenerate
                    : undefined
                }
                hasLaterMessages={
                  m.role === "user" ? m.id !== lastUserId : undefined
                }
                tokensIn={m.tokens_in}
                tokensOut={m.tokens_out}
                costUsd={m.cost_usd}
                artifacts={
                  m.artifacts
                    ? (m.artifacts as {
                        kind: string;
                        name: string;
                        payload: unknown;
                      }[])
                    : null
                }
              />
            ))}
            {/* Streaming message — only while a turn is actually streaming.
                No code prop on purpose: the executed Python is only persisted
                with the finished message (persist-then-emit); the refetched
                list renders it right after done. Before the first token there
                is nothing to answer with yet, so the plain `...` placeholder
                is a labelled live status instead. The standalone status and
                the message below are exact complements: the status shows only
                with no text AND no pending artifact; otherwise the message
                renders, and it shows the arriving text or the same labelled
                status (never blank) — including when an artifact arrived
                before any token. */}
            {store.isStreaming && !store.streamingText && !store.pendingArtifacts && (
              <StreamingStatus />
            )}
            {store.isStreaming && (store.streamingText || store.pendingArtifacts) && (
              <ChatMessage
                role="assistant"
                content={store.streamingText}
                liveStatus
                artifacts={
                  store.pendingArtifacts
                    ? [
                        ...(store.pendingArtifacts.figures.map((f) => ({
                          kind: "figure" as const,
                          name: (f as Record<string, unknown>).name as string,
                          payload: (f as Record<string, unknown>).plotly ?? f,
                        }))),
                        ...(store.pendingArtifacts.tables.map((t) => ({
                          kind: "table" as const,
                          name: (t as Record<string, unknown>).name as string,
                          payload: t,
                        }))),
                        ...((store.pendingArtifacts.texts ?? []).map((t) => ({
                          kind: "text" as const,
                          name: "stdout",
                          payload: { text: String(t) },
                        }))),
                      ]
                    : null
                }
              />
            )}
          </QueryError>
          </div>
        </div>

        {/* Composer */}
        {chatError && errorPresentation && (
          <ErrorCard
            variant={errorPresentation.variant}
            title={errorPresentation.title}
            message={errorMessage}
            actionLabel={errorPresentation.actionLabel}
            onRetry={
              errorPresentation.action === "retry-turn"
                ? handleRetryTurn
                : errorPresentation.action === "go-settings"
                  ? () => navigate("/app/settings")
                  : undefined
            }
          />
        )}
        {!chatError && retryAvailable && (
          <div style={{ marginBottom: 8 }}>
            <span style={{ color: palette.inkDim, marginRight: 8 }}>
              El último turno quedó sin respuesta.
            </span>
            <button
              onClick={handleRetryTurn}
              title="Vuelve a lanzar el turno fallido (no duplica la pregunta)"
            >
              Reintentar
            </button>
          </div>
        )}
        {(uploadFileMut.isPending || attachError || attachNotice) && (
          <div style={{ marginBottom: 8 }}>
            {uploadFileMut.isPending ? (
              <div role="status" style={{ color: palette.inkDim }}>
                <span style={{ marginRight: 8 }}>Subiendo archivo…</span>
                <button
                  onClick={() => {
                    uploadCanceledByUserRef.current = true;
                    uploadAbortRef.current?.abort();
                  }}
                >
                  Cancelar
                </button>
              </div>
            ) : attachError ? (
              <p role="alert" style={{ color: palette.errorText, margin: 0 }}>
                {attachError}
              </p>
            ) : (
              <p role="status" style={{ color: palette.success, margin: 0 }}>
                {attachNotice}
              </p>
            )}
          </div>
        )}
        {attachSheets && (
          <SheetPicker
            fileId={attachSheets.fileId}
            sheets={attachSheets.sheets}
            currentSheet={attachSheets.sheetName}
            onSelected={() => setAttachSheets(null)}
          />
        )}
        {saveNotice && (
          <div style={{ marginBottom: 8 }}>
            <p role="status" style={{ color: palette.success, margin: 0 }}>
              Análisis guardado. <Link to="/app/archives">Ver análisis</Link>
            </p>
          </div>
        )}
        <CrossingPanel sessionId={sessionId ?? null} />
        {/* Composer: the secondary actions collapse behind the `+` menu; the
            field and the send/stop slot keep their state and copy. */}
        <div className="d-composer">
          <div className="d-composer-row">
            <input
              type="file"
              ref={fileInputRef}
              accept={UPLOAD_ACCEPT_ATTR}
              aria-label="Adjuntar archivo"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                // Reset so re-selecting the same file fires `change` again.
                e.target.value = "";
                if (file) void handleAttachFile(file);
              }}
            />
            <ActionMenu
              label="Más opciones"
              placement="up"
              triggerClassName="d-composer-trigger"
              items={[
                {
                  label: "Adjuntar archivo",
                  title: !sessionId
                    ? "Crea o selecciona una sesión para adjuntar archivos"
                    : "Adjuntar archivo (CSV, TSV, XLSX o JSON)",
                  disabled:
                    !sessionId || store.isStreaming || uploadFileMut.isPending,
                  onSelect: () => {
                    setAttachError(null);
                    fileInputRef.current?.click();
                  },
                },
                {
                  label: "Guardar análisis",
                  title: saveGateTitle,
                  disabled: !canSaveAnalysis,
                  onSelect: () => {
                    setSaveError(null);
                    setSaveNotice(false);
                    setSaveDialogOpen(true);
                  },
                },
                {
                  label: "Privacidad",
                  title: !sessionId
                    ? "Crea o selecciona una sesión para configurar la privacidad"
                    : "Privacidad de los datos que se envían",
                  disabled: !sessionId,
                  onSelect: () => setPrivacyOpen(true),
                },
              ]}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            </ActionMenu>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                sessionId
                  ? "Escribe una pregunta sobre tus datos…"
                  : "Crea o selecciona una sesión primero"
              }
              disabled={!sessionId || store.isStreaming}
              className="d-ask"
              rows={2}
            />
            {/* While a turn is streaming the send slot becomes the stop
                button — they can never act at the same time. */}
            {store.isStreaming ? (
              <button
                className="d-btn d-btn-secondary"
                onClick={handleStop}
                title="Detener la respuesta en curso"
              >
                Detener
              </button>
            ) : (
              <button
                className="d-btn d-btn-primary"
                onClick={handleSend}
                disabled={!sessionId || !question.trim()}
              >
                Enviar
              </button>
            )}
          </div>
        </div>

        <ConfirmDialog
          open={sessionToDelete !== null}
          title="Eliminar chat"
          message={
            sessionToDelete
              ? `¿Eliminar "${sessionToDelete.title}"? Esta acción no se puede deshacer.`
              : ""
          }
          confirmLabel="Eliminar chat"
          cancelLabel="Cancelar"
          onConfirm={handleConfirmDeleteSession}
          onCancel={handleCancelDeleteSession}
          pending={deleteSession.isPending}
          errorMessage={deleteError}
        />

        <SaveAnalysisDialog
          open={saveDialogOpen}
          defaultName={openSession?.title ?? ""}
          onConfirm={handleSaveAnalysis}
          onCancel={handleCancelSave}
          pending={createArchive.isPending}
          error={saveError}
        />

        <PrivacyPanel
          sessionId={sessionId ?? null}
          open={privacyOpen}
          onClose={() => setPrivacyOpen(false)}
        />
      </div>
    </div>
  );
}
