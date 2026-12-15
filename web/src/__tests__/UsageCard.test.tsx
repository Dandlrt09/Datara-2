/* Tests for the monthly consumption card (T4, repainted in T7b.5). The
 * `useUsage` query and the settings query are stubbed at their seams;
 * assertions check what the user sees: the twelve-month cost series with its
 * two ways of picking a month (the `<select>` and the clickable bars), the
 * incoming and outgoing tokens kept apart, the deltas computed against the
 * previous month, and the honest "costo no disponible" of a month the server
 * could not price — never a partial sum, never a zero. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { PreferencesProvider } from "../lib/preferences";
import UsageCard from "../components/UsageCard";
import type { Usage, UsageMonth } from "../queries/useUsage";

const { usageMock, settingsMock } = vi.hoisted(() => ({
  usageMock: vi.fn(),
  settingsMock: vi.fn(),
}));

vi.mock("../queries/useUsage", () => ({
  useUsage: () => usageMock(),
}));
vi.mock("../queries/useSettings", () => ({
  useSettings: () => settingsMock(),
}));

const TWO_MONTHS: Usage = {
  months: [
    {
      month: "2026-10",
      tokens_in: 1000,
      tokens_out: 500,
      cost_usd: 1.25,
      cost_known: true,
      analyses: 3,
      archives: 1,
    },
    {
      month: "2026-09",
      tokens_in: 200,
      tokens_out: 100,
      cost_usd: null,
      cost_known: false,
      analyses: 1,
      archives: 0,
    },
  ],
};

/** Three months whose costs halve, plus an unpriced one: the shape the bar
 * heights have to follow. */
const SCALED: Usage = {
  months: [
    {
      month: "2026-10",
      tokens_in: 1000,
      tokens_out: 500,
      cost_usd: 0.1,
      cost_known: true,
      analyses: 3,
      archives: 1,
    },
    {
      month: "2026-09",
      tokens_in: 800,
      tokens_out: 400,
      cost_usd: 0.05,
      cost_known: true,
      analyses: 2,
      archives: 1,
    },
    {
      month: "2026-08",
      tokens_in: 600,
      tokens_out: 300,
      cost_usd: null,
      cost_known: false,
      analyses: 1,
      archives: 0,
    },
  ],
};

/** One priced month: a fresh install's first look at the section. Nothing to
 * compare against and no series to draw a shape from. */
const ONE_MONTH: Usage = {
  months: [
    {
      month: "2026-10",
      tokens_in: 1000,
      tokens_out: 500,
      cost_usd: 1.25,
      cost_known: true,
      analyses: 3,
      archives: 1,
    },
  ],
};

/** Twelve months, the API's own ceiling, newest first. */
function twelveMonths(): Usage {
  const months: UsageMonth[] = [];
  for (let index = 0; index < 12; index += 1) {
    months.push({
      month: new Date(Date.UTC(2026, 11 - index, 1)).toISOString().slice(0, 7),
      tokens_in: 1000 + index,
      tokens_out: 100 + index,
      cost_usd: 0.1 + index * 0.01,
      cost_known: true,
      analyses: index + 1,
      archives: index,
    });
  }
  return { months };
}

function renderCard(
  data: Usage | undefined,
  state: {
    isLoading?: boolean;
    isError?: boolean;
    isPaused?: boolean;
    error?: Error | null;
  } = {},
) {
  const refetch = vi.fn();
  usageMock.mockReturnValue({
    data,
    isLoading: state.isLoading ?? false,
    isPending: state.isLoading === true || state.isPaused === true,
    isFetching: state.isLoading ?? false,
    fetchStatus: state.isPaused
      ? "paused"
      : state.isLoading
        ? "fetching"
        : "idle",
    isError: state.isError ?? false,
    error: state.error ?? null,
    refetch,
  });
  const utils = renderWithProviders(
    <PreferencesProvider>
      <UsageCard />
    </PreferencesProvider>,
  );
  return { ...utils, refetch };
}

/** The month selector (one per card). */
function selector() {
  return screen.getByLabelText("Mes") as HTMLSelectElement;
}

/** Switch the visible month through the selector. */
function pickMonth(month: string) {
  fireEvent.change(selector(), { target: { value: month } });
}

/** Every bar of the series, in DOM order (newest first). A bar is a real
 * `<button>` carrying `aria-pressed`, which is what makes the keyboard work
 * and what the two selection paths share. */
