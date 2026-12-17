import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  renderHook,
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useChatStore } from "../stores/useChatStore";
import { useWizardStore } from "../stores/useWizardStore";
import { renderWithProviders } from "./test-utils";
import ChatView from "../routes/ChatView";
// The shell owns the shared drawer value; the provider is what lets this spec
// pin ChatView's side of S7 without mounting the whole shell.
import { ShellDrawerProvider } from "../routes/AppShell";
import { ApiError } from "../lib/api";
import type { UseMessagesResult } from "../queries/useMessages";

/** Default useMessages mock in the hook's real return shape. */
function makeMessagesMock(
  overrides: Partial<UseMessagesResult> = {},
): UseMessagesResult {
  return {
    messages: [],
    isLoading: false,
    isPending: false,
    isFetching: false,
    fetchStatus: "idle",
    hasMore: false,
    isLoadingOlder: false,
    loadOlderError: null,
    error: null,
    refetch: vi.fn(),
    loadOlder: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

// ── Hook tests (existing) ────────────────────────────────────────────────────

describe("useChatStore", () => {
  it("accumulates streaming text", () => {
    const { result } = renderHook(() => useChatStore());

    act(() => {
      result.current.appendStreamingText("Hello");
    });
    expect(result.current.streamingText).toBe("Hello");

    act(() => {
      result.current.appendStreamingText(" World");
    });
    expect(result.current.streamingText).toBe("Hello World");
  });

  it("clears streaming text", () => {
    const { result } = renderHook(() => useChatStore());

    act(() => {
      result.current.appendStreamingText("Hello");
    });
    act(() => {
      result.current.clearStreamingText();
    });
    expect(result.current.streamingText).toBe("");
  });

  it("sets streaming state", () => {
    const { result } = renderHook(() => useChatStore());

    act(() => {
      result.current.setStreaming(true);
    });
    expect(result.current.isStreaming).toBe(true);
  });

  it("sets pending artifacts", () => {
    const { result } = renderHook(() => useChatStore());
    const artifacts = { figures: [{ name: "fig1" }], tables: [], texts: [] };

    act(() => {
      result.current.setPendingArtifacts(artifacts);
    });
    expect(result.current.pendingArtifacts).toEqual(artifacts);
  });

  it("sets active session id", () => {
    const { result } = renderHook(() => useChatStore());

    act(() => {
      result.current.setActiveSessionId("ses-123");
    });
    expect(result.current.activeSessionId).toBe("ses-123");
  });
});

// ── Component tests (new: failure paths) ─────────────────────────────────────

const { useSessionsMock, useMessagesMock, useCreateSessionMock, useDeleteSessionMock, useRenameSessionMock } =
  vi.hoisted(() => ({
    useSessionsMock: vi.fn(),
    useMessagesMock: vi.fn(),
    useCreateSessionMock: vi.fn(),
    useDeleteSessionMock: vi.fn(),
    useRenameSessionMock: vi.fn(),
  }));

const { openTourMock } = vi.hoisted(() => ({
  openTourMock: vi.fn(),
}));

// The empty state's control now opens the analysis onboarding store (D33). The
// tour's mock stays only so this spec can prove the slot no longer reopens the
// first-boot tour (wizard 1, one-pass).
vi.mock("../components/GuidedTour", () => ({
  useGuidedTourStore: () => ({ openTour: openTourMock }),
}));

vi.mock("../queries/useSessions", () => ({
  useSessions: () => useSessionsMock(),
  useCreateSession: () => useCreateSessionMock(),
  useDeleteSession: () => useDeleteSessionMock(),
  useRenameSession: () => useRenameSessionMock(),
}));

vi.mock("../queries/useMessages", () => ({
  useMessages: () => useMessagesMock(),
}));

// ChatView's attach control uses useUploadFile + UploadError. The mock class
// keeps `instanceof UploadError` working inside the component.
const { useUploadFileMock, UploadErrorMock } = vi.hoisted(() => {
  class UploadErrorMock extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = "UploadError";
      this.status = status;
    }
  }
  return { useUploadFileMock: vi.fn(), UploadErrorMock };
});

vi.mock("../queries/useFiles", () => ({
  useUploadFile: () => useUploadFileMock(),
  UploadError: UploadErrorMock,
  useSelectFileSheet: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
  }),
}));

// A2 save-analysis: ChatView calls useCreateArchive; drive it per test.
const { useCreateArchiveMock } = vi.hoisted(() => ({
  useCreateArchiveMock: vi.fn(),
}));

vi.mock("../queries/useArchives", () => ({
  useCreateArchive: () => useCreateArchiveMock(),
}));

