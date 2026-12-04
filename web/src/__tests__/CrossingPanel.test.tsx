/* F5 / S5 — the crossing panel of the chat screen.
 *
 * The seams the app uses for data are React Query hooks; these tests mock the
 * crossing hooks themselves (the same seam `FilesView.test.tsx` uses) and drive
 * the panel through the DOM. Every user-facing string here is the EXACT neutral
 * Spanish copy S5 requires, so a drift in the component fails loudly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, act } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import CrossingPanel from "../components/CrossingPanel";
import type { ProfileSummary } from "../queries/useFiles";
import type { Crossing } from "../queries/useCrossings";

const {
  useCrossingFilesMock,
  useCrossingProfileMock,
  useCrossingMock,
  proposeMock,
  confirmMock,
  deleteMock,
} = vi.hoisted(() => ({
  useCrossingFilesMock: vi.fn(),
  useCrossingProfileMock: vi.fn(),
  useCrossingMock: vi.fn(),
  proposeMock: vi.fn(),
  confirmMock: vi.fn(),
  deleteMock: vi.fn(),
}));

vi.mock("../queries/useCrossings", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../queries/useCrossings")>();
  return {
    // The invalidation test swaps this for the real hook, so it exercises the
    // production query key through a real React Query cache.
    useCrossingFiles: (sessionId: string | null) =>
      useCrossingFilesMock(sessionId, actual.useCrossingFiles),
    useCrossingProfile: (fileId: number | null) => useCrossingProfileMock(fileId),
    useCrossing: (sessionId: string | null) => useCrossingMock(sessionId),
    useProposeCrossing: () => ({ mutateAsync: proposeMock, isPending: false }),
    useConfirmCrossing: () => ({ mutateAsync: confirmMock, isPending: false }),
    useDeleteCrossing: () => ({ mutateAsync: deleteMock, isPending: false }),
  };
});

const leftFile = {
  id: 1,
  filename: "a.csv",
  format: "csv",
  size_bytes: 2048,
  row_count: 5,
  has_profile: true,
};
const rightFile = {
  id: 2,
  filename: "b.csv",
  format: "csv",
  size_bytes: 2048,
  row_count: 4,
  has_profile: true,
};

const profiles: Record<number, ProfileSummary> = {
  1: {
    file_id: 1,
    schema: {
      columns: [
        { name: "id", dtype: "int64" },
        { name: "name", dtype: "object" },
      ],
    },
    stats: {},
    sample: [],
  },
  2: {
    file_id: 2,
    schema: {
      columns: [
        { name: "customer_id", dtype: "int64" },
        { name: "amount", dtype: "float64" },
      ],
    },
    stats: {},
    sample: [],
  },
};

const activeCrossing: Crossing = {
  id: 7,
  chat_session: "ses-1",
  left_file_id: 1,
  right_file_id: 2,
  left_key: "id",
  right_key: "customer_id",
  how: "inner",
  left_filename: "a.csv",
  right_filename: "b.csv",
};

/** Mutable GET result so a test can flip the active crossing between renders. */
let crossingState: Crossing | null = null;

/** Open the collapsed picker by its toggle. */
function openPanel() {
  fireEvent.click(screen.getByRole("button", { name: "Cruzar archivos" }));
}

/** Pick both files in the two file selects. */
function pickFiles() {
  fireEvent.change(screen.getByLabelText("Archivo izquierdo"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Archivo derecho"), {
    target: { value: "2" },
  });
}

/** Minimal `fetch` response for the real file read used by the invalidation test. */
function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

