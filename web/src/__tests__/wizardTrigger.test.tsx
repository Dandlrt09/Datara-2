import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AppShell from "../routes/AppShell";
import { WizardOverlay } from "../components/WizardOverlay";
import { useWizardStore } from "../stores/useWizardStore";
import { useChatStore } from "../stores/useChatStore";
import { useGuidedTourStore } from "../components/GuidedTour";
import { clearWizardFlags } from "../lib/wizardStorage";

// Direction A renders the analysis onboarding as a sheet INSIDE the Chat view,
// not as a shell-level modal. This holder lets the synchronous `vi.mock` factory
// (which cannot reach the test's imports) render the real wiring, assigned right
// after the imports below: the sheet when the store is open, the chat otherwise.
const chatViewMock = vi.hoisted(() => ({
  component: null as null | (() => JSX.Element),
}));
vi.mock("../routes/ChatView", () => ({
  default: () => {
    const Comp = chatViewMock.component;
    return Comp ? <Comp /> : <div>Chat</div>;
  },
}));
vi.mock("../routes/FilesView", () => ({ default: () => <div>Files</div> }));
vi.mock("../routes/SettingsView", () => ({ default: () => <div>Settings</div> }));
vi.mock("../routes/ArchiveList", () => ({ default: () => <div>Archives</div> }));
// `/app/setup` owns the first configuration. It is mocked like the other
// routes so the specs below pin the shell's trigger, not the provider wizard.
vi.mock("../routes/SetupScreen", () => ({ default: () => <div>Setup</div> }));

// `tutorial_seen` is mutable per spec because it is what turns the guided tour
// (F4/T4) on or off. `true` keeps the tour out so the specs below pin the
// wizard itself; `false` is the first-entry case, where the tour owns the
// screen and must keep the wizard down (S4).
const { useMeMock } = vi.hoisted(() => ({ useMeMock: vi.fn() }));
vi.mock("../queries/useAuth", () => ({
  useMe: () => useMeMock(),
  useLogout: () => ({ mutateAsync: vi.fn(), isPending: false }),
  // Present so the module mock keeps GuidedTour importable; never asserted here.
  useMarkTutorialSeen: () => ({ mutate: vi.fn(), isPending: false }),
}));

const { useSessionsMock, useFilesGlobalMock, useSettingsMock } = vi.hoisted(() => ({
  useSessionsMock: vi.fn(),
  useFilesGlobalMock: vi.fn(),
  useSettingsMock: vi.fn(),
}));