// The crossing panel owns two queries of its own. Chat does not exercise it
// here, so it stays in its idle shape (a session with no files → the panel
// renders nothing) instead of reaching the network and rendering a state that
// has nothing to do with the test at hand.
vi.mock("../queries/useCrossings", () => ({
  useCrossingFiles: () => ({
    data: [],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useCrossingProfile: () => ({
    data: undefined,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useCrossing: () => ({
    data: { crossing: null },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useProposeCrossing: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useConfirmCrossing: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteCrossing: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("../lib/sse", () => ({
  streamChat: vi.fn(),
}));

import { streamChat } from "../lib/sse";

vi.mock("../components/ChatMessage", () => ({
  // ChatView imports the shared labelled status so it renders the same one
  // standalone and inside the streaming message.
  StreamingStatus: () => (
    <span role="status" aria-live="polite">
      Respuesta en curso
    </span>
  ),
  default: ({
    role,
    content,
    messageId,
    onEdit,
    onRegenerate,
    liveStatus,
  }: {
    role: string;
    content: string;
    messageId?: number;
    onEdit?: (id: number, text: string) => void;
    onRegenerate?: () => void;
    liveStatus?: boolean;
  }) => (
    <div data-testid={`msg-${role}`}>
      {content ||
        (liveStatus ? (
          <span role="status" aria-live="polite">
            Respuesta en curso
          </span>
        ) : null)}
      {onEdit && messageId != null && (
        // Text-free control: keeps renderedMessageTexts() assertions stable.
        <button
          data-testid={`edit-${messageId}`}
          aria-label="Editar"
          onClick={() => onEdit(messageId, `${content} corregida`)}
        />
      )}
      {onRegenerate && (
        // Text-free control: keeps renderedMessageTexts() assertions stable.
        <button
          data-testid={`regen-${content}`}
          aria-label="Volver a generar la respuesta"
          onClick={onRegenerate}
        />
      )}
    </div>
  ),
}));

describe("ChatView component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    // The chat store is a global Zustand singleton — the hook tests above
    // (e.g. "sets streaming state") leave isStreaming=true behind, which
    // would render the composer as "..." and block turn simulation here.
    act(() => {
      useChatStore.setState({ isStreaming: false, streamingText: "", pendingArtifacts: null });
      // The wizard store is a global Zustand singleton too: reset it so a
      // manual open (D33) cannot leak into the other tests.
      useWizardStore.setState({ open: false, engaged: false, manual: false, dismissed: false });
    });
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1" }],
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    useMessagesMock.mockReturnValue(makeMessagesMock());
    useCreateSessionMock.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: "ses-new", title: "New" }),
    });
    useDeleteSessionMock.mockReturnValue({ mutate: vi.fn() });
    useRenameSessionMock.mockReturnValue({ mutate: vi.fn(), isPending: false });
    useUploadFileMock.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 1, filename: "a.csv" }),
      isPending: false,
    });
    useCreateArchiveMock.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 1, name: "análisis" }),
      isPending: false,
    });
  });

  /** Opens the per-row session `⋯` menu. */
  function openRowMenu() {
    fireEvent.click(screen.getByRole("button", { name: "Opciones de la sesión" }));
  }

  /** The named item of the currently open menu (`menuitem`, not `button`). */
  function menuItem(name: string): HTMLButtonElement {
    return screen.getByRole("menuitem", { name }) as HTMLButtonElement;
  }

  it("renders the session sidebar heading", () => {
    renderWithProviders(<ChatView />, { route: "/app/chat" });
    expect(screen.getByText("Chat 1")).toBeTruthy();
  });

  it("shows sessions error with retry (R-ErrorUI-3)", () => {
    useSessionsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Failed to load sessions"),
      refetch: vi.fn(),
    });
    renderWithProviders(<ChatView />, { route: "/app/chat" });
    const alerts = screen.getAllByRole("alert");
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    // The shared ErrorCard's neutral-Spanish default label (F7/T9).
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("shows messages error with retry (R-ErrorUI-3)", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({ error: new Error("Failed to load chat messages") }),
    );
    renderWithProviders(<ChatView />, { route: "/app/chat/ses-1" });
    const alerts = screen.getAllByRole("alert");
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("failed turn shows the typed banner with a Reintentar button", async () => {
    vi.mocked(streamChat).mockImplementation(async (_sid, _q, handlers) => {
      handlers.onError?.("llm", "llm/timeout", "boom");
    });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "mi pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Error del modelo");
    expect(alert.textContent).toContain("boom");
    // The banner's action button re-runs the failed turn.
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("auth error banner points to Ajustes and its button navigates to Settings", async () => {
    vi.mocked(streamChat).mockImplementation(async (_sid, _q, handlers) => {
      handlers.onError?.("llm", "auth/invalid_key", "Authentication failed: bad key");
    });
    // Own wrapper so the Settings route exists as a navigation target.
    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
          })
        }
      >
        <MemoryRouter initialEntries={["/app/chat/ses-1"]}>
          <Routes>
            <Route path="/app/chat/:sessionId" element={<ChatView />} />
            <Route path="/app/settings" element={<div>ajustes-page-marker</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Error de autenticación");
    // The message itself instructs configuring the API key in Settings.
    expect(alert.textContent).toContain(
      "Configura tu API key en Ajustes y vuelve a intentarlo.",
    );
    fireEvent.click(screen.getByText("Ir a Ajustes"));
    expect(screen.getByText("ajustes-page-marker")).toBeTruthy();
  });

  it("model_not_allowed renders the warning banner with NO retry button", async () => {
    vi.mocked(streamChat).mockImplementation(async (_sid, _q, handlers) => {
      handlers.onError?.("model", "model/not_allowed", "El modelo 'x' no está permitido.");
    });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Modelo no disponible");
    expect(alert.textContent).toContain("El modelo 'x' no está permitido.");
    expect(screen.queryByText("Reintentar")).toBeNull();
    // The composer stays usable so the user can continue with an allowed model.
    expect(
      (screen.getByPlaceholderText(/Escribe una pregunta/) as HTMLTextAreaElement).disabled,
    ).toBe(false);
  });

  it("sandbox error banner's Reintentar re-runs the turn without duplicating the question", async () => {
    const streamMock = vi
      .mocked(streamChat)
      .mockImplementation(async (_sid, _q, handlers) => {
        handlers.onError?.("sandbox", "sandbox/runtime_error", "NameError: boom");
      });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "mi pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Error de ejecución");
    expect(alert.textContent).toContain("NameError: boom");

    fireEvent.click(screen.getByText("Reintentar"));
    await waitFor(() => {
      expect(streamMock).toHaveBeenCalledTimes(2);
    });
    // Client-initiated retry: same question, retry=true (no duplicate ask).
    expect(streamMock).toHaveBeenLastCalledWith(
      "ses-1",
      "mi pregunta",
      expect.anything(),
      expect.anything(),
      { retry: true, editMessageId: undefined },
    );
  });

  it("unknown code degrades to the verbatim type:message danger fallback", async () => {
    vi.mocked(streamChat).mockImplementation(async (_sid, _q, handlers) => {
      handlers.onError?.("SomeWeird", "SomeWeird/code", "mystery failure");
    });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Error");
    expect(alert.textContent).toContain("SomeWeird: mystery failure");
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("renders the session/no_dataset info banner and clears it when switching sessions", async () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Chat 1" },
        { id: "ses-2", title: "Chat 2" },
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    vi.mocked(streamChat).mockImplementation(async (_sid, _q, handlers) => {
      handlers.onError?.(
        "session",
        "session/no_dataset",
        "Esta sesión no tiene datos adjuntos.",
      );
    });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "mi pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Esta sesión no tiene datos");
    expect(alert.textContent).toContain("Esta sesión no tiene datos adjuntos.");
    expect(screen.getByText("Reintentar")).toBeTruthy();

    // Switching sessions must not leak the banner into the other chat.
    fireEvent.click(screen.getByText("Chat 2"));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("offers Retry from persisted history when last message is an unanswered user turn", () => {
    // Simulates returning to the chat after a failed turn: no in-memory
    // error state, just the orphaned question in the reloaded history.
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta huérfana" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    expect(
      screen.getByText("El último turno quedó sin respuesta."),
    ).toBeTruthy();
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("suppresses Retry from persisted history while the open session is streaming elsewhere", () => {
    // Cross-tab false positive: another tab owns the live turn, so this tab
    // sees a persisted trailing user message with local isStreaming false.
    // The sidebar dot says streaming — no Retry banner may contradict it.
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1", is_streaming: true }],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta huérfana" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    expect(
      screen.queryByText("El último turno quedó sin respuesta."),
    ).toBeNull();
    expect(screen.queryByText("Reintentar")).toBeNull();
  });

  it("refetches messages on the open session's cross-tab streaming true -> false transition", async () => {
    const refetchMessages = vi.fn();
    useMessagesMock.mockReturnValue(
      makeMessagesMock({ refetch: refetchMessages }),
    );
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1", is_streaming: true }],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    // Mounting while already streaming must NOT fire a spurious refetch.
    expect(refetchMessages).not.toHaveBeenCalled();

    // The other tab's turn ends: AppShell patches the sessions cache to false.
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1", is_streaming: false }],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    await act(async () => {
      view.rerender(<ChatView />);
    });

    await waitFor(() => expect(refetchMessages).toHaveBeenCalledTimes(1));
  });

  it("empty state no longer offers the first-run wizard button", () => {
    renderWithProviders(<ChatView />, { route: "/app/chat" });

    expect(screen.getByText("Elige un chat o crea uno nuevo")).toBeTruthy();
    // The first-run wizard is hidden, not deleted (F4/S5): its button is gone.
    expect(screen.queryByText("Start first-run wizard")).toBeNull();
    // The slot now opens the analysis onboarding by hand (D33).
    expect(screen.getByText("Ver cómo empezar")).toBeTruthy();
  });

  // ── F7 (S3): loading and empty states of this screen ──────────────────────

  it("announces the chats list while it loads, instead of reading as empty (F7)", () => {
    useSessionsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isPending: true,
      isFetching: true,
      fetchStatus: "fetching",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithProviders(<ChatView />, { route: "/app/chat" });

    expect(screen.getByRole("status").textContent).toBe("Cargando chats…");
    expect(screen.queryByText("Todavía no tienes chats")).toBeNull();
  });

  it("shows the offline notice instead of the empty chats state when the list is paused (T10)", () => {
    useSessionsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: true,
      isFetching: false,
      fetchStatus: "paused",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithProviders(<ChatView />, { route: "/app/chat" });

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByText("Todavía no tienes chats")).toBeNull();
  });

  it("shows the empty chats state once the list resolves empty (F7)", () => {
    useSessionsMock.mockReturnValue({
      data: [],
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithProviders(<ChatView />, { route: "/app/chat" });

    expect(screen.getByText("Todavía no tienes chats")).toBeTruthy();
  });

  it("never shows the empty chats state when the sessions query failed (F7/D3)", () => {
    useSessionsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: true,
      error: new Error("Failed to load sessions"),
      refetch: vi.fn(),
    });

    renderWithProviders(<ChatView />, { route: "/app/chat" });

    expect(screen.getByText("Failed to load sessions")).toBeTruthy();
    expect(screen.queryByText("Todavía no tienes chats")).toBeNull();
  });

  it("announces the history while the newest message window loads (F7)", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        isLoading: true,
        isPending: true,
        isFetching: true,
        fetchStatus: "fetching",
      }),
    );

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    expect(screen.getByRole("status").textContent).toBe("Cargando mensajes…");
  });

  it("shows the offline notice instead of an empty conversation when the history is paused (T10)", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        isPending: true,
        isFetching: false,
        fetchStatus: "paused",
      }),
    );

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("clicking Ver cómo empezar opens the analysis onboarding, not the tour", () => {
    renderWithProviders(<ChatView />, { route: "/app/chat" });

    fireEvent.click(screen.getByText("Ver cómo empezar"));

    // The manual path opens wizard 3 and bypasses the dismissed latch (D33).
    expect(useWizardStore.getState().open).toBe(true);
    expect(useWizardStore.getState().manual).toBe(true);
    // This slot no longer reopens the first-boot tour (wizard 1, one-pass).
    expect(openTourMock).not.toHaveBeenCalled();
  });

  it("re-applies each suggested question from location.state across navigations", () => {
    // Raw MemoryRouter so this test owns both the initial entry state and a
    // second navigate() carrying fresh state. Mirrors the mocking approach of
    // the other ChatView tests: the query mocks from beforeEach resolve, and
    // the QueryClient disables retries so a rejected query cannot flake.
    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <ChatView />
          <button
            type="button"
            onClick={() =>
              navigate("/app/chat/ses-2", {
                state: { suggestedQuestion: "Second question?" },
              })
            }
          >
            go-second-session
          </button>
        </>
      );
    }

    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <MemoryRouter
          initialEntries={[
            {
              pathname: "/app/chat/ses-1",
              state: { suggestedQuestion: "First question?" },
            },
          ]}
        >
          <Routes>
            <Route path="/app/chat/:sessionId" element={<Harness />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const textarea = screen.getByPlaceholderText(
      /Escribe una pregunta/,
    ) as HTMLTextAreaElement;

    // Initial entry state seeds the composer.
    expect(textarea.value).toBe("First question?");

    // Clear the field, then navigate again with DIFFERENT state. Under the old
    // one-shot latch the second suggestion was silently ignored.
    fireEvent.change(textarea, { target: { value: "" } });
    expect(textarea.value).toBe("");

    fireEvent.click(screen.getByText("go-second-session"));

    // Discriminating assertion: the second navigation re-applies its state.
    // Re-query to stay robust against node replacement, while still asserting
    // on the SAME mounted ChatView (a remount would reset the latch too).
    const afterNav = screen.getByPlaceholderText(
      /Escribe una pregunta/,
    ) as HTMLTextAreaElement;
    expect(afterNav.value).toBe("Second question?");
  });

  // ── Stop-turn button (Detener) ─────────────────────────────────────────────

  /** streamChat mock that stays in flight until its signal is aborted. */
  function mockInFlightStream(capture: { signal?: AbortSignal }) {
    vi.mocked(streamChat).mockImplementation(
      (_sid, _q, _handlers, signal) =>
        new Promise<void>((resolve) => {
          capture.signal = signal;
          signal?.addEventListener("abort", () => resolve());
        })
    );
  }

  it("shows Detener only while streaming; clicking it aborts the in-flight stream", async () => {
    const refetchMessages = vi.fn();
    useMessagesMock.mockReturnValue(makeMessagesMock({ refetch: refetchMessages }));
    const captured: { signal?: AbortSignal } = {};
    mockInFlightStream(captured);

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    // Not streaming: Enviar is offered, Detener is not.
    expect(screen.getByText("Enviar")).toBeTruthy();
    expect(screen.queryByText("Detener")).toBeNull();

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));

    // Streaming: Detener replaces Enviar (they can never coexist).
    await screen.findByText("Detener");
    expect(screen.queryByText("Enviar")).toBeNull();
    expect(captured.signal).toBeDefined();

    fireEvent.click(screen.getByText("Detener"));
    expect(captured.signal?.aborted).toBe(true);

    // The turn settles without a terminal event: streaming state cleared,
    // history resynced from the DB, and no error UI — a user stop is not
    // an error. The refetched history (question only) lights up Retry.
    await waitFor(() => {
      expect(useChatStore.getState().isStreaming).toBe(false);
    });
    await waitFor(() => {
      expect(refetchMessages).toHaveBeenCalled();
    });
    expect(useChatStore.getState().streamingText).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("aborts the in-flight stream when navigating to another session", async () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Chat 1" },
        { id: "ses-2", title: "Chat 2" },
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const captured: { signal?: AbortSignal } = {};
    mockInFlightStream(captured);

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));
    await screen.findByText("Detener");

    // Leave ses-1 via the sidebar link: the in-flight stream must be
    // aborted so it never bleeds global streaming state into ses-2.
    fireEvent.click(screen.getByText("Chat 2"));

    await waitFor(() => {
      expect(captured.signal?.aborted).toBe(true);
    });
    await waitFor(() => {
      expect(useChatStore.getState().isStreaming).toBe(false);
    });
    expect(useChatStore.getState().streamingText).toBe("");
  });

  it("aborts the in-flight stream on unmount", async () => {
    const captured: { signal?: AbortSignal } = {};
    mockInFlightStream(captured);

    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(screen.getByPlaceholderText(/Escribe una pregunta/), {
      target: { value: "pregunta" },
    });
    fireEvent.click(screen.getByText("Enviar"));
    await screen.findByText("Detener");

    act(() => {
      view.unmount();
    });

    await waitFor(() => {
      expect(captured.signal?.aborted).toBe(true);
    });
    await waitFor(() => {
      expect(useChatStore.getState().isStreaming).toBe(false);
    });
  });

  // ── Message history pagination (Cargar mensajes anteriores) ───────────────

  const OLD_MSGS = [
    { id: 1, role: "user", content_text: "viejo-1" },
    { id: 2, role: "assistant", content_text: "viejo-2" },
  ];
  const NEW_MSGS = [
    { id: 3, role: "user", content_text: "nuevo-1" },
    { id: 4, role: "assistant", content_text: "nuevo-2" },
  ];

  function renderedMessageTexts(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll("[data-testid^='msg-']")).map(
      (el) => el.textContent ?? "",
    );
  }

  it("hides 'Cargar mensajes anteriores' when the loaded batch is not full", () => {
    // beforeEach default: hasMore false (batch below the page size).
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    expect(screen.queryByText("Cargar mensajes anteriores")).toBeNull();
  });

  it("shows 'Cargar mensajes anteriores' when more history may exist and loads it on click", async () => {
    const loadOlder = vi.fn().mockResolvedValue(undefined);
    useMessagesMock.mockReturnValue(
      makeMessagesMock({ messages: NEW_MSGS, hasMore: true, loadOlder }),
    );
    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.click(screen.getByText("Cargar mensajes anteriores"));
    expect(loadOlder).toHaveBeenCalledTimes(1);

    // The hook merged the prepended older page; ChatView renders the merged
    // list oldest→newest (dedupe of overlapping windows is the hook's job
    // and is covered in useMessages.test.tsx).
    await act(async () => {
      await Promise.resolve();
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [...OLD_MSGS, ...NEW_MSGS],
        hasMore: false,
        loadOlder,
      }),
    );
    view.rerender(<ChatView />);

    expect(renderedMessageTexts(view.container)).toEqual([
      "viejo-1",
      "viejo-2",
      "nuevo-1",
      "nuevo-2",
    ]);
    // History exhausted: the affordance disappears.
    expect(screen.queryByText("Cargar mensajes anteriores")).toBeNull();
  });

  it("preserves the viewport position when older messages load (no bottom yank)", async () => {
    const dims = { scrollHeight: 1000, clientHeight: 400, scrollTop: 100 };
    const loadOlder = vi.fn().mockImplementation(async () => {
      // Content grew 500px ABOVE the viewport while loading.
      dims.scrollHeight = 1500;
      useMessagesMock.mockReturnValue(
        makeMessagesMock({
          messages: [...OLD_MSGS, ...NEW_MSGS],
          hasMore: false,
          loadOlder,
        }),
      );
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({ messages: NEW_MSGS, hasMore: true, loadOlder }),
    );
    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    const scroller = view.container.querySelector(
      '[data-testid="chat-scroll"]',
    ) as HTMLElement;
    expect(scroller).toBeTruthy();
    // jsdom has no layout: drive scroll geometry through instance accessors.
    for (const key of ["scrollHeight", "clientHeight", "scrollTop"] as const) {
      Object.defineProperty(scroller, key, {
        get: () => dims[key],
        set: (value: number) => {
          dims[key] = value;
        },
        configurable: true,
      });
    }
    // The user scrolled up to reach the top button — the bottom pin is
    // released (the scroll handler sees 500px of distance from the bottom).
    fireEvent.scroll(scroller);

    fireEvent.click(screen.getByText("Cargar mensajes anteriores"));
    await act(async () => {
      await Promise.resolve();
    });
    view.rerender(<ChatView />);

    // Viewport compensated by the height delta: 1500 - 1000 + 100 = 600.
    // A bottom yank would have forced scrollTop to 1500 instead.
    await waitFor(() => expect(dims.scrollTop).toBe(600));
    expect(dims.scrollTop).not.toBe(dims.scrollHeight);
  });

  // ── Session rename (sidebar) ────────────────────────────────────────────────

  it("renames a session: opens the editor, submits the trimmed title via the mutation", async () => {
    const mutate = vi.fn();
    useRenameSessionMock.mockReturnValue({ mutate, isPending: false });
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1" }],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithProviders(<ChatView />, { route: "/app/chat/ses-1", path: "/app/chat/:sessionId" });

    openRowMenu();
    fireEvent.click(menuItem("Renombrar"));

    const input = screen.getByLabelText("Nuevo nombre de la sesión") as HTMLInputElement;
    expect(input.value).toBe("Chat 1");

    fireEvent.change(input, { target: { value: "  Ventas Q3  " } });
    fireEvent.click(screen.getByText("Guardar"));

    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        { id: "ses-1", title: "Ventas Q3" },
        expect.anything(),
      );
    });
  });

  it("closes the rename editor on success callback (Guardar)", async () => {
    let onSuccess: (() => void) | undefined;
    const mutate = vi.fn((_vars, opts) => {
      onSuccess = opts?.onSuccess;
    });
    useRenameSessionMock.mockReturnValue({ mutate, isPending: false });

    renderWithProviders(<ChatView />, { route: "/app/chat/ses-1", path: "/app/chat/:sessionId" });

    openRowMenu();
    fireEvent.click(menuItem("Renombrar"));
    expect(screen.getByLabelText("Nuevo nombre de la sesión")).toBeTruthy();

    fireEvent.click(screen.getByText("Guardar"));
    await act(async () => {
      onSuccess?.();
    });

    // Editor closed after the mutation reported success.
    expect(screen.queryByLabelText("Nuevo nombre de la sesión")).toBeNull();
  });

  it("Cancelar closes the editor without calling the mutation", () => {
    const mutate = vi.fn();
    useRenameSessionMock.mockReturnValue({ mutate, isPending: false });

    renderWithProviders(<ChatView />, { route: "/app/chat/ses-1", path: "/app/chat/:sessionId" });

    openRowMenu();
    fireEvent.click(menuItem("Renombrar"));
    fireEvent.click(screen.getByText("Cancelar"));

    expect(screen.queryByLabelText("Nuevo nombre de la sesión")).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("Guardar is disabled for a whitespace-only title (no doomed 422 request)", () => {
    const mutate = vi.fn();
    useRenameSessionMock.mockReturnValue({ mutate, isPending: false });

    renderWithProviders(<ChatView />, { route: "/app/chat/ses-1", path: "/app/chat/:sessionId" });

    openRowMenu();
    fireEvent.click(menuItem("Renombrar"));
    const input = screen.getByLabelText("Nuevo nombre de la sesión");
    fireEvent.change(input, { target: { value: "   " } });

    expect((screen.getByText("Guardar") as HTMLButtonElement).disabled).toBe(true);
    expect(mutate).not.toHaveBeenCalled();
  });

  // ── Delete session confirmation ────────────────────────────────────────────

  it("asks for confirmation before deleting a session", () => {
    const mutate = vi.fn();
    useDeleteSessionMock.mockReturnValue({ mutate });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openRowMenu();
    fireEvent.click(menuItem("Eliminar"));

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      screen.getByText('¿Eliminar "Chat 1"? Esta acción no se puede deshacer.'),
    ).toBeTruthy();
    // Opening the confirmation must not delete anything on its own.
    expect(mutate).not.toHaveBeenCalled();
  });

  it("cancelling the confirmation keeps the session", () => {
    const mutate = vi.fn();
    useDeleteSessionMock.mockReturnValue({ mutate });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openRowMenu();
    fireEvent.click(menuItem("Eliminar"));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("confirming the dialog deletes exactly the named session", () => {
    // The dialog now closes only on success, so the mock drives onSuccess.
    const mutate = vi.fn((_id: string, opts?: { onSuccess?: () => void }) =>
      opts?.onSuccess?.(),
    );
    useDeleteSessionMock.mockReturnValue({ mutate });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openRowMenu();
    fireEvent.click(menuItem("Eliminar"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar chat" }));

    expect(mutate).toHaveBeenCalledWith("ses-1", expect.anything());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the dialog open while the delete is in flight", () => {
    // The mock never settles: no onSuccess, no onError.
    const mutate = vi.fn();
    useDeleteSessionMock.mockReturnValue({ mutate });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openRowMenu();
    fireEvent.click(menuItem("Eliminar"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar chat" }));

    expect(mutate).toHaveBeenCalledWith("ses-1", expect.anything());
    // Still up: a pending delete must not vanish behind a closed dialog.
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the dialog open and shows the failure when the delete fails", () => {
    const mutate = vi.fn((_id: string, opts?: { onError?: () => void }) =>
      opts?.onError?.(),
    );
    useDeleteSessionMock.mockReturnValue({ mutate });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openRowMenu();
    fireEvent.click(menuItem("Eliminar"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar chat" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "No se pudo eliminar el chat",
    );
    // Both a retry (confirm) and a cancel remain reachable.
    expect(screen.getByRole("button", { name: "Eliminar chat" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy();
  });

  it("navigates to /app/chat after the open session's deletion succeeds", async () => {
    // The mutation mock drives its onSuccess, which is where navigation lives.
    const mutate = vi.fn((_id: string, opts?: { onSuccess?: () => void }) =>
      opts?.onSuccess?.(),
    );
    useDeleteSessionMock.mockReturnValue({ mutate });

    function LocationProbe() {
      return <span data-testid="location">{useLocation().pathname}</span>;
    }

    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <MemoryRouter initialEntries={["/app/chat/ses-1"]}>
          <Routes>
            <Route
              path="/app/chat/:sessionId"
              element={
                <>
                  <ChatView />
                  <LocationProbe />
                </>
              }
            />
            <Route
              path="/app/chat"
              element={
                <>
                  <ChatView />
                  <LocationProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    openRowMenu();
    fireEvent.click(menuItem("Eliminar"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar chat" }));

    await waitFor(() => {
      expect(screen.getByTestId("location").textContent).toBe("/app/chat");
    });
  });

  // ── Composer attach control ────────────────────────────────────────────────

  function fileInput(container: HTMLElement): HTMLInputElement {
    const input = container.querySelector('input[type="file"]');
    expect(input).toBeTruthy();
    return input as HTMLInputElement;
  }

  it("renders the attach action inside the composer menu and disables it when there is no session", () => {
    renderWithProviders(<ChatView />, { route: "/app/chat" });
    fireEvent.click(screen.getByRole("button", { name: "Más opciones" }));
    const item = screen.getByRole("menuitem", {
      name: "Adjuntar archivo",
    }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
  });

  it("attaching a supported file uploads it to the session and shows the notice", async () => {
    const mutateAsync = vi
      .fn()
      .mockResolvedValue({ id: 1, filename: "datos.csv" });
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: false });

    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const file = new File(["a,b\n1,2\n"], "datos.csv", { type: "text/csv" });
    fireEvent.change(fileInput(view.container), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: "ses-1", file }),
      );
    });
    expect(
      await screen.findByText("datos.csv adjuntado a esta sesión."),
    ).toBeTruthy();
  });

  it("rejects an unsupported extension without uploading", async () => {
    const mutateAsync = vi.fn();
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: false });

    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(fileInput(view.container), {
      target: { files: [new File(["x"], "notes.txt")] },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Formato no soportado (.txt).");
    expect(alert.textContent).toContain("Usa CSV, TSV, XLSX o JSON.");
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("maps a 409 upload failure to the Spanish duplicate-name message", async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValue(
        new UploadErrorMock(
          409,
          "A file named 'datos.csv' already exists in this session. Delete it first.",
        ),
      );
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: false });

    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(fileInput(view.container), {
      target: { files: [new File(["x"], "datos.csv")] },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Ya hay un archivo con ese nombre");
    expect(alert.textContent).toContain("Bórralo antes de volver a subirlo.");
    expect(alert.textContent).not.toContain("already exists");
  });

  it("maps a 400 upload failure to the Spanish unreadable-file message", async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValue(
        new UploadErrorMock(400, "Failed to parse file: boom"),
      );
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: false });

    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(fileInput(view.container), {
      target: { files: [new File(["x"], "datos.csv")] },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "No se pudo leer el archivo. Verifica el formato y el contenido.",
    );
    expect(alert.textContent).not.toContain("Failed to parse file");
  });

  it("shows 'sin extensión' for a file with no extension", async () => {
    const mutateAsync = vi.fn();
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: false });

    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(fileInput(view.container), {
      target: { files: [new File(["x"], "README")] },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Formato no soportado (sin extensión).");
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("pressing Cancelar aborts the upload and shows the cancelled message", async () => {
    let capturedSignal: AbortSignal | undefined;
    const mutateAsync = vi.fn(
      ({ signal }: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          capturedSignal = signal;
          signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    );
    // isPending is true only while the upload is in flight, matching the hook.
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: false });

    const view = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.change(fileInput(view.container), {
      target: { files: [new File(["x"], "datos.csv")] },
    });
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());

    // Reflect the in-flight state so the Cancelar control appears.
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: true });
    await act(async () => {
      view.rerender(<ChatView />);
    });

    fireEvent.click(screen.getByText("Cancelar"));
    // The composer aborted the very signal it handed to the mutation.
    expect(capturedSignal?.aborted).toBe(true);

    // Upload settled: back to idle so the error branch can render.
    useUploadFileMock.mockReturnValue({ mutateAsync, isPending: false });
    await act(async () => {
      view.rerender(<ChatView />);
    });

    expect(await screen.findByText("Carga cancelada.")).toBeTruthy();
  });

  it("renders the sidebar streaming dot for a session with is_streaming true", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Chat 1", is_streaming: true },
        { id: "ses-2", title: "Chat 2", is_streaming: false },
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const view = renderWithProviders(<ChatView />, { route: "/app/chat" });

    // Only the streaming session shows the pulsing dot.
    const dots = view.container.querySelectorAll(
      '[title="Respuesta en curso"]',
    );
    expect(dots.length).toBe(1);
  });

  // ── Streaming status ───────────────────────────────────────────────────────

  it("shows a labelled live status before any streaming text arrives", () => {
    act(() => {
      useChatStore.setState({ isStreaming: true, streamingText: "" });
    });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Respuesta en curso");
    expect(status.getAttribute("aria-live")).toBe("polite");
    // The bare "..." placeholder is gone: no assistant text renders yet.
    expect(screen.queryByTestId("msg-assistant")).toBeNull();
  });

  it("swaps the streaming status for the arriving text", () => {
    act(() => {
      useChatStore.setState({ isStreaming: true, streamingText: "" });
    });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    expect(screen.getByRole("status").textContent).toContain(
      "Respuesta en curso",
    );

    act(() => {
      useChatStore.setState({ streamingText: "Respuesta parcial" });
    });

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("msg-assistant").textContent).toContain(
      "Respuesta parcial",
    );
  });

  it("renders one thing, not two, when an artifact arrives before any text", () => {
    act(() => {
      useChatStore.setState({
        isStreaming: true,
        streamingText: "",
        pendingArtifacts: {
          figures: [],
          tables: [{ name: "df_ventas", columns: ["n"], rows: [[1]] }],
          texts: [],
        },
      });
    });

    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    // The labelled status and the assistant message are complements now: the
    // one status lives INSIDE the one assistant message, so the bubble is
    // never blank and nothing renders twice.
    const messages = screen.getAllByTestId("msg-assistant");
    expect(messages.length).toBe(1);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Respuesta en curso");
    expect(messages[0].contains(status)).toBe(true);
  });

  // ── Edit question (truncate) ───────────────────────────────────────────────

  it("offers Edit on a user message and posts edit_message_id with the question", async () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [
          { id: 1, role: "user", content_text: "pregunta original" },
          { id: 2, role: "assistant", content_text: "respuesta" },
        ],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.click(screen.getByTestId("edit-1"));

    await waitFor(() => expect(streamChat).toHaveBeenCalled());
    expect(vi.mocked(streamChat)).toHaveBeenLastCalledWith(
      "ses-1",
      "pregunta original corregida",
      expect.anything(),
      expect.anything(),
      { retry: false, editMessageId: 1 },
    );
  });

  it("does not offer Edit while this tab is streaming", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    act(() => {
      useChatStore.setState({ isStreaming: true });
    });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    expect(screen.queryByTestId("edit-1")).toBeNull();
  });

  it("does not offer Edit while the open session is streaming elsewhere", () => {
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1", is_streaming: true }],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    expect(screen.queryByTestId("edit-1")).toBeNull();
  });

  // ── Regenerate answer (truncate the answer, re-ask the last question) ──────

  const REGEN_MSGS = [
    { id: 1, role: "user", content_text: "primera" },
    { id: 2, role: "assistant", content_text: "respuesta-1" },
    { id: 3, role: "user", content_text: "segunda" },
    { id: 4, role: "assistant", content_text: "respuesta-2" },
  ];

  it("offers Regenerar only on the last assistant answer", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({ messages: REGEN_MSGS }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    // Only the trailing answer offers the affordance.
    expect(screen.getByTestId("regen-respuesta-2")).toBeTruthy();
    expect(screen.queryByTestId("regen-respuesta-1")).toBeNull();
  });

  it("clicking Regenerar re-asks the last user question through the edit path", async () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({ messages: REGEN_MSGS }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.click(screen.getByTestId("regen-respuesta-2"));

    await waitFor(() => expect(streamChat).toHaveBeenCalled());
    // Same text as the LAST user question, edit_message_id = that message id:
    // the edit path truncates the previous answer before re-asking.
    expect(vi.mocked(streamChat)).toHaveBeenLastCalledWith(
      "ses-1",
      "segunda",
      expect.anything(),
      expect.anything(),
      { retry: false, editMessageId: 3 },
    );
  });

  it("does not offer Regenerar while this tab is streaming", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [
          { id: 1, role: "user", content_text: "pregunta" },
          { id: 2, role: "assistant", content_text: "respuesta" },
        ],
      }),
    );
    act(() => {
      useChatStore.setState({ isStreaming: true });
    });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    expect(screen.queryByTestId("regen-respuesta")).toBeNull();
  });

  it("does not offer Regenerar while the open session is streaming elsewhere", () => {
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1", is_streaming: true }],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [
          { id: 1, role: "user", content_text: "pregunta" },
          { id: 2, role: "assistant", content_text: "respuesta" },
        ],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    expect(screen.queryByTestId("regen-respuesta")).toBeNull();
  });

  // ── Save analysis (A2) ─────────────────────────────────────────────────────

  /** Opens the composer `+` menu; the save action lives behind it now. */
  function openComposerMenu() {
    fireEvent.click(screen.getByRole("button", { name: "Más opciones" }));
  }

  /** The named item of the currently open menu. */
  function composerItem(name: string): HTMLButtonElement {
    return screen.getByRole("menuitem", { name }) as HTMLButtonElement;
  }

  it("disables 'Guardar análisis' without an open session", () => {
    // Non-empty messages so ONLY the missing session can disable the button:
    // removing the `!!sessionId` conjunct from the gate must fail this test.
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, { route: "/app/chat" });
    openComposerMenu();
    const btn = composerItem("Guardar análisis");
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe(
      "Crea o selecciona una sesión para guardar el análisis",
    );
  });

  it("disables 'Guardar análisis' when the open session has no messages", () => {
    // beforeEach default: messages is an empty array — nothing to archive.
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    openComposerMenu();
    expect(composerItem("Guardar análisis").disabled).toBe(true);
  });

  it("disables 'Guardar análisis' while this tab is streaming", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    act(() => {
      useChatStore.setState({ isStreaming: true });
    });
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    openComposerMenu();
    expect(composerItem("Guardar análisis").disabled).toBe(true);
  });

  it("disables 'Guardar análisis' while the open session streams elsewhere", () => {
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Chat 1", is_streaming: true }],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    openComposerMenu();
    expect(composerItem("Guardar análisis").disabled).toBe(true);
  });

  it("disables 'Guardar análisis' while a create request is pending", () => {
    useCreateArchiveMock.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: true,
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    openComposerMenu();
    const btn = composerItem("Guardar análisis");
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe("Guardando el análisis…");
  });

  it("opens the dialog prefilled with the session title", () => {
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });
    openComposerMenu();
    const saveItem = composerItem("Guardar análisis");
    expect(saveItem.disabled).toBe(false);

    fireEvent.click(saveItem);

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      (screen.getByLabelText("Nombre del análisis") as HTMLInputElement).value,
    ).toBe("Chat 1");
  });

  it("confirming saves with the session id and trimmed name, then shows the notice", async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 7, name: "Ventas Q3" });
    useCreateArchiveMock.mockReturnValue({ mutateAsync, isPending: false });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openComposerMenu();
    fireEvent.click(composerItem("Guardar análisis"));
    fireEvent.change(screen.getByLabelText("Nombre del análisis"), {
      target: { value: "  Ventas Q3  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        chat_session: "ses-1",
        name: "Ventas Q3",
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByRole("status").textContent).toContain("Análisis guardado.");
    expect(screen.getByText("Ver análisis")).toBeTruthy();
  });

  // Opens the dialog on a non-empty session, confirms, and returns the
  // mutateAsync mock so each test can assert the error copy that surfaces.
  function renderSaveFailure(rejection: unknown) {
    const mutateAsync = vi.fn().mockRejectedValue(rejection);
    useCreateArchiveMock.mockReturnValue({ mutateAsync, isPending: false });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openComposerMenu();
    fireEvent.click(composerItem("Guardar análisis"));
    fireEvent.change(screen.getByLabelText("Nombre del análisis"), {
      target: { value: "algo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    return mutateAsync;
  }

  it("keeps the dialog open and surfaces a mapped 422 error on failure", async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValue(
        new ApiError(422, { detail: { message: "El nombre no puede estar vacío." } }),
      );
    useCreateArchiveMock.mockReturnValue({ mutateAsync, isPending: false });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openComposerMenu();
    fireEvent.click(composerItem("Guardar análisis"));
    fireEvent.change(screen.getByLabelText("Nombre del análisis"), {
      target: { value: "algo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(
      await screen.findByText("El nombre no puede estar vacío."),
    ).toBeTruthy();
    // Failure keeps the dialog open so the user can retry; no success notice.
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("maps a 413 create failure to the max-size message", async () => {
    renderSaveFailure(
      new ApiError(413, { detail: { message: "payload too large" } }),
    );
    expect(
      await screen.findByText(
        "El análisis supera el tamaño máximo permitido (32 MB).",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("maps a 404 create failure to the missing-session message", async () => {
    renderSaveFailure(new ApiError(404, "Chat session not found"));
    expect(await screen.findByText("No se encontró la sesión.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("maps a 422 without detail.message to the generic invalid-name copy", async () => {
    renderSaveFailure(new ApiError(422, { detail: { code: "invalid_name" } }));
    expect(await screen.findByText("El nombre no es válido.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("maps a non-ApiError rejection to the generic retry copy", async () => {
    renderSaveFailure(new Error("network down"));
    expect(
      await screen.findByText("No se pudo guardar el análisis. Inténtalo de nuevo."),
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("clears the success notice when the session changes", async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 7, name: "Ventas" });
    useCreateArchiveMock.mockReturnValue({ mutateAsync, isPending: false });
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Chat 1" },
        { id: "ses-2", title: "Chat 2" },
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    useMessagesMock.mockReturnValue(
      makeMessagesMock({
        messages: [{ id: 1, role: "user", content_text: "pregunta" }],
      }),
    );
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    openComposerMenu();
    fireEvent.click(composerItem("Guardar análisis"));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Análisis guardado.");
    });

    fireEvent.click(screen.getByText("Chat 2"));
    await waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
    });
  });
});

// ── Chat drawer (T2: S6, S7) ────────────────────────────────────────────────

/**
 * Below 1024px the 260px panel is the overlay drawer of the boards. jsdom can
 * assert the drawer contract (open/close, Escape, focus return, aria wiring)
 * and the no-reflow contract at the component level (the conversation stays
 * mounted and is not nested inside the drawer); the media-query geometry is
 * guarded by the real-browser harness.
 */
describe("ChatView chat drawer (S6/S7)", () => {
  function openDrawer(container: HTMLElement) {
    const toggle = screen.getByRole("button", { name: "Chats" });
    fireEvent.click(toggle);
    return {
      toggle,
      drawer: container.querySelector("#d-chats") as HTMLElement,
    };
  }

  it("wires the Chats toggle to the drawer and shows the active title in the header", () => {
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const toggle = screen.getByRole("button", { name: "Chats" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe("d-chats");
    expect(screen.getByRole("heading", { name: "Chat 1" })).toBeTruthy();
    // "Nuevo chat" lives inside the drawer.
    expect(
      within(document.getElementById("d-chats")!).getByRole("button", {
        name: "Nuevo chat",
      }),
    ).toBeTruthy();
  });

  it("opens the drawer, focuses its × and closes with Escape back to the toggle", () => {
    const { container } = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const { toggle, drawer } = openDrawer(container);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(drawer.getAttribute("data-open")).toBe("true");
    const closeButton = drawer.querySelector(
      ".d-chats-close",
    ) as HTMLButtonElement;
    expect(document.activeElement).toBe(closeButton);

    fireEvent.keyDown(closeButton, { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(drawer.getAttribute("data-open")).toBe("false");
    expect(document.activeElement).toBe(toggle);
  });

  // S6/S7: selecting a session navigates; the overlay must close with it, and
  // selecting is not a cancel, so focus does not bounce to the toggle.
  it("closes the drawer when a session is selected, without focusing the toggle", async () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Chat 1" },
        { id: "ses-2", title: "Chat 2" },
      ],
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    const { container } = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const { toggle, drawer } = openDrawer(container);
    expect(drawer.getAttribute("data-open")).toBe("true");

    fireEvent.click(screen.getByRole("link", { name: "Chat 2" }));

    await waitFor(() => {
      expect(drawer.getAttribute("data-open")).toBe("false");
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).not.toBe(toggle);
  });

  // S6: Escape closes the drawer only while focus is inside it. The header
  // toggle sits outside `#d-chats`, so its own Escape must not dismiss it too.
  it("keeps the chat drawer open when Escape fires outside it", () => {
    const { container } = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const { toggle, drawer } = openDrawer(container);
    expect(drawer.getAttribute("data-open")).toBe("true");

    toggle.focus();
    fireEvent.keyDown(toggle, { key: "Escape" });

    expect(drawer.getAttribute("data-open")).toBe("true");
  });

  // S6: with no session open the header has no title, so it must not carry an
  // empty heading; the `Chats` toggle stays the leading control.
  it("does not render an empty chat title heading when no session is open", () => {
    const { container } = renderWithProviders(<ChatView />, {
      route: "/app/chat",
    });

    const header = container.querySelector(".d-chat-head")!;
    expect(header.querySelector("h2")).toBeNull();
    expect(header.querySelector(".d-chats-toggle")).toBeTruthy();
  });

  it("closes the drawer with the scrim and with its × button", () => {
    const { container } = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const toggle = screen.getByRole("button", { name: "Chats" });
    const drawer = container.querySelector("#d-chats") as HTMLElement;

    fireEvent.click(toggle);
    fireEvent.click(container.querySelector(".d-chats-scrim")!);
    expect(drawer.getAttribute("data-open")).toBe("false");

    fireEvent.click(toggle);
    fireEvent.click(drawer.querySelector(".d-chats-close")!);
    expect(drawer.getAttribute("data-open")).toBe("false");
  });

  it("keeps the conversation mounted under the overlay so opening cannot reflow it", () => {
    const { container } = renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    const scroll = screen.getByTestId("chat-scroll");
    openDrawer(container);
    // The same node, still mounted, and not nested inside the drawer: the
    // drawer floats over the conversation instead of replacing it.
    expect(screen.getByTestId("chat-scroll")).toBe(scroll);
    expect(container.querySelector("#d-chats")!.contains(scroll)).toBe(false);
    expect(container.querySelector(".d-chats-scrim")).toBeTruthy();
  });

  it("exposes the active chat's actions from the header ⋯ menu", () => {
    renderWithProviders(<ChatView />, {
      route: "/app/chat/ses-1",
      path: "/app/chat/:sessionId",
    });

    fireEvent.click(screen.getByRole("button", { name: "Opciones del chat" }));
    expect(screen.getByRole("menuitem", { name: "Renombrar" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Eliminar" })).toBeTruthy();
  });

  it("reads the shell's shared drawer value so it can never open with the nav drawer", () => {
    const setOpenDrawer = vi.fn();
    renderWithProviders(
      <ShellDrawerProvider value={{ openDrawer: "nav", setOpenDrawer }}>
        <ChatView />
      </ShellDrawerProvider>,
      { route: "/app/chat/ses-1", path: "/app/chat/:sessionId" },
    );

    const toggle = screen.getByRole("button", { name: "Chats" });
    // The nav drawer owns the shared value, so the chat drawer is closed.
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(setOpenDrawer).toHaveBeenCalledWith("chats");
  });
});
