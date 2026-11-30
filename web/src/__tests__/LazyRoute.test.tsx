/* F7 / T11 — a code-split route whose chunk cannot be fetched.
 *
 * The defect found in live validation: with the network cut, the dynamic
 * `import()` of a route chunk rejects, the rejection tears the React tree down
 * and the analyst gets a blank page with no sidebar and no message. `LazyRoute`
 * keeps the failure inside the route and offers a retry that re-runs the import.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import type { ComponentType } from "react";
import { LazyRoute } from "../components/LazyRoute";
import { RouteErrorBoundary } from "../components/ErrorCard";

const CHUNK_ERROR = new TypeError(
  "Failed to fetch dynamically imported module: /assets/X.js",
);

const CONTENT = () => <div>contenido cargado</div>;

describe("LazyRoute (F7 / T11)", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the warning card instead of the view when the chunk cannot be fetched", async () => {
    const load = vi.fn().mockRejectedValue(CHUNK_ERROR);

    render(<LazyRoute viewName="Chat" load={load} />);

    expect(
      await screen.findByText("No se pudo cargar esta pantalla"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    // The failed view (and anything it would render) is not on screen.
    expect(screen.queryByText("contenido cargado")).toBeNull();
  });

  it("logs the failure once, with the view name", async () => {
    const load = vi.fn().mockRejectedValue(CHUNK_ERROR);

    render(<LazyRoute viewName="Ajustes" load={load} />);

    await screen.findByText("No se pudo cargar esta pantalla");
    const named = vi
      .mocked(console.error)
      .mock.calls.map((call) => String(call[0]))
      .filter((message) => message.includes("Ajustes"));
    expect(named).toHaveLength(1);
  });

  it("re-runs the import on retry and shows the view when it resolves", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(CHUNK_ERROR)
      .mockResolvedValueOnce({ default: CONTENT });

    render(<LazyRoute viewName="Chat" load={load} />);

    await screen.findByText("No se pudo cargar esta pantalla");
    expect(load).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));

    expect(await screen.findByText("contenido cargado")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("No se pudo cargar esta pantalla")).toBeNull();
  });

  it("shows the view and never the card when the import resolves first", async () => {
    const load = vi.fn().mockResolvedValue({ default: CONTENT });

    render(<LazyRoute viewName="Chat" load={load} />);

    expect(await screen.findByText("contenido cargado")).toBeTruthy();
    expect(screen.queryByText("No se pudo cargar esta pantalla")).toBeNull();
  });

  it("shows the loading fallback while the import is in flight", async () => {
    let resolveLoad!: (value: { default: ComponentType }) => void;
    const load = vi.fn(
      () =>
        new Promise<{ default: ComponentType }>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    render(<LazyRoute viewName="Chat" load={load} />);

    expect(screen.getByRole("status").textContent).toBe("Cargando la pantalla…");

    await act(async () => {
      resolveLoad({ default: CONTENT });
    });

    expect(await screen.findByText("contenido cargado")).toBeTruthy();
  });

  it("keeps the surrounding shell mounted when the chunk fails", async () => {
    const load = vi.fn().mockRejectedValue(CHUNK_ERROR);

    render(
      <div>
        <nav>sidebar</nav>
        <LazyRoute viewName="Chat" load={load} />
      </div>,
    );

    expect(
      await screen.findByText("No se pudo cargar esta pantalla"),
    ).toBeTruthy();
    // The whole point of T11: the failure stays inside the route.
    expect(screen.getByText("sidebar")).toBeTruthy();
  });

  it("lets a render error reach the route error boundary, not the load card", async () => {
    const Boom = () => {
      throw new Error("render boom");
    };
    const load = vi.fn().mockResolvedValue({ default: Boom });

    render(
      <RouteErrorBoundary viewName="Chat">
        <LazyRoute viewName="Chat" load={load} />
      </RouteErrorBoundary>,
    );

    expect(await screen.findByText("Error en Chat")).toBeTruthy();
    expect(screen.queryByText("No se pudo cargar esta pantalla")).toBeNull();
  });
});