describe("CrossingPanel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    crossingState = null;
    useCrossingFilesMock.mockReturnValue({
      data: [leftFile, rightFile],
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    useCrossingProfileMock.mockImplementation((fileId: number | null) => ({
      data: fileId != null ? profiles[fileId] : undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    useCrossingMock.mockImplementation(() => ({
      data: { crossing: crossingState },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    }));
    proposeMock.mockReset();
    confirmMock.mockReset();
    deleteMock.mockReset();
  });

  // L24: the maintainer reversed the deliberate F5 null ("no oculto sino más
  // bien apagado"). The bar is always there once the files read resolved; with
  // fewer than two files the control is OFF and Datara explains the reason.
  it("keeps the bar visible and off with a single file, and explains why", () => {
    useCrossingFilesMock.mockReturnValue({
      data: [leftFile],
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    const toggle = screen.getByRole("button", {
      name: "Cruzar archivos",
    }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(
      screen.getByText(
        "Necesitas al menos dos archivos en esta sesión para cruzar. Adjunta otro y se habilita.",
      ),
    ).toBeTruthy();
    // The off state is neither a form nor a failure: no picker, no status and
    // no alert region.
    expect(screen.queryByText("Archivo izquierdo")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    // Explaining is always useful, so the guide stays reachable while off.
    fireEvent.click(screen.getByRole("button", { name: "¿Cómo funciona?" }));
    expect(screen.getByText("Cómo cruzar dos archivos")).toBeTruthy();
  });

  it("keeps the bar visible and off with zero files, prompting for the first", () => {
    useCrossingFilesMock.mockReturnValue({
      data: [],
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    const toggle = screen.getByRole("button", {
      name: "Cruzar archivos",
    }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    // The zero-file variant says "el primero": "adjunta otro" reads wrong when
    // there is no file yet.
    expect(
      screen.getByText(
        "Necesitas al menos dos archivos en esta sesión para cruzar. Adjunta el primero y se habilita.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Archivo izquierdo")).toBeNull();
  });

  it("keeps the crossing control enabled with two files, and opens the form", () => {
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    const toggle = screen.getByRole("button", {
      name: "Cruzar archivos",
    }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    openPanel();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Archivo izquierdo")).toBeTruthy();
  });

  it("says it is loading while the session's files are on their way", () => {
    useCrossingFilesMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isPending: true,
      isFetching: true,
      fetchStatus: "fetching",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    // A slow load must not look like "there is no crossing" (L5).
    expect(screen.getByRole("status").textContent).toBe(
      "Cargando archivos del cruce…",
    );
    expect(screen.queryByText("Cruzar archivos")).toBeNull();
  });

  it("says it is loading while the active crossing is on its way", () => {
    useCrossingMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isPending: true,
      isFetching: true,
      fetchStatus: "fetching",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    expect(screen.getByRole("status").textContent).toBe("Cargando cruce…");
  });

  it("shows an error card with a retry when the files query fails (D3)", () => {
    const refetchFiles = vi.fn();
    const refetchCrossing = vi.fn();
    useCrossingFilesMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: true,
      error: new Error("No se pudo listar los archivos"),
      refetch: refetchFiles,
    });
    useCrossingMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: refetchCrossing,
    });
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    expect(screen.getByRole("alert").textContent).toContain(
      "No se pudo cargar el cruce",
    );
    // The server's message stays verbatim, never a rewritten paraphrase.
    expect(screen.getByText("No se pudo listar los archivos")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    // The retry re-runs only the read that failed (R4-2).
    expect(refetchFiles).toHaveBeenCalledTimes(1);
    expect(refetchCrossing).not.toHaveBeenCalled();
  });

  it("keeps the panel usable with an inline warning when only the crossing read fails (R4-1)", () => {
    const refetchFiles = vi.fn();
    const refetchCrossing = vi.fn();
    useCrossingFilesMock.mockReturnValue({
      data: [leftFile, rightFile],
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: refetchFiles,
    });
    useCrossingMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: true,
      error: new Error("No se pudo leer el cruce activo"),
      refetch: refetchCrossing,
    });
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    // The failure is reported, with the server's message verbatim...
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No se pudo cargar el cruce");
    expect(alert.textContent).toContain("No se pudo leer el cruce activo");
    // ...but the crossing entry point survives it (the baseline behaviour):
    // the analyst can still pick files and propose a crossing.
    openPanel();
    expect(screen.getByLabelText("Archivo izquierdo")).toBeTruthy();
    expect(screen.getByLabelText("Archivo derecho")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    // Only the failed crossing read is re-run (R4-2).
    expect(refetchCrossing).toHaveBeenCalledTimes(1);
    expect(refetchFiles).not.toHaveBeenCalled();
  });

  it("pre-selects the proposed columns and the join kind", async () => {
    proposeMock.mockResolvedValue({
      proposal: {
        left_key: "id",
        right_key: "customer_id",
        how: "left",
        reason: "Both datasets share a customer id.",
      },
      code: null,
    } as unknown);
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    fireEvent.click(screen.getByRole("button", { name: "Proponer cruce" }));

    await waitFor(() =>
      expect(
        screen.getByText("El modelo propone cruzar por «id» = «customer_id»."),
      ).toBeTruthy(),
    );
    // The model's reason is secondary detail, allowed next to the proposal.
    expect(screen.getByText("Both datasets share a customer id.")).toBeTruthy();
    // The proposed keys collapse into the Columnas step's summary once the
    // decision is made, so its body (the two selects) is no longer mounted.
    expect(screen.getByText("id = customer_id")).toBeTruthy();
    // The proposal's join kind ("left") is the checked radio of the Tipo de
    // cruce step, which is the active one now that both keys are set.
    expect(
      (screen.getByRole("radio", {
        name: "Todas las filas de la izquierda",
      }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("writes its own copy when the model finds no column", async () => {
    proposeMock.mockResolvedValue({
      proposal: null,
      code: "proposal_not_found",
      reason: "I could not find a shared key between the two datasets.",
    } as unknown);
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    fireEvent.click(screen.getByRole("button", { name: "Proponer cruce" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          "El modelo no encontró una columna para cruzar. Elige las columnas a mano.",
        ),
      ).toBeTruthy(),
    );
    // The server's reason is English prose: it must never be the main message.
    expect(
      screen.queryByText(
        "I could not find a shared key between the two datasets.",
      ),
    ).toBeNull();
    expect(
      (screen.getByLabelText("Columna del archivo izquierdo") as HTMLSelectElement)
        .value,
    ).toBe("");
  });

  it("writes its own copy when the model cannot be consulted", async () => {
    proposeMock.mockResolvedValue({
      proposal: null,
      code: "proposal_unavailable",
      reason: "Missing credentials",
    } as unknown);
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    fireEvent.click(screen.getByRole("button", { name: "Proponer cruce" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          "No se pudo consultar al modelo. Prueba de nuevo o elige las columnas a mano.",
        ),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Missing credentials")).toBeNull();
  });

  it("reports the imbalance of the confirmation exactly as returned", async () => {
    confirmMock.mockResolvedValue({
      ...activeCrossing,
      diagnostics: {
        left_rows: 5,
        right_rows: 4,
        matched_rows: 3,
        left_only_rows: 2,
        right_only_rows: 1,
        result_rows: 6,
      },
    } as unknown);
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    fireEvent.change(screen.getByLabelText("Columna del archivo izquierdo"), {
      target: { value: "name" },
    });
    fireEvent.change(screen.getByLabelText("Columna del archivo derecho"), {
      target: { value: "amount" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar cruce" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          "6 filas en el resultado · 3 coincidencias · 2 quedaron afuera de «a.csv» · 1 quedaron afuera de «b.csv».",
        ),
      ).toBeTruthy(),
    );
    expect(confirmMock).toHaveBeenCalledWith({
      left_file_id: 1,
      right_file_id: 2,
      left_key: "name",
      right_key: "amount",
      how: "inner",
    });
  });

  it("shows the offline notice instead of hiding when the files read is paused (T10)", () => {
    useCrossingFilesMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: true,
      isFetching: false,
      fetchStatus: "paused",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("shows an active crossing with no numbers after a load", () => {
    crossingState = activeCrossing;
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    expect(
      screen.getByText(
        "Cruce activo: «a.csv» y «b.csv» por «id» = «customer_id»",
      ),
    ).toBeTruthy();
    // The stored recipe carries no diagnostics and they are never re-measured.
    expect(screen.queryByText(/filas en el resultado/)).toBeNull();
    expect(screen.queryByText(/coincidencias/)).toBeNull();
  });

  it("removes the active crossing", async () => {
    crossingState = activeCrossing;
    deleteMock.mockImplementation(async () => {
      crossingState = null;
    });
    const view = renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Quitar cruce" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalled());

    view.rerender(<CrossingPanel sessionId="ses-1" />);
    expect(screen.queryByText(/Cruce activo/)).toBeNull();
  });

  it("reports a failed request and keeps the panel usable", async () => {
    proposeMock.mockRejectedValue(new Error("network down"));
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    fireEvent.click(screen.getByRole("button", { name: "Proponer cruce" }));

    await waitFor(() =>
      expect(
        screen.getByText("No se pudo guardar el cruce. Prueba de nuevo."),
      ).toBeTruthy(),
    );
    // The toggle and the controls are still there for a retry.
    expect(
      screen.getByRole("button", { name: "Cruzar archivos" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Proponer cruce" }),
    ).toBeTruthy();
  });

  it("enables the crossing control when a file mutation invalidates the files family", async () => {
    // The network answers "zero files" first and "two files" after the
    // invalidation every file mutation performs (upload/delete/rename/sheet).
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([leftFile, rightFile]));
    vi.stubGlobal("fetch", fetchMock);

    // Drive the panel through the REAL file read, so what gets invalidated is
    // the production query key and not a string this test hardcodes.
    useCrossingFilesMock.mockImplementation(
      (_sessionId: string | null, realHook: (id: string | null) => unknown) =>
        realHook("ses-1"),
    );

    const view = renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // With zero files the bar is present but OFF (L24); the invalidation is
    // what flips the control on. Wait for the first read to resolve, since the
    // bar only exists once it has.
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Cruzar archivos",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true),
    );

    // The real contract the file mutations use (useFiles.ts).
    await act(async () => {
      await view.qc.invalidateQueries({ queryKey: ["files"] });
    });

    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Cruzar archivos",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // T2h-A: a decided step collapses to a one-line summary carrying the real
  // values, and only the next decision stays open (one step at a time).
  it("collapses a decided step to its summary and opens only the next one", () => {
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();

    // Archivos is decided: its summary carries the pair, its body is gone.
    expect(screen.getByText("a.csv ↔ b.csv")).toBeTruthy();
    expect(screen.queryByLabelText("Archivo izquierdo")).toBeNull();
    // Columnas is the active step, so it is the only expanded one.
    expect(
      screen.getByTestId("crossing-step-files").getAttribute("aria-expanded"),
    ).toBe("false");
    expect(
      screen.getByTestId("crossing-step-columns").getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      document.querySelectorAll(
        '[data-testid^="crossing-step-"][aria-expanded="true"]',
      ).length,
    ).toBe(1);
    expect(screen.getByLabelText("Columna del archivo izquierdo")).toBeTruthy();
  });

  // Every step stays revisit-able: a decided step can be reopened and changed.
  it("reopens a decided step so its decision can be changed", () => {
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    expect(screen.queryByLabelText("Archivo derecho")).toBeNull();

    fireEvent.click(screen.getByTestId("crossing-step-files"));
    expect(screen.getByLabelText("Archivo derecho")).toBeTruthy();
  });

  // T2h-B1: the join kind is a radio group, each option reachable by its label.
  it("reaches every join kind by its label", () => {
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    fireEvent.change(screen.getByLabelText("Columna del archivo izquierdo"), {
      target: { value: "name" },
    });
    fireEvent.change(screen.getByLabelText("Columna del archivo derecho"), {
      target: { value: "amount" },
    });

    expect(
      (screen.getByRole("radio", {
        name: "Solo las coincidencias",
      }) as HTMLInputElement).checked,
    ).toBe(true);
    for (const label of [
      "Todas las filas de la izquierda",
      "Todas las filas de la derecha",
      "Todas las filas de ambos",
    ]) {
      const radio = screen.getByRole("radio", { name: label });
      // The icon accompanies the label and is decorative, never a name.
      expect(
        radio.closest("label")?.querySelector('svg[aria-hidden="true"]'),
      ).toBeTruthy();
    }

    fireEvent.click(
      screen.getByRole("radio", { name: "Todas las filas de ambos" }),
    );
    expect(
      (screen.getByRole("radio", {
        name: "Todas las filas de ambos",
      }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  // T2h-C: the bar is the visual summary; the role="status" sentence keeps the
  // exact numbers as the accessible answer.
  it("draws the result bar above the exact sentence", async () => {
    confirmMock.mockResolvedValue({
      ...activeCrossing,
      diagnostics: {
        left_rows: 5,
        right_rows: 4,
        matched_rows: 3,
        left_only_rows: 2,
        right_only_rows: 1,
        result_rows: 6,
      },
    } as unknown);
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    openPanel();
    pickFiles();
    fireEvent.change(screen.getByLabelText("Columna del archivo izquierdo"), {
      target: { value: "name" },
    });
    fireEvent.change(screen.getByLabelText("Columna del archivo derecho"), {
      target: { value: "amount" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar cruce" }));

    await waitFor(() =>
      expect(screen.getByTestId("crossing-result-bar")).toBeTruthy(),
    );
    const bar = screen.getByTestId("crossing-result-bar");
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    const segments = bar.querySelectorAll<HTMLElement>(".d-crossing-seg");
    expect(segments.length).toBe(3);
    // The raw counts size the segments: matches, left-only, right-only.
    expect(segments[0].style.flexGrow).toBe("3");
    expect(segments[1].style.flexGrow).toBe("2");
    expect(segments[2].style.flexGrow).toBe("1");
    // The sentence stays with its exact numbers, as the accessible answer.
    expect(screen.getByRole("status").textContent).toContain(
      "6 filas en el resultado · 3 coincidencias · 2 quedaron afuera de «a.csv» · 1 quedaron afuera de «b.csv».",
    );
  });

  it("shows the crossing guide only after the help button is pressed", () => {
    renderWithProviders(<CrossingPanel sessionId="ses-1" />);

    // Hidden until the analyst asks for it.
    expect(screen.queryByText("Cómo cruzar dos archivos")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "¿Cómo funciona?" }));

    expect(screen.getByText("Cómo cruzar dos archivos")).toBeTruthy();
    expect(
      screen.getByText(
        "Elige el archivo izquierdo y el archivo derecho: son los dos que quieres cruzar.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Pulsa «Proponer cruce» y Datara propone por qué columna cruzarlos. Puedes cambiar la columna cuando quieras.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Elige el tipo de cruce: «Solo las coincidencias» deja únicamente las filas que existen en los dos archivos, y «Todas las filas…» conserva las de uno o de los dos lados.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Pulsa «Confirmar cruce»: Datara te dice cuántas filas quedaron en el resultado y cuántas afuera de cada lado. Desde ahí puedes preguntar sobre el cruce.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Siempre hay un cruce activo por sesión: puedes cambiarlo o quitarlo cuando quieras.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByText("Cómo cruzar dos archivos")).toBeNull();
  });
});
