import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  renderHook,
  act,
  waitFor,
  screen,
  fireEvent,
} from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  focusManager,
  onlineManager,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderWithProviders } from "./test-utils";
import {
  useUpdateFilePrivacy,
  useUpdateSessionPrivacy,
} from "../queries/usePrivacy";
import { PrivacyPanel } from "../components/PrivacyPanel";
import {
  FilePrivacySelect,
  PrivacyLevelSelect,
} from "../components/PrivacySelect";
import { PRIVACY_LEVEL_DESCRIPTIONS } from "../lib/privacy";

/** QueryClient wrapper for the hook-level tests (mirrors useFiles.test.tsx). */
function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return wrapper;
}

/** Minimal fetch Response shape the api client reads (ok/status/json). */
function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** Route a mocked fetch by "METHOD url" and record every call. */
function mockFetch(routes: Record<string, (init: RequestInit) => unknown>) {
  return vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const handler = routes[`${method} ${url}`];
    if (!handler) throw new Error(`Unhandled request: ${method} ${url}`);
    return jsonResponse(handler(init));
  });
}

const sessionPrivacy = {
  session_id: "ses-1",
  privacy_level: "full",
  levels: ["full", "aggregates", "schema", "masked"],
  files: [
    {
      file_id: 42,
      filename: "ventas.csv",
      privacy_level: "masked",
      effective_level: "masked",
      column_aliases: null,
    },
  ],
};

/** T2e fixture: a session level plus files whose effective levels differ. */
const mixedPrivacy = {
  session_id: "ses-1",
  privacy_level: "aggregates",
  levels: ["full", "aggregates", "schema", "masked"],
  files: [
    {
      file_id: 1,
      filename: "ventas.csv",
      privacy_level: "full",
      effective_level: "full",
      column_aliases: null,
    },
    {
      file_id: 2,
      filename: "stock.xlsx",
      privacy_level: null,
      effective_level: "schema",
      column_aliases: null,
    },
    {
      file_id: 3,
      filename: "precios.csv",
      privacy_level: "masked",
      effective_level: "masked",
      column_aliases: null,
    },
  ],
};

const preview = {
  profiles: [
    {
      file_id: 42,
      filename: "clientes-2026.xlsx",
      format: "xlsx",
      path: "dataset_1.xlsx",
      row_count: 2,
      sheet_index: 0,
      profile: {
        columns: [{ name: "nombre", dtype: "object" }],
        stats: {},
        sample: [{ nombre: "Xxxxx" }],
      },
    },
  ],
  unprofiled_files: [],
};

