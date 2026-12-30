import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import FilesView from "../routes/FilesView";
import { ApiError } from "../lib/api";

const { useFilesMock, useFilesGlobalMock, useFileGroupsMock, useSessionsMock, useUploadFileMock, useDeleteFileMock, useCreateSessionMock, useFileSheetsMock, useSelectFileSheetMock, useProfileMock, useRenameFileMock, useSettingsMock } =
  vi.hoisted(() => ({
    useFilesMock: vi.fn(),
    useFilesGlobalMock: vi.fn(),
    useFileGroupsMock: vi.fn(),
    useSessionsMock: vi.fn(),
    useUploadFileMock: vi.fn(),
    useDeleteFileMock: vi.fn(),
    useCreateSessionMock: vi.fn(),
    useFileSheetsMock: vi.fn(),
    useSelectFileSheetMock: vi.fn(),
    useProfileMock: vi.fn(),
    useRenameFileMock: vi.fn(),
    useSettingsMock: vi.fn(),
  }));

// The Size cell measures against the per-file limit the server resolves, so the
// row reads `["settings"]`. Stubbed here: the query's own behavior is covered
// in settings.test.tsx.
vi.mock("../queries/useSettings", () => ({
  useSettings: () => useSettingsMock(),
}));

vi.mock("../queries/useFiles", () => ({
  useFiles: (sessionId: string | null, enabled?: boolean) =>
    useFilesMock(sessionId, enabled),
  // The grouped view's header source (GET /api/files/groups).
  useFileGroups: () => useFileGroupsMock(),
  useFilesGlobal: () => useFilesGlobalMock(),
  useUploadFile: () => useUploadFileMock(),
  useDeleteFile: () => useDeleteFileMock(),
  useProfile: () => useProfileMock(),
  useFileSheets: () => useFileSheetsMock(),
  useSelectFileSheet: () => useSelectFileSheetMock(),
  useRenameFile: () => useRenameFileMock(),
}));

vi.mock("../queries/useSessions", () => ({
  useSessions: () => useSessionsMock(),
  useCreateSession: () => useCreateSessionMock(),
}));

// Each row renders the per-file privacy selector, which reads the session
// privacy query and the file mutation. Stub both so the row renders without a
// network call; the selector's own behavior is covered in privacy.test.tsx.
vi.mock("../queries/usePrivacy", () => ({
  useSessionPrivacy: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
  }),
  useUpdateFilePrivacy: () => ({ mutate: vi.fn(), isPending: false }),
}));

/** Shape returned by both paged file hooks (`useFiles` / `useFilesGlobal`). */
function listResult(overrides: Record<string, unknown> = {}) {
  return {
    data: [],
    isLoading: false,
    isPending: false,
    isFetching: false,
    fetchStatus: "idle" as const,
    isSuccess: true,
    error: null,
    refetch: vi.fn(),
    hasMore: false,
    isLoadingMore: false,
    loadMore: vi.fn(),
    ...overrides,
  };
}

/** Shape returned by `useFileGroups` (the grouped header source). */
function groupsResult(overrides: Record<string, unknown> = {}) {
  return {
    data: [],
    isPending: false,
    isFetching: false,
    fetchStatus: "idle" as const,
    isSuccess: true,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  };
}

/** One group header matching the backend `FileGroup` shape. */
function groupOf(
  session_id: string,
  session_title: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    session_id,
    session_title,
    updated_at: "2024-01-01T00:00:00Z",
    file_count: 1,
    ...overrides,
  };
}

/** The rendered group header buttons, in DOM order. */
function groupHeads(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    container.querySelectorAll(".d-files-group-head"),
  ) as HTMLButtonElement[];
}

/** Opens the row's ⋮ menu, addressed by the file it belongs to. */
function openRowMenu(filename: string) {
  fireEvent.click(
    screen.getByRole("button", { name: `Más opciones de ${filename}` }),
  );
}

/** The named item of the currently open row menu (`menuitem`, not `button`). */
function menuItem(name: string): HTMLButtonElement {
  return screen.getByRole("menuitem", { name }) as HTMLButtonElement;
}

// The per-session endpoint returns `FileResponse` (no session metadata).
const sessionFile = {
  id: 42,
  filename: "sales.csv",
  format: "csv",
  row_count: 10,
  size_bytes: 2048,
  created_at: "2024-01-01",
  has_profile: true,
};

