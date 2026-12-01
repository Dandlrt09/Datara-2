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

  it("renders the outgoing preview the server returns", async () => {
    renderWithProviders(
      <PrivacyPanel sessionId="ses-1" open onClose={() => {}} />,
    );

    // The preview is lazy until the viewer is opened.
    fireEvent.click(screen.getByRole("button", { name: "Ver qué se envía" }));

    const pre = await screen.findByTestId("privacy-preview");
    expect(pre.textContent).toContain("clientes-2026.xlsx");
    expect(pre.textContent).toContain("dataset_1.xlsx");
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

  it("hides the cached rows when a revalidation fails (R3-suggestion-2)", async () => {
    // The exact pre-existing shape: the first read succeeded, so the file rows
    // are cached; the next revalidation fails. The error card must not render
    // next to rows that may be stale.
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

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByLabelText("Privacidad de ventas.csv")).toBeNull();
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
    // A failed query is never an empty session.
    expect(screen.queryByText("No hay archivos en esta sesión.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));

    // The retry re-runs the query: the loaded rows appear.
    expect(
      await screen.findByLabelText("Privacidad de ventas.csv"),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
