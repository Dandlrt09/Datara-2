import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import ArchiveList from "../routes/ArchiveList";
import type { Archive } from "../queries/useArchives";

const {
  useArchivesMock,
  useArchiveDetailMock,
  useDeleteArchiveMock,
  useRenameArchiveMock,
  navigateMock,
  apiGetMock,
  downloadTextFileMock,
} = vi.hoisted(() => ({
  useArchivesMock: vi.fn(),
  useArchiveDetailMock: vi.fn(),
  useDeleteArchiveMock: vi.fn(),
  useRenameArchiveMock: vi.fn(),
  navigateMock: vi.fn(),
  apiGetMock: vi.fn(),
  downloadTextFileMock: vi.fn(),
}));

vi.mock("../queries/useArchives", () => ({
  useArchives: (...args: unknown[]) => useArchivesMock(...args),
  useArchiveDetail: (id: number | null) => useArchiveDetailMock(id),
  useDeleteArchive: () => useDeleteArchiveMock(),
  useRenameArchive: () => useRenameArchiveMock(),
}));

vi.mock("../lib/api", () => ({
  api: {
    get: (...args: unknown[]) => apiGetMock(...args),
    patch: vi.fn(),
    delete: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock("../lib/archiveMarkdown", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/archiveMarkdown")>();
  return {
    ...actual,
    downloadTextFile: (...args: unknown[]) => downloadTextFileMock(...args),
  };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const DAY_MS = 24 * 60 * 60 * 1000;

function makeArchive(overrides: Partial<Archive> = {}): Archive {
  return {
    id: 1,
    name: "Margen por región",
    chat_session: "ses_1",
    created_at: new Date(Date.now() - 5 * DAY_MS).toISOString(),
    files: ["ventas_q3.csv"],
    row_count: 1000,
    column_count: 2,
    ...overrides,
  };
}

/** The infinite-query shape `ArchiveList` flattens. */
function listResult(
  data: Archive[] | undefined,
  extra: Record<string, unknown> = {},
) {
  return {
    data: data === undefined ? undefined : { pages: [data] },
    isLoading: false,
    isPending: false,
    isFetching: false,
    fetchStatus: "idle" as const,
    isError: false,
    error: null,
    refetch: vi.fn(),
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    isFetchingNextPage: false,
    ...extra,
  };
}

function mockList(data: Archive[] | undefined, extra: Record<string, unknown> = {}) {
  useArchivesMock.mockReturnValue(listResult(data, extra));
}

function mockDetail() {
  useArchiveDetailMock.mockImplementation((id: number | null) =>
    id == null
      ? {
          data: undefined,
          error: null,
          isLoading: false,
          isPending: true,
          isFetching: false,
          fetchStatus: "idle" as const,
          isError: false,
          refetch: vi.fn(),
        }
      : {
          data: { payload: { messages: [], files: [] } },
          error: null,
          isLoading: false,
          isPending: false,
          isFetching: false,
          fetchStatus: "idle" as const,
          isError: false,
          refetch: vi.fn(),
        },
  );
}

/** The detail `<section>` the panel title lives in. */
function detailPanel(): HTMLElement {
  const heading = screen.getByRole("heading", { level: 2 });
  return heading.closest("section") as HTMLElement;
}

describe("ArchiveList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDetail();
    useDeleteArchiveMock.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
    useRenameArchiveMock.mockReturnValue({
      mutate: vi.fn(),
      reset: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
    apiGetMock.mockResolvedValue({ payload: { messages: [], files: [] } });
  });

  it("renders the Historial heading", () => {
    mockList([]);
    renderWithProviders(<ArchiveList />);
    expect(screen.getByRole("heading", { level: 1, name: "Historial" })).toBeTruthy();
  });

  it("shows a Spanish error card and retry on failure", () => {
    useArchivesMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: true,
      error: new Error("Failed to load archives"),
      refetch: vi.fn(),
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      isFetchingNextPage: false,
    });
    renderWithProviders(<ArchiveList />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("No se pudieron cargar los análisis")).toBeTruthy();
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("keeps the cached rows with the 'sin actualizar' marker when a revalidation fails (T7)", () => {
    const refetch = vi.fn();
    mockList([makeArchive({ id: 1, name: "Margen por región" })], {
      isError: true,
      error: new Error("Failed to load archives"),
      refetch,
    });
    renderWithProviders(<ArchiveList />);

    // Cached rows stay on screen with the marker, and no error card is shown.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
    expect(
      screen.getByRole("heading", { level: 2, name: "Margen por región" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the cached snapshot with the 'sin actualizar' marker when a detail revalidation fails (T7)", () => {
    const refetchDetail = vi.fn();
    mockList([makeArchive({ id: 11, name: "Uno" })]);
    useArchiveDetailMock.mockImplementation((id: number | null) =>
      id == null
        ? {
            data: undefined,
            error: null,
            isLoading: false,
            isPending: true,
            isFetching: false,
            fetchStatus: "idle" as const,
            isError: false,
            refetch: vi.fn(),
          }
        : {
            data: { payload: { messages: [], files: [] } },
            error: new Error("boom"),
            isLoading: false,
            isPending: false,
            isFetching: false,
            fetchStatus: "idle" as const,
            isError: true,
            refetch: refetchDetail,
          },
    );
    renderWithProviders(<ArchiveList />);

    // The first row is auto-selected, so its cached snapshot is on screen.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
    expect(
      screen.getByRole("heading", { level: 3, name: "Uno" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetchDetail).toHaveBeenCalledTimes(1);
  });

  it("shows the loading copy on the shared status region", () => {
    mockList(undefined, {
      isLoading: true,
      isPending: true,
      isFetching: true,
      fetchStatus: "fetching",
    });
    renderWithProviders(<ArchiveList />);
    expect(screen.getByRole("status").textContent).toBe("Cargando análisis…");
  });

  it("shows the offline notice instead of the empty copy when the list is paused (T10)", () => {
    mockList(undefined, {
      isPending: true,
      isFetching: false,
      fetchStatus: "paused",
    });
    renderWithProviders(<ArchiveList />);

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByText("Sube un archivo y pide un análisis")).toBeNull();
    expect(screen.queryByText("No se encontraron análisis")).toBeNull();
  });

  it("shows the shared loading state while the detail is on its way", () => {
    mockList([makeArchive({ id: 11, name: "Uno" })]);
    useArchiveDetailMock.mockImplementation((id: number | null) =>
      id == null
        ? {
            data: undefined,
            error: null,
            isLoading: false,
            isPending: true,
            isFetching: false,
            fetchStatus: "idle" as const,
            isError: false,
            refetch: vi.fn(),
          }
        : {
            data: undefined,
            error: null,
            isLoading: true,
            isPending: true,
            isFetching: true,
            fetchStatus: "fetching" as const,
            isError: false,
            refetch: vi.fn(),
          },
    );
    renderWithProviders(<ArchiveList />);

    expect(screen.getByRole("status").textContent).toBe("Cargando detalle…");
  });

  it("shows the offline notice while the detail is paused (T10)", () => {
    mockList([makeArchive({ id: 11, name: "Uno" })]);
    useArchiveDetailMock.mockImplementation((id: number | null) =>
      id == null
        ? {
            data: undefined,
            error: null,
            isLoading: false,
            isPending: true,
            isFetching: false,
            fetchStatus: "idle" as const,
            isError: false,
            refetch: vi.fn(),
          }
        : {
            data: undefined,
            error: null,
            isLoading: false,
            isPending: true,
            isFetching: false,
            fetchStatus: "paused" as const,
            isError: false,
            refetch: vi.fn(),
          },
    );
    renderWithProviders(<ArchiveList />);

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("never renders an empty state when the list query fails (D3)", () => {
    useArchivesMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: true,
      error: new Error("Failed to load archives"),
      refetch: vi.fn(),
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      isFetchingNextPage: false,
    });
    renderWithProviders(<ArchiveList />);

    expect(screen.getByText("No se pudieron cargar los análisis")).toBeTruthy();
    expect(screen.queryByText("Sube un archivo y pide un análisis")).toBeNull();
    expect(screen.queryByText("No se encontraron análisis")).toBeNull();
  });

  it("shows the empty state with a link to the chat", () => {
    mockList([]);
    renderWithProviders(<ArchiveList />);
    expect(screen.getByText("Sube un archivo y pide un análisis")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Ir al chat" });
    expect(link.getAttribute("href")).toBe("/app/chat");
  });

  it("renders the selected archive name, file chips, relative time and summary", () => {
    mockList([makeArchive()]);
    renderWithProviders(<ArchiveList />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Margen por región" }),
    ).toBeTruthy();
    // The first file appears once in the row and once in the panel chip list.
    expect(screen.getAllByText("ventas_q3.csv").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("hace 5 días")).toBeTruthy();
    expect(screen.getByText("1.000 filas · 2 columnas")).toBeTruthy();
  });

  it("shows a +N chip when the snapshot has more than one file", () => {
    mockList([makeArchive({ files: ["a.csv", "b.csv", "c.csv"] })]);
    renderWithProviders(<ArchiveList />);
    expect(screen.getAllByText("a.csv").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("+2")).toBeTruthy();
  });

  it("sends the search term to the server instead of filtering loaded pages", async () => {
    mockList([
      makeArchive({ id: 1, name: "Margen por región" }),
      makeArchive({ id: 2, name: "Clientes sin compra" }),
    ]);
    renderWithProviders(<ArchiveList />);

    fireEvent.change(screen.getByLabelText("Buscar análisis"), {
      target: { value: "REGION" },
    });

    await waitFor(() =>
      expect(useArchivesMock).toHaveBeenLastCalledWith({
        q: "REGION",
        order: "newest",
      }),
    );
    // No in-memory text filter: both rows stay visible until the server
    // returns the filtered page.
    expect(screen.getAllByText("Margen por región").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Clientes sin compra").length).toBeGreaterThanOrEqual(1);
  });

  it("shows a no-results message when a server-backed search returns nothing", async () => {
    mockList([]);
    renderWithProviders(<ArchiveList />);

    fireEvent.change(screen.getByLabelText("Buscar análisis"), {
      target: { value: "zzz" },
    });

    expect(await screen.findByText("No se encontraron análisis")).toBeTruthy();
  });

  it("toggles the order by sending the order param", async () => {
    mockList([makeArchive({ id: 1, name: "Único" })]);
    renderWithProviders(<ArchiveList />);

    expect(useArchivesMock).toHaveBeenLastCalledWith({
      q: "",
      order: "newest",
    });

    fireEvent.click(screen.getByText("Más recientes"));

    expect(screen.getByText("Más antiguos")).toBeTruthy();
    await waitFor(() =>
      expect(useArchivesMock).toHaveBeenLastCalledWith({
        q: "",
        order: "oldest",
      }),
    );
  });

  it("renders an em dash for a null created_at", () => {
    mockList([makeArchive({ id: 1, name: "Sin fecha", created_at: null })]);
    renderWithProviders(<ArchiveList />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Sin fecha" }),
    ).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("selecting a row loads that archive's detail into the panel", () => {
    mockList([
      makeArchive({ id: 11, name: "Uno", files: ["uno.csv"] }),
      makeArchive({
        id: 22,
        name: "Dos",
        files: ["dos.csv"],
        row_count: 42,
        column_count: 3,
      }),
    ]);
    renderWithProviders(<ArchiveList />);

    // The first row is auto-selected.
    expect(useArchiveDetailMock).toHaveBeenLastCalledWith(11);

    fireEvent.click(screen.getByRole("option", { name: /Dos/ }));

    expect(useArchiveDetailMock).toHaveBeenLastCalledWith(22);
    const panel = detailPanel();
    expect(
      within(panel).getByRole("heading", { level: 2, name: "Dos" }),
    ).toBeTruthy();
    expect(within(panel).getAllByText("dos.csv").length).toBeGreaterThanOrEqual(1);
    expect(within(panel).getByText("42 filas · 3 columnas")).toBeTruthy();
  });

  it("the Sin chat filter hides archives with a chat and shows the client-side caveat", () => {
    mockList(
      [
        makeArchive({ id: 1, name: "Con chat", chat_session: "ses_1" }),
        makeArchive({ id: 2, name: "Sin chat", chat_session: null }),
      ],
      { hasNextPage: true },
    );
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByRole("button", { name: "Sin chat" }));

    expect(screen.queryByRole("option", { name: /Con chat/ })).toBeNull();
    expect(screen.getByRole("option", { name: /Sin chat/ })).toBeTruthy();
    expect(
      screen.getByText("El filtro se aplica a los análisis ya cargados."),
    ).toBeTruthy();
  });

  it("an archive without a chat shows Sin chat asociado and no Reabrir", () => {
    mockList([makeArchive({ id: 7, name: "Sin sesión", chat_session: null })]);
    renderWithProviders(<ArchiveList />);

    expect(screen.queryByRole("button", { name: "Reabrir" })).toBeNull();
    expect(screen.getByText("Sin chat asociado")).toBeTruthy();
    // With no chat to reopen, Exportar becomes the primary action.
    expect(
      screen.getByRole("button", { name: "Exportar" }).className,
    ).toContain("d-btn-primary");
  });

  it("Renombrar opens the inline editor and calls the mutation", () => {
    const mutate = vi.fn();
    useRenameArchiveMock.mockReturnValue({
      mutate,
      reset: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
    mockList([makeArchive({ id: 1 })]);
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByText("Renombrar"));
    const input = screen.getByLabelText("Nuevo nombre del análisis");
    fireEvent.change(input, { target: { value: "Nuevo nombre" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(mutate).toHaveBeenCalledWith(
      { id: 1, name: "Nuevo nombre" },
      expect.anything(),
    );
  });

  it("Renombrar shows the inline failure when the mutation rejects", () => {
    const mutate = vi.fn((_vars: unknown, opts: { onError: (e: unknown) => void }) =>
      opts.onError({}),
    );
    useRenameArchiveMock.mockReturnValue({
      mutate,
      reset: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
    mockList([makeArchive({ id: 1 })]);
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByText("Renombrar"));
    fireEvent.change(screen.getByLabelText("Nuevo nombre del análisis"), {
      target: { value: "Nuevo nombre" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(screen.getByRole("alert").textContent).toContain(
      "No se pudo renombrar el análisis",
    );
  });

  it("Exportar shows the busy label and an inline failure alert", async () => {
    let rejectExport: (error: unknown) => void = () => {};
    apiGetMock.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectExport = reject;
        }),
    );
    mockList([makeArchive({ name: "Margen por región" })]);
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByText("Exportar"));
    expect(screen.getByText("Exportando…")).toBeTruthy();

    rejectExport(new Error("network down"));
    await waitFor(() =>
      expect(screen.getByText("No se pudo exportar el análisis")).toBeTruthy(),
    );
    expect(downloadTextFileMock).not.toHaveBeenCalled();
  });

  it("Reabrir with a live session navigates to the chat", () => {
    mockList([makeArchive({ chat_session: "ses_1" })]);
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByText("Reabrir"));

    expect(navigateMock).toHaveBeenCalledWith("/app/chat/ses_1");
  });

  it("Exportar fetches the detail and downloads the Markdown", async () => {
    mockList([makeArchive({ name: "Margen por región" })]);
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByText("Exportar"));

    await waitFor(() => expect(downloadTextFileMock).toHaveBeenCalledTimes(1));
    expect(apiGetMock).toHaveBeenCalledWith("/api/archives/1");
    const [markdown, filename] = downloadTextFileMock.mock.calls[0];
    expect(markdown).toContain("# Margen por región");
    expect(filename).toBe("Margen por región.md");
  });

  it("sanitizes path separators in the exported filename", async () => {
    mockList([makeArchive({ name: "Informe/2026\\Q3" })]);
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByText("Exportar"));

    await waitFor(() => expect(downloadTextFileMock).toHaveBeenCalledTimes(1));
    const [, filename] = downloadTextFileMock.mock.calls[0];
    expect(filename).toBe("Informe-2026-Q3.md");
  });

  it("Borrar keeps the exact dialog copy and clears the selection afterwards", () => {
    const mutate = vi.fn((_id: number, opts?: { onSettled?: () => void }) => {
      // The next list read no longer contains the deleted archive.
      useArchivesMock.mockReturnValue(
        listResult([makeArchive({ id: 2, name: "Segundo" })]),
      );
      opts?.onSettled?.();
    });
    useDeleteArchiveMock.mockReturnValue({
      mutate,
      isPending: false,
      isError: false,
      error: null,
    });
    mockList([
      makeArchive({ id: 1, name: "Primero" }),
      makeArchive({ id: 2, name: "Segundo" }),
    ]);
    renderWithProviders(<ArchiveList />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Primero" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByText("Borrar"));

    const dialog = screen.getByRole("dialog", { name: "Borrar análisis" });
    expect(
      within(dialog).getByText(
        "Se borrará «Primero». Esta acción no se puede deshacer.",
      ),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Borrar" }));
    expect(mutate).toHaveBeenCalledWith(1, expect.anything());

    // The selection moved to the archive that is still there.
    expect(
      screen.getByRole("heading", { level: 2, name: "Segundo" }),
    ).toBeTruthy();
  });

  it("surfaces a delete failure as a list-level alert", () => {
    useDeleteArchiveMock.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      isError: true,
      error: {},
    });
    mockList([makeArchive({ id: 1 })]);
    renderWithProviders(<ArchiveList />);

    expect(screen.getByRole("alert").textContent).toContain(
      "No se pudo borrar el análisis",
    );
  });

  it("shows «Cargar más» only while hasNextPage and calls fetchNextPage", () => {
    const fetchNextPage = vi.fn();
    mockList([makeArchive()], { hasNextPage: true, fetchNextPage });
    renderWithProviders(<ArchiveList />);

    const button = screen.getByText("Cargar más");
    fireEvent.click(button);
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("hides «Cargar más» when there is no next page", () => {
    mockList([makeArchive()]);
    renderWithProviders(<ArchiveList />);
    expect(screen.queryByText("Cargar más")).toBeNull();
  });

  it("no longer shows the removed partial-coverage notices", async () => {
    mockList([makeArchive()], { hasNextPage: true });
    renderWithProviders(<ArchiveList />);

    fireEvent.change(screen.getByLabelText("Buscar análisis"), {
      target: { value: "margen" },
    });
    fireEvent.click(screen.getByText("Más recientes"));

    expect(screen.getByText("Más antiguos")).toBeTruthy();
    await waitFor(() =>
      expect(useArchivesMock).toHaveBeenLastCalledWith({
        q: "margen",
        order: "oldest",
      }),
    );
    expect(screen.queryByText(/solo cubre los análisis cargados/)).toBeNull();
    expect(screen.queryByText(/solo ordena los análisis cargados/)).toBeNull();
  });

  it("shows a filter-empty message and a Ver todos reset when the filter hides every loaded row", () => {
    mockList([
      makeArchive({ id: 1, name: "Con chat A", chat_session: "ses_1" }),
      makeArchive({ id: 2, name: "Con chat B", chat_session: "ses_2" }),
    ]);
    renderWithProviders(<ArchiveList />);

    fireEvent.click(screen.getByRole("button", { name: "Sin chat" }));

    expect(
      screen.getByText("Ningún análisis coincide con este filtro."),
    ).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Ver todos" }));

    expect(screen.getByRole("option", { name: /Con chat A/ })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Todos" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("shows the no-selection placeholder on an empty loaded list but not while loading", () => {
    mockList(undefined, {
      isLoading: true,
      isPending: true,
      isFetching: true,
      fetchStatus: "fetching",
    });
    const { unmount } = renderWithProviders(<ArchiveList />);
    expect(
      screen.queryByText("Elige un análisis de la lista para ver su ficha."),
    ).toBeNull();
    unmount();

    mockList([]);
    renderWithProviders(<ArchiveList />);
    expect(screen.getByText("Sube un archivo y pide un análisis")).toBeTruthy();
    expect(
      screen.getByText("Elige un análisis de la lista para ver su ficha."),
    ).toBeTruthy();
  });
});