function bars(): HTMLButtonElement[] {
  // `queryAll…` and not `getAll…`: a one-month card renders no chart and
  // therefore no button at all, and "no bars" is a result, not a setup error.
  return screen
    .queryAllByRole("button")
    .filter((button) => button.hasAttribute("aria-pressed")) as HTMLButtonElement[];
}

function barFor(label: RegExp): HTMLButtonElement {
  return screen.getByRole("button", { name: label }) as HTMLButtonElement;
}

/** The rendered height of a bar, as the inline style carries it. */
function barHeight(bar: HTMLButtonElement): string {
  const element = bar.querySelector(".d-usage-bar") as HTMLElement;
  return element.style.height;
}

/** The `<dd>` value of one metric cell: the label's next sibling. */
function cellValue(block: HTMLElement, label: string): string {
  return within(block).getByText(label).nextSibling?.textContent ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  settingsMock.mockReturnValue({
    data: { user_id: 1, number_format: "es", currency_symbol: "US$" },
    isLoading: false,
    isPending: false,
    isFetching: false,
    fetchStatus: "idle",
    isError: false,
    error: null,
  });
});

describe("UsageCard", () => {
  it("defaults to the newest month and shows its metrics", () => {
    renderCard(TWO_MONTHS);
    expect(selector().value).toBe("2026-10");
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    expect(block.getByText("1.000")).toBeTruthy();
    expect(block.getByText("500")).toBeTruthy();
    expect(block.getByText("3")).toBeTruthy();
    expect(block.getByText("US$ 1,2500")).toBeTruthy();
  });

  it("labels the available months in Spanish for the selector", () => {
    renderCard(TWO_MONTHS);
    const options = within(selector()).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Octubre 2026",
      "Septiembre 2026",
    ]);
  });

  it("shows only the chosen month when the user switches", () => {
    renderCard(TWO_MONTHS);
    pickMonth("2026-09");

    const september = within(screen.getByRole("group", { name: "2026-09" }));
    expect(september.getByText("200")).toBeTruthy();
    expect(september.getByText("100")).toBeTruthy();
    // The other month is gone, not stacked below.
    expect(screen.queryByRole("group", { name: "2026-10" })).toBeNull();
    expect(screen.queryByText("1.000")).toBeNull();
  });

  it("says 'costo no disponible' instead of a number for an unpriced month", () => {
    renderCard(TWO_MONTHS);
    pickMonth("2026-09");

    const september = within(screen.getByRole("group", { name: "2026-09" }));
    expect(september.getByText("costo no disponible")).toBeTruthy();
    // Never a partial sum presented as a total.
    expect(september.queryByText(/US\$/)).toBeNull();
  });

  it("honours the currency preference for a priced month", () => {
    settingsMock.mockReturnValue({
      data: { user_id: 1, number_format: "es", currency_symbol: "none" },
      isLoading: false,
      error: null,
    });
    renderCard(TWO_MONTHS);
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    expect(block.getByText("1,2500")).toBeTruthy();
  });

  it("shows the current empty month as a known zero cost", () => {
    renderCard({
      months: [
        {
          month: "2026-10",
          tokens_in: 0,
          tokens_out: 0,
          cost_usd: 0.0,
          cost_known: true,
          analyses: 0,
          archives: 0,
        },
      ],
    });
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    expect(block.getByText("US$ 0,0000")).toBeTruthy();
    expect(screen.queryByText("costo no disponible")).toBeNull();
  });

  it("shows the stored analyses of each month", () => {
    // S2: "tokens, costo y análisis guardados por mes" — the saved analyses
    // (archives) are part of the panel, not only the executed ones.
    renderCard(TWO_MONTHS);
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    expect(block.getByText("Guardados")).toBeTruthy();
    expect(block.getByText("Guardados").nextSibling?.textContent).toBe("1");
  });

  // ------------------------------------------------------------------ //
  // T7b.5 / S-B5: the twelve-month series                              //
  // ------------------------------------------------------------------ //

  it("draws one bar per returned month, never a month of its own", () => {
    renderCard(twelveMonths());
    expect(bars()).toHaveLength(12);
    expect(bars().every((bar) => bar.type === "button")).toBe(true);
  });

  it("caps the series at the months the API returns", () => {
    renderCard(TWO_MONTHS);
    expect(bars()).toHaveLength(2);
    // A month the payload does not carry has no bar and no placeholder.
    expect(screen.queryByRole("button", { name: /Marzo 2026/ })).toBeNull();
  });

  it("scales each known bar to the biggest month and keeps an unknown one flat", () => {
    renderCard(SCALED);
    const [october, september, august] = bars();
    expect(barHeight(october)).toBe("100px");
    expect(barHeight(september)).toBe("50px");
    // No invented height: the unpriced month is a fixed, marked sliver.
    expect(barHeight(august)).toBe("24px");
    expect(august.className).toContain("d-usage-col--unknown");
    expect(october.className).not.toContain("d-usage-col--unknown");
  });

  it("keeps a known zero month visible and an unknown one honest", () => {
    renderCard({
      months: [
        {
          month: "2026-10",
          tokens_in: 10,
          tokens_out: 1,
          cost_usd: 0,
          cost_known: true,
          analyses: 0,
          archives: 0,
        },
        {
          month: "2026-09",
          tokens_in: 5,
          tokens_out: 1,
          cost_usd: null,
          cost_known: false,
          analyses: 0,
          archives: 0,
        },
      ],
    });
    const [october, september] = bars();
    expect(barHeight(october)).toBe("2px");
    expect(barHeight(september)).toBe("24px");
  });

  it("renders the month detail alone, with no chart, when the series is one month", () => {
    // A single month has no shape to draw: one bar stretched over the whole
    // width said nothing and squeezed its own label.
    renderCard(ONE_MONTH);
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    expect(block.getByText("US$ 1,2500")).toBeTruthy();
    expect(bars()).toHaveLength(0);
    expect(screen.queryByText("Costo por mes")).toBeNull();
    expect(screen.queryByLabelText("Mes")).toBeNull();
    expect(document.querySelector(".d-usage-chart")).toBeNull();
  });

  it("says once that there is no earlier month instead of repeating it per field", () => {
    // The empty-state-of-comparison case: five "sin comparación" lines read as
    // noise, so the fact is stated once and the cells stay clean.
    renderCard(ONE_MONTH);
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    expect(block.queryAllByText("sin comparación")).toHaveLength(0);
    expect(
      block.getAllByText("No hay un mes anterior para comparar."),
    ).toHaveLength(1);
    // The average is not a delta: it stays.
    expect(block.getByText("promedio US$ 0,4167 cada uno")).toBeTruthy();
  });

  it("asks for one column per month, so a short series never stretches", () => {
    renderCard(TWO_MONTHS);
    expect(bars()).toHaveLength(2);
    const series = screen.getByRole("group", { name: /^Costo por mes/ });
    // The count comes from the payload: the grid asks for exactly that many
    // capped columns instead of one bar inflated to the full width.
    expect(series.style.getPropertyValue("--d-usage-cols")).toBe("2");
    // The title and the month unit share one row; the cap sentence does not
    // push them apart.
    const headRow = screen.getByRole("heading", {
      level: 3,
      name: "Costo por mes",
    }).parentElement as HTMLElement;
    expect(headRow.className).toContain("d-usage-chart-head");
    expect(within(headRow).getByLabelText("Mes")).toBeTruthy();
    expect(headRow.textContent).not.toContain("Doce meses");
  });

  it("hides the legend when it has nothing to explain", () => {
    // Every month carries a cost: no hatch to explain, so the legend that only
    // describes bars is noise.
    renderCard(twelveMonths());
    expect(screen.queryByText("Mes elegido")).toBeNull();
    expect(screen.queryByText("Con costo conocido")).toBeNull();
    expect(screen.queryByText("Costo no disponible")).toBeNull();
  });

  it("picks the month from a bar and updates the selector and the detail", () => {
    renderCard(TWO_MONTHS);
    fireEvent.click(barFor(/^Septiembre 2026/));

    expect(selector().value).toBe("2026-09");
    expect(
      within(screen.getByRole("group", { name: "2026-09" })).getByText("200"),
    ).toBeTruthy();
    expect(barFor(/^Septiembre 2026/).getAttribute("aria-pressed")).toBe("true");
    expect(barFor(/^Octubre 2026/).getAttribute("aria-pressed")).toBe("false");
  });

  it("picks the month from the selector and marks the matching bar", () => {
    renderCard(TWO_MONTHS);
    pickMonth("2026-09");

    expect(barFor(/^Septiembre 2026/).getAttribute("aria-pressed")).toBe("true");
    expect(barFor(/^Octubre 2026/).getAttribute("aria-pressed")).toBe("false");
  });

  it("marks the newest month as chosen before any interaction", () => {
    renderCard(TWO_MONTHS);
    expect(barFor(/^Octubre 2026/).getAttribute("aria-pressed")).toBe("true");
  });

  it("says the series is capped and explains the unknown bars in a legend", () => {
    renderCard(TWO_MONTHS);
    expect(
      screen.getByText(/Doce meses hacia atrás: es toda la serie que existe/),
    ).toBeTruthy();
    expect(screen.getByText("Costo no disponible")).toBeTruthy();
  });

  // ------------------------------------------------------------------ //
  // T7b.5 / S-B5: the chosen month's detail                            //
  // ------------------------------------------------------------------ //

  it("shows the incoming and outgoing tokens separately, never summed", () => {
    renderCard(TWO_MONTHS);
    const block = screen.getByRole("group", { name: "2026-10" });
    expect(cellValue(block, "Tokens de entrada")).toBe("1.000");
    expect(cellValue(block, "Tokens de salida")).toBe("500");
    expect(screen.queryByText("1.500")).toBeNull();
  });

  it("computes every delta against the previous month at render", () => {
    renderCard(TWO_MONTHS);
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    // In and out both grew 400% over September.
    expect(block.getAllByText("+400% contra Septiembre 2026")).toHaveLength(2);
    expect(block.getByText("+200% contra Septiembre 2026")).toBeTruthy();
    // September has no known cost, and its zero archives make no ratio: two
    // deltas have nothing to compare against.
    expect(block.getAllByText("sin comparación")).toHaveLength(2);
  });

  it("states once, for the oldest month, that there is nothing to compare", () => {
    // Retargeted (T7b.5 follow-up, live test): the series ends at this month,
    // so no earlier month exists. Five "sin comparación" lines said the same
    // thing five times; the section says it once and the cells stay clean.
    renderCard(TWO_MONTHS);
    pickMonth("2026-09");

    const block = within(screen.getByRole("group", { name: "2026-09" }));
    expect(block.queryAllByText("sin comparación")).toHaveLength(0);
    expect(
      block.getAllByText("No hay un mes anterior para comparar."),
    ).toHaveLength(1);
  });

  it("includes the average cost per analysis when the cost is known", () => {
    renderCard(TWO_MONTHS);
    const block = within(screen.getByRole("group", { name: "2026-10" }));
    expect(block.getByText("promedio US$ 0,4167 cada uno")).toBeTruthy();
  });

  it("reads 'promedio no disponible' when the month has no known cost", () => {
    renderCard(TWO_MONTHS);
    pickMonth("2026-09");

    const block = within(screen.getByRole("group", { name: "2026-09" }));
    expect(block.getByText("promedio no disponible")).toBeTruthy();
    expect(block.queryByText("US$ 0,0000")).toBeNull();
  });

  it("has no budget meter, no per-model table and no export action", () => {
    // S-B5: the board's budget bar, its per-model table and the consumption
    // export were never part of the product.
    renderCard(TWO_MONTHS);
    expect(screen.queryByText(/presupuesto/i)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: /exportar/i })).toBeNull();
  });

  // ------------------------------------------------------------------ //
  // The four honest query states (F7)                                  //
  // ------------------------------------------------------------------ //

  it("shows the shared loading state while the months load", () => {
    renderCard(undefined, { isLoading: true });
    expect(screen.getByRole("status").textContent).toBe("Cargando consumo…");
  });

  it("shows an error card with retry and never the empty copy on failure", () => {
    // D3 (F7): a failed query must not read as "you have no data".
    const { refetch } = renderCard(undefined, {
      isError: true,
      error: new Error("boom"),
    });

    expect(screen.getByRole("alert").textContent).toContain(
      "No se pudo cargar el consumo",
    );
    expect(screen.queryByText("Todavía no hay consumo.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the months with the 'sin actualizar' marker when a revalidation fails (T7)", () => {
    // D2 (option a): a failed revalidation must not throw away what is already
    // on screen. Only a failed FIRST read is an error card.
    const { refetch } = renderCard(TWO_MONTHS, {
      isError: true,
      error: new Error("boom"),
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
    expect(selector()).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("marks an empty result as not up to date instead of calling it 'no data' (T7)", () => {
    // D11 names this case explicitly: a screen that already resolved EMPTY and
    // then fails must not read as "there is nothing here".
    renderCard({ months: [] }, { isError: true, error: new Error("boom") });

    expect(screen.getByText("Todavía no hay consumo.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Sin actualizar");
  });

  it("shows the shared empty state when the month list is genuinely empty", () => {
    renderCard({ months: [] });

    expect(screen.getByText("Todavía no hay consumo.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the offline notice instead of the empty copy when paused (T10)", () => {
    renderCard(undefined, { isPaused: true });

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByText("Todavía no hay consumo.")).toBeNull();
  });
});
