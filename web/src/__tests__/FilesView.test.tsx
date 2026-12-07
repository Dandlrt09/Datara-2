import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import FilesView from "../routes/FilesView";
import { ApiError } from "../lib/api";

const { useFilesMock, useFilesGlobalMock, useSessionsMock, useUploadFileMock, useDeleteFileMock, useCreateSessionMock, useFileSheetsMock, useSelectFileSheetMock, useProfileMock, useRenameFileMock, useSettingsMock } =
  vi.hoisted(() => ({
    useFilesMock: vi.fn(),
    useFilesGlobalMock: vi.fn(),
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
  useFiles: (sessionId: string | null) => useFilesMock(sessionId),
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

/** Switch the visible list to the cross-session view. */
function selectAllView() {
  fireEvent.click(screen.getByRole("radio", { name: "Todas las sesiones" }));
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

// The per-session endpoint returns `FileResponse` (no session metadata); the
// session view fills the Session column from the selected session.
const sessionFile = {
  id: 42,
  filename: "sales.csv",
  format: "csv",
  row_count: 10,
  size_bytes: 2048,
  created_at: "2024-01-01",
  has_profile: true,
};

// The global endpoint returns `FileListItem` (carries the session metadata).
const globalFile = {
  ...sessionFile,
  chat_session_id: "ses-1",
  session_title: "Session 1",
};

describe("FilesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: one session, loading false
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Session 1" }],
      isLoading: false,
    });
    // Default: both list sources resolved and empty; the view defaults to the
    // session source, so most tests override `useFilesMock`.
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

  it("defaults to 'Solo esta sesión' and queries the selected session", () => {
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));
    renderWithProviders(<FilesView />);

    const sessionRadio = screen.getByRole("radio", {
      name: "Solo esta sesión",
    }) as HTMLInputElement;
    expect(sessionRadio.checked).toBe(true);
    expect(useFilesMock).toHaveBeenCalledWith("ses-1");
    expect(screen.getByText("sales.csv")).toBeTruthy();
  });

  it("shows 'No hay archivos en esta sesión.' when the selected session has none", () => {
    renderWithProviders(<FilesView />);
    expect(screen.getByText("No hay archivos en esta sesión.")).toBeTruthy();
    expect(screen.queryByText("Todavía no hay archivos.")).toBeNull();
  });

  it("shows the empty state in 'Todas las sesiones'", () => {
    renderWithProviders(<FilesView />);
    selectAllView();
    expect(screen.getByText("Todavía no hay archivos.")).toBeTruthy();
    expect(screen.queryByText("No hay archivos en esta sesión.")).toBeNull();
  });

  it("shows the offline notice instead of the empty state when the list is paused (T10)", () => {
    // The live-validation defect: a paused (offline) query is pending, not
    // fetching and not failed, so the old gate fell through to the empty copy.
    useFilesMock.mockReturnValue(
      listResult({
        data: undefined,
        isPending: true,
        isFetching: false,
        fetchStatus: "paused",
      }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByText("No hay archivos en esta sesión.")).toBeNull();
    expect(screen.queryByText("Todavía no hay archivos.")).toBeNull();
  });

  it("renders the session picker", () => {
    renderWithProviders(<FilesView />);
    expect(screen.getByText("Session 1")).toBeTruthy();
  });

  it("switching the session selector reacts without a reload", () => {
    useSessionsMock.mockReturnValue({
      data: [
        { id: "ses-1", title: "Session 1" },
        { id: "ses-2", title: "Session 2" },
      ],
      isLoading: false,
    });
    useFilesMock.mockImplementation((id: string | null) =>
      id === "ses-2"
        ? listResult({
            data: [{ ...sessionFile, id: 99, filename: "second.csv" }],
          })
        : listResult({ data: [sessionFile] }),
    );

    renderWithProviders(<FilesView />);
    expect(screen.getByText("sales.csv")).toBeTruthy();

    // Named query: each row now also renders a privacy combobox.
    fireEvent.change(
      screen.getByRole("combobox", { name: "Subir a la sesión" }),
      { target: { value: "ses-2" } },
    );

    expect(screen.getByText("second.csv")).toBeTruthy();
    expect(screen.queryByText("sales.csv")).toBeNull();
    expect(useFilesMock).toHaveBeenLastCalledWith("ses-2");
  });

  it("fills the Session column with the selected session's title in session view", () => {
    useSessionsMock.mockReturnValue({
      data: [{ id: "ses-1", title: "Alpha" }],
      isLoading: false,
    });
    useFilesMock.mockReturnValue(listResult({ data: [sessionFile] }));
    renderWithProviders(<FilesView />);

    // Role-scoped to the table cell, so the picker option does not collide.
    expect(screen.getByRole("cell", { name: "Alpha" })).toBeTruthy();
  });

  it("renders no list empty state when there are no sessions", () => {
    useSessionsMock.mockReturnValue({ data: [], isLoading: false });
    renderWithProviders(<FilesView />);

    expect(screen.queryByText("No hay archivos en esta sesión.")).toBeNull();
    expect(screen.queryByText("Todavía no hay archivos.")).toBeNull();
  });

  it("'Todas las sesiones' renders the global rows", () => {
    useFilesGlobalMock.mockReturnValue(listResult({ data: [globalFile] }));
    renderWithProviders(<FilesView />);
    selectAllView();

    expect(screen.getByText("sales.csv")).toBeTruthy();
  });

  it("shows the active view's error and retries that view", () => {
    const refetch = vi.fn();
    useFilesMock.mockReturnValue(
      listResult({
        // A failed FIRST read: nothing ever resolved, so there is no data.
        data: undefined,
        error: new Error("Session files failed"),
        refetch,
      }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByText("Session files failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the cached rows with the 'sin actualizar' marker when a revalidation fails (T7)", () => {
    const refetch = vi.fn();
    useFilesMock.mockReturnValue(
      listResult({
        data: [sessionFile],
        error: new Error("Session files failed"),
        refetch,
      }),
    );
    renderWithProviders(<FilesView />);

    // Cached rows stay on screen; only a failed FIRST read is an error card.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
    expect(screen.getByText("sales.csv")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("marks a cached EMPTY result as not up to date instead of a failed read (T7)", () => {
    // D11 names this case: the screen already resolved EMPTY, so the failed
    // revalidation must not read as "the read failed".
    useFilesMock.mockReturnValue(
      listResult({
        data: [],
        error: new Error("Session files failed"),
      }),
    );
    renderWithProviders(<FilesView />);

    expect(screen.getByText("No hay archivos en esta sesión.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
    expect(screen.queryByText("Session files failed")).toBeNull();
  });

  it("does not crash while the cross-session list is still loading", () => {
    // The global list has no data yet: the table gate reads its length, so an
    // undefined payload used to throw and blank the screen.
    useFilesGlobalMock.mockReturnValue(
      listResult({
        data: undefined,
        isLoading: true,
        isPending: true,
        isFetching: true,
        fetchStatus: "fetching",
      }),
    );
    renderWithProviders(<FilesView />);
    selectAllView();

    expect(screen.getByRole("status").textContent).toBe(
      "Cargando archivos…",
    );
  });

  it("shows the global error and retry in 'Todas las sesiones' (R-ErrorUI-1)", () => {
    useFilesGlobalMock.mockReturnValue(
      listResult({
        data: undefined,
        error: new Error("Failed to load files"),
      }),
    );
    renderWithProviders(<FilesView />);
    selectAllView();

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
    // Both global files and sessions fail; the global error surfaces in the
    // cross-session view (the session picker has no error surface).
    useFilesGlobalMock.mockReturnValue(
      listResult({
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
    selectAllView();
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

  it("shows 'Cargar más' for the active session view and calls its loadMore", () => {
    const loadMore = vi.fn();
    useFilesMock.mockReturnValue(
      listResult({ data: [sessionFile], hasMore: true, loadMore }),
    );

    renderWithProviders(<FilesView />);
    const button = screen.getByRole("button", { name: "Cargar más" });

    fireEvent.click(button);
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  it("'Todas las sesiones' paginates the global list", () => {
    const loadMore = vi.fn();
    useFilesGlobalMock.mockReturnValue(
      listResult({ data: [globalFile], hasMore: true, loadMore }),
    );

    renderWithProviders(<FilesView />);
    selectAllView();
    fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  it("hides 'Cargar más' when the active view has no more pages", () => {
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

  it("opens the last row's menu upward and the others downward", () => {
    useFilesMock.mockReturnValue(
      listResult({
        data: [
          { ...sessionFile, id: 1, filename: "first.csv" },
          { ...sessionFile, id: 2, filename: "second.csv" },
          { ...sessionFile, id: 3, filename: "last.csv" },
        ],
      }),
    );

    renderWithProviders(<FilesView />);

    openRowMenu("first.csv");
    expect(screen.getByRole("menu").className).toContain("d-menu-down");
    // Close it before opening the next one: only one menu may be open.
    openRowMenu("first.csv");
    expect(screen.queryByRole("menu")).toBeNull();

    openRowMenu("second.csv");
    expect(screen.getByRole("menu").className).toContain("d-menu-down");
    openRowMenu("second.csv");

    // The last rendered row flips upward so the table's scroll container does
    // not clip it; the flag is derived from the rendered list length.
    openRowMenu("last.csv");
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