describe("privacy mutations", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("useUpdateFilePrivacy sends the level as a PATCH body", async () => {
    const fetchMock = mockFetch({
      "PATCH /api/files/42/privacy": () => sessionPrivacy.files[0],
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useUpdateFilePrivacy(), {
      wrapper: makeWrapper(),
    });

    await act(async () => {
      await result.current.mutateAsync({ fileId: 42, privacyLevel: "schema" });
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/files/42/privacy");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({
      privacy_level: "schema",
    });
  });

  it("useUpdateFilePrivacy sends null to clear the override (inherit)", async () => {
    const fetchMock = mockFetch({
      "PATCH /api/files/42/privacy": () => sessionPrivacy.files[0],
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useUpdateFilePrivacy(), {
      wrapper: makeWrapper(),
    });

    await act(async () => {
      await result.current.mutateAsync({ fileId: 42, privacyLevel: null });
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ privacy_level: null });
  });

  it("useUpdateSessionPrivacy sends the level as a PUT body", async () => {
    const fetchMock = mockFetch({
      "PUT /api/sessions/ses-1/privacy": () => sessionPrivacy,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useUpdateSessionPrivacy(), {
      wrapper: makeWrapper(),
    });

    await act(async () => {
      await result.current.mutateAsync({
        sessionId: "ses-1",
        privacyLevel: "aggregates",
      });
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/sessions/ses-1/privacy");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({
      privacy_level: "aggregates",
    });
  });
});

describe("PrivacyPanel", () => {
  let fetchMock: ReturnType<typeof mockFetch>;

  beforeEach(() => {
    fetchMock = mockFetch({
      "GET /api/sessions/ses-1/privacy": () => sessionPrivacy,
      "GET /api/sessions/ses-1/privacy/preview": () => preview,
      "PUT /api/sessions/ses-1/privacy": () => sessionPrivacy,
      "PATCH /api/files/42/privacy": () => sessionPrivacy.files[0],
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the session and per-file selectors from the session privacy", async () => {
    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    // Wait for the loaded rows: the session selector renders before the query
    // resolves, the per-file selector only appears once it has.
    const fileSelect = await screen.findByLabelText(
      "Privacidad de ventas.csv",
    );
    expect((fileSelect as HTMLSelectElement).value).toBe("masked");

    const sessionSelect = screen.getByLabelText(
      "Nivel de privacidad de la sesión",
    );
    expect((sessionSelect as HTMLSelectElement).value).toBe("full");
    // The inherit option is offered for a file override.
    expect(
      screen.getByRole("option", { name: "Heredar de la sesión" }),
    ).toBeTruthy();
  });

  it("changing a file selector sends the PATCH for that file", async () => {
    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    const fileSelect = await screen.findByLabelText("Privacidad de ventas.csv");
    fireEvent.change(fileSelect, { target: { value: "inherit" } });

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) =>
          url === "/api/files/42/privacy" &&
          (init as RequestInit).method === "PATCH",
      );
      expect(call).toBeTruthy();
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({
        privacy_level: null,
      });
    });
  });

  it("changing the session selector sends the session PUT", async () => {
    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    const sessionSelect = await screen.findByLabelText(
      "Nivel de privacidad de la sesión",
    );
    fireEvent.change(sessionSelect, { target: { value: "aggregates" } });

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) =>
          url === "/api/sessions/ses-1/privacy" &&
          (init as RequestInit).method === "PUT",
      );
      expect(call).toBeTruthy();
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({
        privacy_level: "aggregates",
      });
    });
  });

  it("keeps the raw payload behind a second 'Ver como JSON' disclosure", async () => {
    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    // R4-001: the viewer is offered only once the panel has data, so the
    // first read has to resolve before the disclosure exists.
    await screen.findByLabelText("Nivel de privacidad de la sesión");
    // The human summary is the first layer: opening it must not expose JSON.
    fireEvent.click(screen.getByRole("button", { name: "Ver qué se envía" }));
    const jsonButton = await screen.findByRole("button", {
      name: "Ver como JSON",
    });
    expect(jsonButton.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("privacy-preview")).toBeNull();

    fireEvent.click(jsonButton);
    const pre = await screen.findByTestId("privacy-preview");
    expect(pre.textContent).toContain("clientes-2026.xlsx");
    expect(pre.textContent).toContain("dataset_1.xlsx");
  });

  it("asks for the outgoing payload only where its result is shown (R4-002)", async () => {
    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );
    await screen.findByLabelText("Nivel de privacidad de la sesión");
    const previewCalls = () =>
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/preview"),
      );

    // The human summary is derived from the session privacy payload, so
    // opening it must not fire the preview request at all (R4-003).
    fireEvent.click(screen.getByRole("button", { name: "Ver qué se envía" }));
    await screen.findByRole("button", { name: "Ver como JSON" });
    expect(previewCalls()).toHaveLength(0);

    // The request now fires in the layer that shows its loading, error and
    // offline cards, so a degraded preview endpoint can never be silent
    // (R4-002).
    fireEvent.click(screen.getByRole("button", { name: "Ver como JSON" }));
    await screen.findByTestId("privacy-preview");
    expect(previewCalls()).toHaveLength(1);
  });

  it("says it is loading while the session privacy is on its way", () => {
    // A query that never resolves keeps the panel in its pending state.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );

    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    expect(screen.getByRole("status").textContent).toBe(
      "Cargando privacidad…",
    );
    // A pending query is not "this session has no files" (D3).
    expect(screen.queryByText("No hay archivos en esta sesión.")).toBeNull();
    // T2e consistency: while the first read is in flight the level is just as
    // unknown as it is after a failed first read, so the panel must not
    // assert one. It used to read the absent value as "full" and render
    // "Completo" with its description, which is a claim it cannot back.
    expect(
      screen.queryByLabelText("Nivel de privacidad de la sesión"),
    ).toBeNull();
    expect(screen.queryByText(/Se envía todo el perfil/)).toBeNull();
    // R4-001: the same rule covers the outgoing summary. With no data the
    // file list falls back to empty, so opening the summary would claim
    // "Se enviarán 0 archivos al proveedor del modelo" — telling the analyst
    // nothing leaves the machine when the truth is unknown.
    expect(screen.queryByText("Ver qué se envía")).toBeNull();
    expect(screen.queryByText(/Se enviarán 0 archivos/)).toBeNull();
  });

  it("says it is loading while the outgoing preview is on its way", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/preview")) return new Promise(() => {});
        return jsonResponse(sessionPrivacy);
      }),
    );

    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );
    await screen.findByLabelText("Privacidad de ventas.csv");

    fireEvent.click(screen.getByRole("button", { name: "Ver qué se envía" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Ver como JSON" }),
    );

    expect(screen.getByRole("status").textContent).toBe(
      "Cargando vista previa…",
    );
  });

  it("shows the offline notice instead of the empty state while paused (T10)", () => {
    // The exact live-validated shape: offline, React Query PAUSES the query
    // (pending, not fetching, not failed) and it must not read as empty.
    onlineManager.setOnline(false);
    try {
      renderWithProviders(
        <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
      );

      expect(screen.getByText("Sin conexión")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
      // T2e: without data the panel must not assert a session level.
      expect(
        screen.queryByLabelText("Nivel de privacidad de la sesión"),
      ).toBeNull();
      expect(screen.queryByText("No hay archivos en esta sesión.")).toBeNull();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("shows the shared empty state when the session has no files", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        "GET /api/sessions/ses-1/privacy": () => ({
          ...sessionPrivacy,
          files: [],
        }),
      }),
    );

    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    expect(
      await screen.findByText("No hay archivos en esta sesión."),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the level and rows and shows StaleDataNotice when a revalidation fails (T2e)", async () => {
    // The repo's stale rule (F7): a failed revalidation over data that is
    // already on screen is NOT an error. The old data stays and one line says
    // it is old. Pinned before the T2e fix as "the error card hides rows".
    let fail = false;
    vi.stubGlobal(
      "fetch",
      mockFetch({
        "GET /api/sessions/ses-1/privacy": () => {
          if (fail) throw new Error("network down");
          return sessionPrivacy;
        },
      }),
    );

    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );
    await screen.findByLabelText("Privacidad de ventas.csv");

    fail = true;
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    expect(
      await screen.findByText(
        "Sin actualizar: no se pudieron consultar datos nuevos.",
      ),
    ).toBeTruthy();
    // The cached level and rows stay visible next to the notice.
    expect(
      screen.getByLabelText("Nivel de privacidad de la sesión"),
    ).toBeTruthy();
    expect(screen.getByLabelText("Privacidad de ventas.csv")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("derives the human summary from the level mix in privacy.data (T2e)", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        "GET /api/sessions/ses-1/privacy": () => mixedPrivacy,
        "GET /api/sessions/ses-1/privacy/preview": () => preview,
      }),
    );

    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );
    await screen.findByLabelText("Privacidad de ventas.csv");

    fireEvent.click(screen.getByRole("button", { name: "Ver qué se envía" }));

    expect(screen.getByText(/Se enviarán/).textContent).toBe(
      "Se enviarán 3 archivos al proveedor del modelo.",
    );
    // One row per level present, with its count and the board's literal copy.
    expect(screen.getByText("Completo · 1 archivo")).toBeTruthy();
    expect(screen.getByText("Solo esquema · 1 archivo")).toBeTruthy();
    expect(screen.getByText("Enmascarado · 1 archivo")).toBeTruthy();
    expect(
      screen.getByText(PRIVACY_LEVEL_DESCRIPTIONS.full),
    ).toBeTruthy();
    expect(
      screen.getByText(PRIVACY_LEVEL_DESCRIPTIONS.schema),
    ).toBeTruthy();
    expect(
      screen.getByText(PRIVACY_LEVEL_DESCRIPTIONS.masked),
    ).toBeTruthy();
  });

  it("flags a file that ships full with a warning row (T2e)", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        "GET /api/sessions/ses-1/privacy": () => mixedPrivacy,
        "GET /api/sessions/ses-1/privacy/preview": () => preview,
      }),
    );

    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );
    await screen.findByLabelText("Privacidad de ventas.csv");

    fireEvent.click(screen.getByRole("button", { name: "Ver qué se envía" }));

    expect(screen.getByText("Un archivo se envía completo")).toBeTruthy();
    expect(
      screen.getByText(/ventas\.csv incluye valores de muestra y filas\./),
    ).toBeTruthy();
    expect(
      screen.getByText(/Cámbialo a Agregados o Enmascarado/),
    ).toBeTruthy();
  });

  it("shows a decorative exposure meter per row and marks inherited files (T2e)", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        "GET /api/sessions/ses-1/privacy": () => mixedPrivacy,
        "GET /api/sessions/ses-1/privacy/preview": () => preview,
      }),
    );

    const { container } = renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );
    await screen.findByLabelText("Privacidad de ventas.csv");

    // 4 dots = full, 2 = schema, 1 = masked; each meter is `aria-hidden`.
    expect(container.querySelectorAll('[data-filled="4"]').length).toBe(1);
    expect(container.querySelectorAll('[data-filled="2"]').length).toBe(1);
    expect(container.querySelectorAll('[data-filled="1"]').length).toBe(1);
    // Only the file with `privacy_level: null` inherits.
    expect(screen.getAllByText("según la sesión").length).toBe(1);
  });

  it("shows an error card with a retry when the privacy query fails", async () => {
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      mockFetch({
        "GET /api/sessions/ses-1/privacy": () => {
          attempts += 1;
          if (attempts === 1) throw new Error("network down");
          return sessionPrivacy;
        },
      }),
    );

    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("No se pudo cargar la privacidad de la sesión.")).toBeTruthy();
    // T2e: no data on screen, so the card owns the surface and no level is
    // asserted (the old code fabricated "Completo" here).
    expect(
      screen.queryByLabelText("Nivel de privacidad de la sesión"),
    ).toBeNull();
    // A failed query is never an empty session.
    expect(screen.queryByText("No hay archivos en esta sesión.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));

    // The retry re-runs the query: the loaded rows appear and the field returns.
    expect(
      await screen.findByLabelText("Privacidad de ventas.csv"),
    ).toBeTruthy();
    expect(
      screen.getByLabelText("Nivel de privacidad de la sesión"),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("PrivacySelect variant", () => {
  it("renders the bare select when no variant is passed (legacy light screens)", () => {
    const { container } = renderWithProviders(
      <>
        <PrivacyLevelSelect
          value="full"
          onChange={() => {}}
          label="Nivel de privacidad de la sesión"
        />
        <FilePrivacySelect fileId={1} sessionId={null} filename="ventas.csv" />
      </>,
    );

    const selects = container.querySelectorAll("select");
    expect(selects.length).toBe(2);
    selects.forEach((select) => {
      // No wrapper span, no inline style, no chevron: FilesView is untouched.
      expect(select.className).toBe("");
      expect(select.getAttribute("style")).toBeNull();
      expect(select.parentElement?.tagName).toBe("DIV");
    });
    expect(container.querySelector(".d-select-wrap")).toBeNull();
    expect(container.querySelector("svg")).toBeNull();
  });

  it("adds the Dark Cockpit shell only when the cockpit variant is requested", () => {
    const { container } = renderWithProviders(
      <PrivacyLevelSelect
        value="full"
        onChange={() => {}}
        label="Nivel de privacidad de la sesión"
        variant="cockpit"
      />,
    );

    const select = container.querySelector("select");
    expect(select?.className).toBe("d-select");
    expect(select?.parentElement?.tagName).toBe("SPAN");
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("frames the session select full width in the shared wrapper (T2i)", () => {
    const { container } = renderWithProviders(
      <PrivacyLevelSelect
        value="full"
        onChange={() => {}}
        label="Nivel de privacidad de la sesión"
        variant="cockpit"
      />,
    );

    const wrap = container.querySelector(".d-select-wrap") as HTMLElement;
    expect(wrap?.tagName).toBe("SPAN");
    // Full-width mode carries the base class only, with no inline modifier.
    expect(wrap.className).toBe("d-select-wrap");
    expect(wrap.querySelector("select")?.className).toBe("d-select");
    expect(wrap.querySelector("svg")).toBeTruthy();
  });

  it("frames the per-file select in inline mode in the shared wrapper (T2i)", () => {
    const { container } = renderWithProviders(
      <FilePrivacySelect
        fileId={1}
        sessionId={null}
        filename="ventas.csv"
        variant="cockpit"
      />,
    );

    const wrap = container.querySelector(".d-select-wrap") as HTMLElement;
    // Inline mode carries the base class plus the inline modifier, so the
    // control sizes to the row instead of the panel.
    expect(wrap.className).toBe("d-select-wrap d-select-wrap-inline");
    expect(wrap.querySelector("svg")).toBeTruthy();
  });
});