vi.mock("../queries/useSessions", () => ({ useSessions: () => useSessionsMock() }));
vi.mock("../queries/useFiles", () => ({
  useFilesGlobal: () => useFilesGlobalMock(),
  // The sheet reads the profile for its rail card / step-4 summary; these
  // shell specs never upload, so an empty query keeps it inert.
  useProfile: () => ({ data: null, isLoading: false, isError: false }),
}));
// The shell reads the same cached `["settings"]` query to decide whether a
// provider and a model are configured (S4). An unmocked query would always be
// unconfigured, which would make the "no provider" spec pass for the wrong
// reason and every suppression spec trivially true.
vi.mock("../queries/useSettings", () => ({
  useSettings: () => useSettingsMock(),
  useUpdateSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../lib/useSessionEvents", () => ({ useSessionEvents: () => {} }));

// Provider + model stored: the auto-open precondition the fresh-user specs
// start from.
/**
 * The Chat-view stand-in: the real shell mounts the sheet here while the store
 * says the onboarding is open. It keeps these shell specs able to observe and
 * dismiss the flow without importing the full ChatView.
 */
function MockChatView() {
  const open = useWizardStore((s) => s.open);
  return open ? <WizardOverlay /> : <div>Chat</div>;
}

chatViewMock.component = MockChatView;

const CONFIGURED_SETTINGS = {
  data: {
    user_id: 1,
    has_api_key: true,
    provider_type: "openrouter" as const,
    default_model: "openai/gpt-4o-mini",
  },
  isLoading: false,
  error: null,
};

const EMPTY_FILES = {
  data: [],
  isLoading: false,
  isSuccess: true,
  isError: false,
  hasMore: false,
  loadMore: vi.fn(),
  isLoadingMore: false,
};

// Helper — accepts an optional pre-built QueryClient so a test can register
// mutations (e.g. an in-flight ["createSession"]) BEFORE AppShell mounts, which
// is the literal spec precondition "trigger conditions appear met while a
// session creation is in flight". `path` picks the route the shell mounts on.
const renderAppShell = (prebuiltClient?: QueryClient, path = "/app/chat") => {
  const queryClient = prebuiltClient ?? new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/app/*" element={<AppShell />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );

  return { ...result, queryClient };
};

const makeQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

/**
 * Register a still-pending mutation under the shared ["createSession"] key so
 * AppShell's `useIsMutating` can observe it, mirroring a view (e.g. FilesView)
 * that started the session creation from its own hook instance.
 */
function startPendingCreateSession(queryClient: QueryClient) {
  let settle: () => void = () => {};
  const mutation = queryClient.getMutationCache().build(queryClient, {
    mutationKey: ["createSession"],
    mutationFn: () =>
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
  });
  void mutation.execute(undefined);
  return { settle };
}

describe("AppShell first-run wizard auto-open (S4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearWizardFlags();
    useWizardStore.setState({ open: false, engaged: false, manual: false, dismissed: false });
    useChatStore.setState({ isStreaming: false });
    // The tour store is a singleton too: a spec that closed the first-entry
    // offer must not silence the next one (and vice versa).
    useGuidedTourStore.setState({ open: false, firstEntryClosed: false });
    useMeMock.mockReturnValue({
      data: { id: 1, email: "test@test.com", tutorial_seen: true },
      isLoading: false,
      error: null,
    });
    useSettingsMock.mockReturnValue(CONFIGURED_SETTINGS);
    useSessionsMock.mockReturnValue({ data: [], isLoading: false, isSuccess: true, isError: false });
    useFilesGlobalMock.mockReturnValue(EMPTY_FILES);
  });

  afterEach(() => cleanup());

  // The sheet is a labeled region, not a dialog (S14): these specs pin whether
  // the flow is on the empty chat, not the old modal chrome.
  const expectWizardVisible = async (visible: boolean) => {
    const expectation = visible ? "toBeTruthy" : "toBeNull";
    const query = visible ? "getByRole" : "queryByRole";
    await waitFor(() =>
      expect(screen[query]("region", { name: "Análisis nuevo" }))[expectation](),
    );
  };

  it("auto-opens for a fresh configured user with no sessions and no files", async () => {
    renderAppShell();
    await expectWizardVisible(true);
  });

  it("does not auto-open when NO provider is configured", async () => {
    useSettingsMock.mockReturnValue({
      data: { user_id: 1, has_api_key: false, provider_type: null, default_model: null },
      isLoading: false,
      error: null,
    });
    renderAppShell();
    await expectWizardVisible(false);
  });

  it("does not auto-open while the first-entry tour owns the screen", async () => {
    // Provider and model ARE configured, so the only thing suppressing the
    // wizard here is the tour's first-entry ownership (S4 ordering). If the
    // ordering clause were missing, this spec would open both overlays at once.
    useMeMock.mockReturnValue({
      data: { id: 1, email: "test@test.com", tutorial_seen: false },
      isLoading: false,
      error: null,
    });
    renderAppShell();
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /recorrido guiado/i })).toBeTruthy(),
    );
    await expectWizardVisible(false);
  });

  it("does not auto-open while /app/setup owns the screen (D30)", async () => {
    // The provider wizard and the analysis onboarding must never be on screen
    // at once: configuration comes first, the hand-off comes after it.
    renderAppShell(undefined, "/app/setup");
    await waitFor(() => expect(screen.getByText("Setup")).toBeTruthy());
    await expectWizardVisible(false);
  });

  it("closes an un-engaged wizard that was open when /app/setup mounts (D30)", async () => {
    // Every other precondition holds here, so only the setup route keeps the
    // trigger down: without it the un-engaged wizard stays open over the flow.
    useWizardStore.setState({ open: true, engaged: false, manual: false });
    renderAppShell(undefined, "/app/setup");
    await waitFor(() => expect(screen.getByText("Setup")).toBeTruthy());
    await expectWizardVisible(false);
  });

  it("does not auto-open with 1+ sessions", async () => {
    useSessionsMock.mockReturnValue({ data: [{ id: "ses-1", title: "Test" }], isLoading: false, isSuccess: true });
    renderAppShell();
    await expectWizardVisible(false);
  });

  it("does not auto-open with 1+ files", async () => {
    useFilesGlobalMock.mockReturnValue({ data: [{ id: 1, filename: "test.csv", format: "csv", size_bytes: 1024 }], isLoading: false, isSuccess: true, hasMore: false, loadMore: vi.fn(), isLoadingMore: false });
    renderAppShell();
    await expectWizardVisible(false);
  });

  it("does not auto-open while sessions loading", () => {
    useSessionsMock.mockReturnValue({ data: undefined, isLoading: true, isSuccess: false });
    renderAppShell();
    expect(screen.queryByRole("region", { name: "Análisis nuevo" })).toBeNull();
  });

  it("does not auto-open while files loading", () => {
    useFilesGlobalMock.mockReturnValue({ data: undefined, isLoading: true, isSuccess: false, hasMore: false, loadMore: vi.fn(), isLoadingMore: false });
    renderAppShell();
    expect(screen.queryByRole("region", { name: "Análisis nuevo" })).toBeNull();
  });

  it("does not auto-open while streaming", async () => {
    useChatStore.setState({ isStreaming: true });
    renderAppShell();
    await expectWizardVisible(false);
  });

  it("does not auto-open while a session creation is in flight, and stays closed once the session lands", async () => {
    // Register the pending mutation on the shared cache BEFORE AppShell mounts,
    // so the very first render already sees an in-flight session creation. This
    // is the literal spec precondition: trigger conditions appear met (resolved
    // empty caches) WHILE a session creation is in flight.
    const queryClient = makeQueryClient();
    const { settle } = startPendingCreateSession(queryClient);
    await waitFor(() =>
      expect(queryClient.isMutating({ mutationKey: ["createSession"] })).toBe(1),
    );

    renderAppShell(queryClient);

    // The mutation is globally visible under ["createSession"] even though it was
    // not started by AppShell's own hook instance (react-query v5 state is per-instance).
    expect(queryClient.isMutating({ mutationKey: ["createSession"] })).toBe(1);
    // Resolved-empty caches would normally trigger the auto-open on mount; the
    // pending session creation must suppress it for the whole flight window.
    await expectWizardVisible(false);

    // Simulate the created session landing in the cache, then settle the mutation.
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-new", title: "New session" }],
      isLoading: false,
      isSuccess: true,
      isError: false,
    });
    await act(async () => {
      settle();
      await Promise.resolve();
    });

    // The session is present, so the wizard stays closed after the settle.
    await expectWizardVisible(false);
  });

  it("opens through the manual path even when the auto-open conditions do not hold", async () => {
    // Sessions are present, so nothing opens on its own; the manual store entry
    // is still a valid way in.
    useSessionsMock.mockReturnValue({ data: [{ id: "ses-1", title: "Existing" }], isLoading: false, isSuccess: true });
    renderAppShell();
    await expectWizardVisible(false);

    act(() => {
      useWizardStore.getState().openWizard(true);
    });
    await expectWizardVisible(true);
  });

  it("does not auto-close an engaged wizard when sessions appear", async () => {
    useWizardStore.setState({ open: true, engaged: true });
    useSessionsMock.mockReturnValue({ data: [{ id: "ses-1", title: "New" }], isLoading: false, isSuccess: true });

    renderAppShell();
    await expectWizardVisible(true);
  });

  it("stays open when manual despite sessions", async () => {
    useWizardStore.setState({ open: true, manual: true });
    useSessionsMock.mockReturnValue({ data: [{ id: "ses-1", title: "Existing" }], isLoading: false, isSuccess: true });

    renderAppShell();
    await expectWizardVisible(true);
  });

  it("persists skipped state and refuses to reopen by itself", async () => {
    renderAppShell();
    act(() => {
      useWizardStore.getState().openWizard(true);
    });
    await expectWizardVisible(true);

    fireEvent.click(screen.getByRole("button", { name: "Omitir" }));
    await expectWizardVisible(false);

    // An automatic open (no `manual` flag) is still latched off by the stored
    // skip, which is what keeps the wizard down on the next boot.
    act(() => {
      useWizardStore.getState().openWizard();
    });
    await expectWizardVisible(false);

    cleanup();
    renderAppShell();
    await expectWizardVisible(false);
  });

  it("reopens manually after skip (spec: reopen regardless of persisted flags)", async () => {
    renderAppShell();
    act(() => {
      useWizardStore.getState().openWizard(true);
    });
    await expectWizardVisible(true);

    fireEvent.click(screen.getByRole("button", { name: "Omitir" }));
    await expectWizardVisible(false);

    // The manual reopen path is intact, so a restored entry point still works.
    act(() => {
      useWizardStore.getState().openWizard(true);
    });
    await expectWizardVisible(true);
  });

  it("hides when previously completed", async () => {
    useWizardStore.setState({ dismissed: true });
    renderAppShell();
    await expectWizardVisible(false);
  });
});
