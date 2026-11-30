/* F7-advisories / T6 — the chart's dynamic import cannot be fetched.
 *
 * `PlotlyChart` lazy-imports plotly.js-dist-min. Before this front, a rejected
 * import (offline, or a cut mid-navigation) rejected the effect's promise and
 * the chart silently stayed blank: an empty box, a disabled PNG button and no
 * message. The component now catches the rejection, says what happened and
 * offers a retry that re-runs the import.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// `vi.hoisted` so the factory (hoisted above the imports) can count attempts.
const attempts = vi.hoisted(() => ({ count: 0 }));

vi.mock("plotly.js-dist-min", () => {
  attempts.count += 1;
  throw new TypeError(
    "Failed to fetch dynamically imported module: /assets/plotly-abc.js",
  );
});

import PlotlyChart from "../components/PlotlyChart";

const FIGURE = { data: [{ type: "bar", x: ["a"], y: [1] }], layout: {} };

describe("PlotlyChart import failure (T6)", () => {
  beforeEach(() => {
    attempts.count = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says the chart could not be loaded instead of leaving a blank box", async () => {
    render(<PlotlyChart plotlyJson={FIGURE} />);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("No se pudo cargar el gráfico")).toBeTruthy();
    // No chart to export: the download button is not offered.
    expect(screen.queryByText("Descargar PNG")).toBeNull();
  });

  it("re-runs the import on retry", async () => {
    render(<PlotlyChart plotlyJson={FIGURE} />);

    await screen.findByRole("alert");
    expect(attempts.count).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));

    // Still offline: the honest card stays, and the import was attempted again.
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(attempts.count).toBe(2);
  });
});