describe("FilesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: one session with one group.
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Session 1" }],
      isLoading: false,
    });
    // Default: one group, most recent, expanded by default.
    useFileGroupsMock.mockReturnValue(
      groupsResult({ data: [groupOf("ses-1", "Session 1")] }),
    );
    // Default: the per-group list resolved and empty.
    useFilesMock.mockReturnValue(listResult());
    useFilesGlobalMock.mockReturnValue(listResult());
    // Default: the limit was not read, so the bar draws its unknown state.
    useSettingsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    });
    useUploadFileMock.mockReturnValue({
      mutate: vi.fn(),
      isError: false,
      isPending: false,
    });
    useDeleteFileMock.mockReturnValue({
      mutate: vi.fn(),
      isError: false,
      isPending: false,
    });
    useCreateSessionMock.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      isError: false,
    });
    useFileSheetsMock.mockReturnValue({ data: undefined, isLoading: false });
    useProfileMock.mockReturnValue({ data: undefined, isLoading: false });
    useSelectFileSheetMock.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
    });
    useRenameFileMock.mockReturnValue({
      mutate: vi.fn(),
      reset: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
  });

  it("renders the heading", () => {
    renderWithProviders(<FilesView />);
    expect(screen.getByText("Archivos")).toBeTruthy();
  });

  // Case 1 -- groups ordered by recent activity, only the most recent expanded,
  // and the header toggles aria-expanded on click.
  it("renders groups by recent activity with only the most recent expanded", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-2", title: "Beta" },
        { id: "ses-1", title: "Alpha" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [
          groupOf("ses-2", "Beta", { updated_at: "2024-01-02T00:00:00Z" }),
          groupOf("ses-1", "Alpha", { updated_at: "2024-01-01T00:00:00Z" }),
        ],
      }),
    );
    const { container } = renderWithProviders(<FilesView />);

    const heads = groupHeads(container);
    expect(heads).toHaveLength(2);
    expect(heads[0].getAttribute("aria-label")).toContain("Beta");
    expect(heads[1].getAttribute("aria-label")).toContain("Alpha");
    // Only the most recent group starts expanded.
    expect(heads[0].getAttribute("aria-expanded")).toBe("true");
    expect(heads[1].getAttribute("aria-expanded")).toBe("false");

    // The header is a real button that flips its state.
    fireEvent.click(heads[1]);
    expect(heads[1].getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(heads[1]);
    expect(heads[1].getAttribute("aria-expanded")).toBe("false");
  });

  // S10 -- only the EXPANDED group opts its files hook in; a collapsed group
  // renders with the gate off, so mounting does not fan out one request per
  // session. The default-expanded (most recent) group is the only one on.
  it("gates the per-session files hook on each group's expanded state", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-2", title: "Beta" },
        { id: "ses-1", title: "Alpha" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [
          groupOf("ses-2", "Beta", { updated_at: "2024-01-02T00:00:00Z" }),
          groupOf("ses-1", "Alpha", { updated_at: "2024-01-01T00:00:00Z" }),
        ],
      }),
    );
    renderWithProviders(<FilesView />);

    const lastCallFor = (id: string) => {
      const calls = useFilesMock.mock.calls.filter(([sid]) => sid === id);
      return calls[calls.length - 1];
    };
    // Most recent (Beta) is expanded by default; Alpha stays collapsed.
    expect(lastCallFor("ses-2")?.[1]).toBe(true);
    expect(lastCallFor("ses-1")?.[1]).toBe(false);

    // Expanding Alpha opts its hook in.
    fireEvent.click(screen.getByRole("button", { name: /Alpha/ }));
    expect(lastCallFor("ses-1")?.[1]).toBe(true);
  });

  // S10 -- the header is honest without loading anything (the exact
  // file_count from the groups endpoint) and the expanded body carries its own
  // loading state instead of the whole screen's.
  it("keeps the exact file_count in the header while the group loads its own files", () => {
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Session 1" }],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [groupOf("ses-1", "Session 1", { file_count: 12 })],
      }),
    );
    useFilesMock.mockReturnValue(
      listResult({
        data: undefined,
        isLoading: true,
        isPending: true,
        isSuccess: false,
      }),
    );
    renderWithProviders(<FilesView />);

    const head = screen.getByRole("button", { name: /Session 1/ });
    expect(head.getAttribute("aria-label")).toBe("Session 1, 12 archivos");
    expect(head.textContent).toContain("12 archivos");
    // The count is exact, so nothing invented is appended while loading.
    expect(screen.queryByText("· puede haber más")).toBeNull();
    // The expanded body shows its own loading state.
    expect(
      screen.getByText("Cargando los archivos de la sesión…"),
    ).toBeTruthy();
  });

  // Case 2 -- Ocultar todo is enabled only with an expanded group and closes everything.
  it("enables Ocultar todo only with an expanded group and collapses everything", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-2", title: "Beta" },
        { id: "ses-1", title: "Alpha" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [groupOf("ses-2", "Beta"), groupOf("ses-1", "Alpha")],
      }),
    );
    const { container } = renderWithProviders(<FilesView />);
    const heads = groupHeads(container);

    const collapseAll = () =>
      screen.getByRole("button", { name: "Ocultar todo" }) as HTMLButtonElement;

    // The most recent group is expanded by default.
    expect(collapseAll().disabled).toBe(false);

    // Collapsing the only expanded group disables the control.
    fireEvent.click(heads[0]);
    expect(collapseAll().disabled).toBe(true);

    // Expanding any group enables it again.
    fireEvent.click(heads[1]);
    expect(collapseAll().disabled).toBe(false);

    // It closes every group.
    fireEvent.click(collapseAll());
    expect(heads[0].getAttribute("aria-expanded")).toBe("false");
    expect(heads[1].getAttribute("aria-expanded")).toBe("false");
    expect(collapseAll().disabled).toBe(true);
  });

  // S8 (regression) -- the session filter is a native dropdown: `Todas` first
  // and selected by default, then one option per session. It is not the
  // search field the first grouped release shipped.
  it("renders the session filter as a select with Todas first and one option per session", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-2", title: "Beta" },
        { id: "ses-1", title: "Alpha" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [groupOf("ses-2", "Beta"), groupOf("ses-1", "Alpha")],
      }),
    );
    renderWithProviders(<FilesView />);

    const select = screen.getByLabelText(/Ver sesión/) as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("");
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Todas",
      "Beta",
      "Alpha",
    ]);
  });

  // S8 -- choosing a session restricts the list to that group, already
  // expanded and with no `Ocultar todo`; `Todas` restores every group with
  // only the most recent expanded.
  it("shows only the chosen session expanded and hides Ocultar todo", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-2", title: "Beta" },
        { id: "ses-1", title: "Alpha" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [
          groupOf("ses-2", "Beta", { updated_at: "2024-01-02T00:00:00Z" }),
          groupOf("ses-1", "Alpha", { updated_at: "2024-01-01T00:00:00Z" }),
        ],
      }),
    );
    const { container } = renderWithProviders(<FilesView />);

    const select = screen.getByLabelText(/Ver sesión/) as HTMLSelectElement;
    expect(groupHeads(container)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Ocultar todo" })).toBeTruthy();

    // The OLDER session is the one chosen; its group is shown, forced open.
    fireEvent.change(select, { target: { value: "ses-1" } });
    const chosen = groupHeads(container);
    expect(chosen).toHaveLength(1);
    expect(chosen[0].getAttribute("aria-label")).toContain("Alpha");
    expect(chosen[0].getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByRole("button", { name: "Ocultar todo" })).toBeNull();

    // `Todas` brings every group back, only the most recent one open.
    fireEvent.change(select, { target: { value: "" } });
    const restored = groupHeads(container);
    expect(restored).toHaveLength(2);
    expect(restored[0].getAttribute("aria-label")).toContain("Beta");
    expect(restored[0].getAttribute("aria-expanded")).toBe("true");
    expect(restored[1].getAttribute("aria-expanded")).toBe("false");
  });

  // P2 (regression) -- the destination select sits inside the dropzone, whose
  // root opens the file picker on ANY click that bubbles to it. Interacting
  // with the destination must never open the picker; a click anywhere else in
  // the dropzone still must.
  it("keeps the destination select from opening the file picker", () => {
    const clickSpy = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => {});
    try {
      useSessionsMock.mockReturnValue({
        data: [
          { id: "ses-2", title: "Newer" },
          { id: "ses-1", title: "Older" },
        ],
        isLoading: false,
      });
      const { container } = renderWithProviders(<FilesView />);

      const dest = screen.getByRole("combobox", { name: "Subir a" });
      // It really lives inside the dropzone, so the click reaches the root.
      const dropzone = container.querySelector(".d-dropzone") as HTMLElement;
      expect(dropzone.contains(dest)).toBe(true);

      fireEvent.click(dest);
      expect(clickSpy).not.toHaveBeenCalled();

      // Keyboard activation (Enter/Space) on the select must not bubble into
      // the root handler either.
      fireEvent.keyDown(dest, { key: "Enter", code: "Enter" });
      expect(clickSpy).not.toHaveBeenCalled();

      // A click elsewhere in the dropzone still opens the picker.
      fireEvent.click(screen.getByText(/Arrastra y suelta/));
      expect(clickSpy).toHaveBeenCalledTimes(1);
    } finally {
      clickSpy.mockRestore();
    }
  });

  // Case 4 -- a group with hasMore says "puede haber más" and paginates alone.
  it("shows puede haber más per group and paginates only that group", () => {
    const loadMoreAlpha = vi.fn();
    const loadMoreBeta = vi.fn();
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Alpha" },
        { id: "ses-2", title: "Beta" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [
          groupOf("ses-1", "Alpha", { file_count: 1 }),
          groupOf("ses-2", "Beta", { file_count: 1 }),
        ],
      }),
    );
    useFilesMock.mockImplementation((id: string | null) =>
      id === "ses-2"
        ? listResult({
            data: [{ ...sessionFile, id: 2, filename: "b1.csv" }],
            hasMore: true,
            loadMore: loadMoreBeta,
          })
        : listResult({
            data: [{ ...sessionFile, id: 1, filename: "a1.csv" }],
            hasMore: true,
            loadMore: loadMoreAlpha,
          }),
    );
    renderWithProviders(<FilesView />);

    // Only the expanded group advertises more: a collapsed group is quiet.
    expect(screen.getAllByText("· puede haber más")).toHaveLength(1);

    // Expand Beta so both groups expose a Cargar más button and their note.
    fireEvent.click(screen.getByRole("button", { name: /Beta/ }));
    expect(screen.getAllByText("· puede haber más")).toHaveLength(2);

    const alphaRegion = document.getElementById("files-group-ses-1");
    expect(alphaRegion).toBeTruthy();
    fireEvent.click(
      within(alphaRegion as HTMLElement).getByRole("button", {
        name: "Cargar más",
      }),
    );

    expect(loadMoreAlpha).toHaveBeenCalledTimes(1);
    expect(loadMoreBeta).not.toHaveBeenCalled();
  });

  // Case 5 -- the upload destination lives in the dropzone and defaults to the
  // most recent session.
  it("puts Subir a inside the dropzone and defaults to the most recent session", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-2", title: "Newer" },
        { id: "ses-1", title: "Older" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({ data: [groupOf("ses-2", "Newer")] }),
    );
    const { container } = renderWithProviders(<FilesView />);

    const select = screen.getByRole("combobox", {
      name: "Subir a",
    }) as HTMLSelectElement;
    expect(select.value).toBe("ses-2");
    const dropzone = container.querySelector(".d-dropzone") as HTMLElement;
    expect(dropzone.contains(select)).toBe(true);
  });

  // Case 6a -- zero sessions: no tool row, no Subir a, no table, CTA only.
  it("renders the zero-session empty state without the tool row", () => {
    useSessionsMock.mockReturnValue({ data: [], isLoading: false });
    useFileGroupsMock.mockReturnValue(groupsResult({ data: [] }));
    renderWithProviders(<FilesView />);

    expect(screen.getByRole("button", { name: "Crear un chat" })).toBeTruthy();
    expect(screen.getByText("Crea un chat para subir archivos")).toBeTruthy();
    // The old top bar (radios) is gone entirely, not just renamed.
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByLabelText(/Ver sesión/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Subir a" })).toBeNull();
    expect(screen.queryByLabelText(/Subir a la sesión/)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cargar más" })).toBeNull();
    expect(screen.queryByText("Todavía no hay archivos.")).toBeNull();
  });

  // Case 6b -- one session, zero files: the tool row and dropzone return, the
  // list shows the existing empty copy.
  it("renders the single-session zero-files empty state with the tool row", () => {
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Session 1" }],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(groupsResult({ data: [] }));
    renderWithProviders(<FilesView />);

    expect(screen.getByLabelText(/Ver sesión/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ocultar todo" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Subir a" })).toBeTruthy();
    expect(screen.getByText("Todavía no hay archivos.")).toBeTruthy();
    expect(screen.getByText("Sube un archivo para empezar a analizarlo.")).toBeTruthy();
  });

  it("changing the upload destination selects another session", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-2", title: "Newer" },
        { id: "ses-1", title: "Older" },
      ],
      isLoading: false,
    });
    renderWithProviders(<FilesView />);

    const select = screen.getByRole("combobox", {
      name: "Subir a",
    }) as HTMLSelectElement;
    expect(select.value).toBe("ses-2");

    fireEvent.change(select, { target: { value: "ses-1" } });
    expect(select.value).toBe("ses-1");
  });

  it("shows the offline notice instead of the empty state when the groups read is paused (T10)", () => {
    // A paused (offline) query is pending, not fetching and not failed, so the
    // empty gate must not fall through to the empty copy.
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: undefined,
        isPending: true,
        isFetching: false,
        fetchStatus: "paused",
      }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByText("Todavía no hay archivos.")).toBeNull();
  });

  it("renders no list empty state when there are no sessions", () => {
    useSessionsMock.mockReturnValue({ data: [], isLoading: false });
    useFileGroupsMock.mockReturnValue(groupsResult({ data: [] }));
    renderWithProviders(<FilesView />);

    expect(screen.queryByText("Todavía no hay archivos.")).toBeNull();
  });

  it("shows the groups error and retries the read", () => {
    const refetch = vi.fn();
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        // A failed FIRST read: nothing ever resolved, so there is no data.
        data: undefined,
        error: new Error("Groups failed"),
        refetch,
      }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByText("Groups failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the cached group headers with the 'sin actualizar' marker when a revalidation fails (T7)", () => {
    const refetch = vi.fn();
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [groupOf("ses-1", "Session 1")],
        error: new Error("Groups failed"),
        refetch,
      }),
    );
    renderWithProviders(<FilesView />);

    // Cached headers stay on screen; only a failed FIRST read is an error card.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
    expect(screen.getByRole("button", { name: /Session 1/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("marks a cached EMPTY result as not up to date instead of a failed read (T7)", () => {
    // D11 names this case: the screen already resolved EMPTY, so the failed
    // revalidation must not read as "the read failed".
    useFileGroupsMock.mockReturnValue(
      groupsResult({ data: [], error: new Error("Groups failed") }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByText("Todavía no hay archivos.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
    expect(screen.queryByText("Groups failed")).toBeNull();
  });

  it("does not crash while the groups list is still loading", () => {
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: undefined,
        isLoading: true,
        isPending: true,
        isFetching: true,
        fetchStatus: "fetching",
      }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByRole("status").textContent).toBe("Cargando archivos…");
  });

  it("shows the groups error and retry (R-ErrorUI-1)", () => {
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: undefined,
        error: new Error("Failed to load files"),
      }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByText("Failed to load files")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("shows upload error inline (R-ErrorUI-2)", () => {
    useUploadFileMock.mockReturnValue({
      mutate: vi.fn(),
      isError: true,
      isPending: false,
      error: new Error("Invalid file format"),
    });
    renderWithProviders(<FilesView />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText(/No se pudo subir/i)).toBeTruthy();
  });

  it("shows the cancel button while upload is pending", () => {
    useUploadFileMock.mockReturnValue({
      mutate: vi.fn(),
      isError: false,
      isPending: true,
    });
    renderWithProviders(<FilesView />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("Cancelar")).toBeTruthy();
  });

  it("shows the cancelled copy instead of failure when aborted", () => {
    const abortError = new Error("The operation was aborted.");
    abortError.name = "AbortError";
    useUploadFileMock.mockReturnValue({
      mutate: vi.fn(),
      isError: true,
      isPending: false,
      error: abortError,
    });
    renderWithProviders(<FilesView />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Se canceló la subida.")).toBeTruthy();
    expect(screen.queryByText(/No se pudo subir/i)).toBeNull();
  });

  it("__all__ regression: all endpoints reject → error + retry visible (R-TestWall-2)", () => {
    // Both the groups list and sessions fail; the groups error surfaces (the
    // sessions read has no error surface here).
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: undefined,
        error: new Error("Failed to load files"),
      }),
    );
    useSessionsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Failed to load sessions"),
      refetch: vi.fn(),
    });
    renderWithProviders(<FilesView />);

    // Must render error, never blank
    expect(screen.getByText("Failed to load files")).toBeTruthy(); // from ErrorCard message
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("when 0 sessions, shows the create-chat button and no dead-end text", () => {
    useSessionsMock.mockReturnValue({
      data: [],
      isLoading: false,
    });

    renderWithProviders(<FilesView />);

    // Should show the create session button
    expect(screen.getByText("Crear un chat")).toBeTruthy();
    // Should NOT show the old dead-end text
    expect(screen.queryByText("Create a chat session before uploading files")).toBeNull();
    // Should show helper text
    expect(screen.getByText("Crea un chat para subir archivos")).toBeTruthy();
  });

  it("shows error when session creation fails", () => {
    useSessionsMock.mockReturnValue({
      data: [],
      isLoading: false,
    });

    const errorMessage = "Network error";
    useCreateSessionMock.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      isError: true,
      error: new Error(errorMessage),
    });

    renderWithProviders(<FilesView />);

    expect(screen.getByText(`No se pudo crear el chat: ${errorMessage}`)).toBeTruthy();
  });

  it("shows the creating-chat label while session creation is pending", () => {
    useSessionsMock.mockReturnValue({
      data: [],
      isLoading: false,
    });

    useCreateSessionMock.mockReturnValue({
      mutate: vi.fn(),
      isPending: true,
      isError: false,
    });

    renderWithProviders(<FilesView />);

    expect(screen.getByText("Creando chat…")).toBeTruthy();
    // The button should be disabled
    const button = screen.getByRole("button", { name: /Creando chat…/ }) as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button.disabled).toBe(true);
  });

  it("renders a 'Sin perfil' badge when a file has no profile", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 1,
            filename: "broken.xlsx",
            format: "xlsx",
            size_bytes: 1024,
            created_at: "2024-01-01",
            has_profile: false,
          },
        ],
      }),
    );
    renderWithProviders(<FilesView />);
    expect(screen.getByText("Sin perfil")).toBeTruthy();
  });

  it("renders the tabular profile when useProfile returns a profile", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 9,
            filename: "sales.csv",
            format: "csv",
            size_bytes: 1024,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );
    useProfileMock.mockReturnValue({
      data: {
        file_id: 9,
        schema: { columns: [{ name: "amount", dtype: "int64" }] },
        stats: { amount: { null_count: 0, unique_count: 2, min: 1, max: 9 } },
        sample: [],
        generated_at: "2024-01-01T00:00:00Z",
      },
      isLoading: false,
    });

    renderWithProviders(<FilesView />);

    // The profile panel is no longer a collapsed `<details>`: it renders only
    // after the row menu's `Perfil` item opens it.
    openRowMenu("sales.csv");
    fireEvent.click(menuItem("Perfil"));

    expect(screen.getByRole("columnheader", { name: "Tipo" })).toBeTruthy();
    expect(screen.getByText("amount")).toBeTruthy();
  });

  it("shows the sheet warning for a multi-sheet xlsx row", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 7,
            filename: "book.xlsx",
            format: "xlsx",
            size_bytes: 2048,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );
    useFileSheetsMock.mockReturnValue({
      data: { sheets: ["Data", "Meta"], default_sheet: "Data" },
      isLoading: false,
    });

    renderWithProviders(<FilesView />);
    // The sheet list is lazy: nothing fetched/shown until the row is opened.
    expect(screen.queryByText(/Este libro tiene/)).toBeNull();

    openRowMenu("book.xlsx");
    fireEvent.click(menuItem("Hojas"));

    expect(screen.getByText("Este libro tiene 2 hojas")).toBeTruthy();
  });

  it("does not show the sheet warning for a single-sheet xlsx row", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 8,
            filename: "one.xlsx",
            format: "xlsx",
            size_bytes: 1024,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );
    useFileSheetsMock.mockReturnValue({
      data: { sheets: ["Only"], default_sheet: "Only" },
      isLoading: false,
    });

    renderWithProviders(<FilesView />);
    openRowMenu("one.xlsx");
    fireEvent.click(menuItem("Hojas"));

    expect(screen.queryByText(/Este libro tiene/)).toBeNull();
  });

  it("clicking Delete opens the confirmation dialog and sends no request", () => {
    const mutate = vi.fn();
    useDeleteFileMock.mockReturnValue({ mutate, isError: false, isPending: false });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText('¿Eliminar "sales.csv"? Esta acción no se puede deshacer.')).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("confirming the dialog deletes the file with its id", () => {
    const mutate = vi.fn();
    useDeleteFileMock.mockReturnValue({ mutate, isError: false, isPending: false });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar archivo" }));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith(42);
  });

  it("cancelling the dialog sends no request", () => {
    const mutate = vi.fn();
    useDeleteFileMock.mockReturnValue({ mutate, isError: false, isPending: false });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("disables the row delete trigger while a delete is pending", () => {
    useDeleteFileMock.mockReturnValue({ mutate: vi.fn(), isError: false, isPending: true });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);

    const button = screen.getByRole("button", { name: "Eliminar" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("renders a file input whose accept list excludes .tab (F6)", () => {
    const { container } = renderWithProviders(<FilesView />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement | null;

    expect(input).toBeTruthy();
    const accept = input?.getAttribute("accept") ?? "";
    expect(accept).not.toContain(".tab");
    expect(accept).toContain(".tsv");
  });

  it("shows Cargar más inside an expanded group and calls that group's loadMore", () => {
    const loadMore = vi.fn();
    useFilesMock.mockReturnValue(
      listResult({ data: [sessionFile], hasMore: true, loadMore }),
    );

    renderWithProviders(<FilesView />);
    const button = screen.getByRole("button", { name: "Cargar más" });

    fireEvent.click(button);
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  it("hides Cargar más when the group has no more pages", () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    expect(screen.queryByRole("button", { name: "Cargar más" })).toBeNull();
  });

  it("disables the button and shows 'Cargando…' while loading more", () => {
    useFilesMock.mockReturnValue(
      listResult({ data: [sessionFile], hasMore: true, isLoadingMore: true }),
    );

    renderWithProviders(<FilesView />);
    const button = screen.getByRole("button", { name: "Cargando…" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("renders a 'Descargar' link per row pointing at the download endpoint", () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    const link = screen.getByRole("link", { name: "Descargar" }) as HTMLAnchorElement;

    expect(link.getAttribute("href")).toBe("/api/files/42/download");
    expect(link.getAttribute("download")).toBe("sales.csv");
  });

  it("saves through the desktop shell instead of navigating when the shell can write bytes", async () => {
    // H18: inside the pywebview window a navigation to the endpoint downloads
    // nothing, so the row has to fetch the bytes and hand them to the dialog.
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));
    const save = vi.fn(async (_name: string, _data: string) => ({
      status: "saved",
      path: "/home/ana/sales.csv",
    }));
    const shellWindow = window as unknown as {
      pywebview?: { api?: { save_file_bytes?: unknown } };
    };
    shellWindow.pywebview = { api: { save_file_bytes: save } };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob([new Uint8Array([1, 2, 3])]),
    }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      renderWithProviders(<FilesView />);
      fireEvent.click(screen.getByRole("link", { name: "Descargar" }));

      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(fetchMock).toHaveBeenCalledWith("/api/files/42/download", {
        credentials: "same-origin",
      });
      expect(save.mock.calls[0][0]).toBe("sales.csv");
      await screen.findByText(/\/home\/ana\/sales\.csv/);
    } finally {
      delete shellWindow.pywebview;
      vi.unstubAllGlobals();
    }
  });

  it("says the save failed when the shell is there and the bytes never arrive", async () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));
    const save = vi.fn(async () => ({ status: "saved", path: "/tmp/x.csv" }));
    const shellWindow = window as unknown as {
      pywebview?: { api?: { save_file_bytes?: unknown } };
    };
    shellWindow.pywebview = { api: { save_file_bytes: save } };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob([]) })),
    );

    try {
      renderWithProviders(<FilesView />);
      fireEvent.click(screen.getByRole("link", { name: "Descargar" }));

      await screen.findByText("No se pudo guardar el archivo. Prueba de nuevo.");
      expect(save).not.toHaveBeenCalled();
    } finally {
      delete shellWindow.pywebview;
      vi.unstubAllGlobals();
    }
  });

  it("formats the Rows and Size cells with Spanish separators", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 55,
            filename: "big.csv",
            format: "csv",
            row_count: 1234567,
            size_bytes: 1536000,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );

    renderWithProviders(<FilesView />);

    expect(screen.getByText("1.234.567")).toBeTruthy();
    expect(screen.getByText("1.500 KB")).toBeTruthy();
  });

  it("draws the size bar against the limit the server resolved", () => {
    useSettingsMock.mockReturnValue({
      data: { user_id: 1, has_api_key: false, max_upload_bytes: 104_857_600 },
      isLoading: false,
      isError: false,
    });
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 55,
            filename: "big.csv",
            format: "csv",
            row_count: 10,
            size_bytes: 1_536_000,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );

    renderWithProviders(<FilesView />);

    const cell = screen.getByText("1.500 KB").closest("td") as HTMLTableCellElement;
    // The number stays the primary, true text; the limit is named next to it.
    expect(screen.getByText("de 100 MB")).toBeTruthy();
    expect(cell.getAttribute("title")).toBe(
      "1.500 KB de 100 MB — límite por archivo",
    );
    const fill = cell.querySelector(".d-files-size-fill") as HTMLElement;
    expect(fill.style.width).toBe("1.5%");
    expect(cell.querySelector(".d-files-size-bar-unknown")).toBeNull();
  });

  it("draws the unknown limit state instead of assuming 100 MB", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 55,
            filename: "big.csv",
            format: "csv",
            row_count: 10,
            size_bytes: 1_536_000,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );

    renderWithProviders(<FilesView />);

    const cell = screen.getByText("1.500 KB").closest("td") as HTMLTableCellElement;
    expect(cell.getAttribute("title")).toBe("1.500 KB — límite no disponible");
    expect(cell.querySelector(".d-files-size-bar-unknown")).toBeTruthy();
    // Never a full or empty bar: no fill at all while the denominator is unknown.
    expect(cell.querySelector(".d-files-size-fill")).toBeNull();
    expect(cell.textContent).not.toContain("de 100 MB");
  });

  it("keeps Descargar and Eliminar in the row and moves the rest into the menu", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 43,
            filename: "book.xlsx",
            format: "xlsx",
            size_bytes: 2048,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );
    useProfileMock.mockReturnValue({
      data: {
        file_id: 43,
        schema: { columns: [{ name: "amount", dtype: "int64" }] },
        stats: { amount: { null_count: 0, unique_count: 2, min: 1, max: 9 } },
        sample: [],
        generated_at: "2024-01-01T00:00:00Z",
      },
      isLoading: false,
    });
    useFileSheetsMock.mockReturnValue({
      data: { sheets: ["Data", "Meta"], default_sheet: "Data" },
      isLoading: false,
    });

    renderWithProviders(<FilesView />);

    // The daily action and the destructive one stay visible in the row.
    expect(screen.getByRole("link", { name: "Descargar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Eliminar" })).toBeTruthy();
    // The three secondary actions are no longer rendered as row controls.
    expect(screen.queryByRole("button", { name: "Hojas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Renombrar" })).toBeNull();
    expect(screen.queryByText("Perfil")).toBeNull();

    // They live behind the ⋮ trigger, which the menu button owns.
    openRowMenu("book.xlsx");
    expect(menuItem("Hojas")).toBeTruthy();
    expect(menuItem("Perfil")).toBeTruthy();
    expect(menuItem("Renombrar")).toBeTruthy();
  });

  it("exposes the ⋮ trigger as a menu button named after the file", () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);

    const trigger = screen.getByRole("button", {
      name: "Más opciones de sales.csv",
    });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("title")).toBe("Más opciones de sales.csv");

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("disables Hojas on a row without sheets instead of hiding it", () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));
    useProfileMock.mockReturnValue({
      data: {
        file_id: 42,
        schema: { columns: [{ name: "amount", dtype: "int64" }] },
        stats: {},
        sample: [],
        generated_at: "2024-01-01T00:00:00Z",
      },
      isLoading: false,
    });

    renderWithProviders(<FilesView />);
    openRowMenu("sales.csv");

    // The menu keeps its three items; only Hojas is greyed out.
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
    expect(menuItem("Hojas").disabled).toBe(true);
    expect(menuItem("Perfil").disabled).toBe(false);
    expect(menuItem("Renombrar").disabled).toBe(false);
  });

  it("always shows three items, disabling Perfil when no profile is loaded", () => {
    // csv row with no profile: both Hojas and Perfil are unavailable, but both
    // stay in the menu so its height does not change between rows.
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    openRowMenu("sales.csv");

    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
    expect(menuItem("Hojas").disabled).toBe(true);
    expect(menuItem("Perfil").disabled).toBe(true);
    expect(menuItem("Renombrar").disabled).toBe(false);
  });

  it("opens each group's last row menu upward and the others downward", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Alpha" },
        { id: "ses-2", title: "Beta" },
      ],
      isLoading: false,
    });
    useFileGroupsMock.mockReturnValue(
      groupsResult({
        data: [
          groupOf("ses-1", "Alpha"),
          groupOf("ses-2", "Beta"),
        ],
      }),
    );
    useFilesMock.mockImplementation((id: string | null) =>
      id === "ses-1"
        ? listResult({
            data: [
              { ...sessionFile, id: 1, filename: "first.csv" },
              { ...sessionFile, id: 2, filename: "second.csv" },
            ],
          })
        : listResult({
            data: [{ ...sessionFile, id: 3, filename: "only.csv" }],
          }),
    );

    renderWithProviders(<FilesView />);

    // Alpha is expanded by default; expand Beta too so both lists render.
    fireEvent.click(screen.getByRole("button", { name: /Beta/ }));

    openRowMenu("first.csv");
    expect(screen.getByRole("menu").className).toContain("d-menu-down");
    // Close it before opening the next one: only one menu may be open.
    openRowMenu("first.csv");
    expect(screen.queryByRole("menu")).toBeNull();

    // The last row of the FIRST group (not the last row of the page) flips up.
    openRowMenu("second.csv");
    expect(screen.getByRole("menu").className).toContain("d-menu-up");
    openRowMenu("second.csv");

    // The single-row group's only row is also its last row.
    openRowMenu("only.csv");
    expect(screen.getByRole("menu").className).toContain("d-menu-up");
  });

  it("toggles the sheets item label and panel: Hojas ↔ Ocultar hojas", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          {
            id: 7,
            filename: "book.xlsx",
            format: "xlsx",
            size_bytes: 2048,
            created_at: "2024-01-01",
            has_profile: true,
          },
        ],
      }),
    );
    useFileSheetsMock.mockReturnValue({
      data: { sheets: ["Data", "Meta"], default_sheet: "Data" },
      isLoading: false,
    });

    renderWithProviders(<FilesView />);

    openRowMenu("book.xlsx");
    expect(menuItem("Hojas")).toBeTruthy();
    fireEvent.click(menuItem("Hojas"));

    expect(screen.getByText("Este libro tiene 2 hojas")).toBeTruthy();

    openRowMenu("book.xlsx");
    expect(menuItem("Ocultar hojas")).toBeTruthy();
    fireEvent.click(menuItem("Ocultar hojas"));

    expect(screen.queryByText("Este libro tiene 2 hojas")).toBeNull();
  });

  it("toggles the profile item label and panel: Perfil ↔ Ocultar perfil", () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));
    useProfileMock.mockReturnValue({
      data: {
        file_id: 42,
        schema: { columns: [{ name: "amount", dtype: "int64" }] },
        stats: {},
        sample: [],
        generated_at: "2024-01-01T00:00:00Z",
      },
      isLoading: false,
    });

    renderWithProviders(<FilesView />);

    openRowMenu("sales.csv");
    expect(menuItem("Perfil")).toBeTruthy();
    fireEvent.click(menuItem("Perfil"));

    expect(screen.getByText("amount")).toBeTruthy();

    openRowMenu("sales.csv");
    expect(menuItem("Ocultar perfil")).toBeTruthy();
    fireEvent.click(menuItem("Ocultar perfil"));

    expect(screen.queryByText("amount")).toBeNull();
  });

  it("Renombrar opens an inline editor prefilled with the current name", () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    openRowMenu("sales.csv");
    fireEvent.click(menuItem("Renombrar"));

    const input = screen.getByLabelText("Nuevo nombre del archivo") as HTMLInputElement;
    expect(input.value).toBe("sales.csv");
    expect(screen.getByRole("button", { name: "Guardar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy();
  });

  it("Guardar sends the trimmed name and closes the editor on success", () => {
    const mutate = vi.fn((_vars: unknown, opts?: { onSuccess?: () => void }) =>
      opts?.onSuccess?.(),
    );
    useRenameFileMock.mockReturnValue({
      mutate,
      reset: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    openRowMenu("sales.csv");
    fireEvent.click(menuItem("Renombrar"));
    fireEvent.change(screen.getByLabelText("Nuevo nombre del archivo"), {
      target: { value: "  renamed.csv  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(mutate).toHaveBeenCalledWith(
      { fileId: 42, filename: "renamed.csv" },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    expect(screen.queryByLabelText("Nuevo nombre del archivo")).toBeNull();
  });

  it("Cancelar closes the editor without sending a request", () => {
    const mutate = vi.fn();
    useRenameFileMock.mockReturnValue({
      mutate,
      reset: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    openRowMenu("sales.csv");
    fireEvent.click(menuItem("Renombrar"));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByLabelText("Nuevo nombre del archivo")).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("Cancelar clears the rename error so it cannot linger", () => {
    const resetMock = vi.fn();
    useRenameFileMock.mockReturnValue({
      mutate: vi.fn(),
      reset: resetMock,
      isPending: false,
      isError: true,
      error: new ApiError(409, {
        detail: "A file named 'a.csv' already exists in this session.",
      }),
    });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);
    // Opening the editor already resets once; clear that call so the assertion
    // isolates the Cancelar path. The mocked hook's isError is static, so we
    // cannot assert the alert disappears — we pin the reset mechanism instead.
    openRowMenu("sales.csv");
    fireEvent.click(menuItem("Renombrar"));
    resetMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(resetMock).toHaveBeenCalled();
  });

  it("surfaces a rename failure inline", () => {
    useRenameFileMock.mockReturnValue({
      mutate: vi.fn(),
      reset: vi.fn(),
      isPending: false,
      isError: true,
      error: new ApiError(409, {
        detail: "A file named 'a.csv' already exists in this session.",
      }),
    });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);

    expect(
      screen.getByText("A file named 'a.csv' already exists in this session."),
    ).toBeTruthy();
  });

  it("surfaces a rename failure inline for the 422 object detail shape", () => {
    useRenameFileMock.mockReturnValue({
      mutate: vi.fn(),
      reset: vi.fn(),
      isPending: false,
      isError: true,
      error: new ApiError(422, {
        detail: {
          code: "invalid_filename",
          message: "La extensión del archivo no puede cambiar.",
        },
      }),
    });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));

    renderWithProviders(<FilesView />);

    expect(
      screen.getByText("La extensión del archivo no puede cambiar."),
    ).toBeTruthy();
  });
});
