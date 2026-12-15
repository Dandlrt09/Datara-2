import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import {
  DEFAULT_PREFERENCES,
  formatCost,
  formatNumber,
  formatTableValue,
  formatTimestamp,
} from "../lib/preferences";
import { formatNumberEs } from "../lib/formatNumbers";
import { formatRelativeTimeEs } from "../lib/relativeTime";
import PreferencesCard from "../components/PreferencesCard";

const DAY_MS = 24 * 60 * 60 * 1000;

const { useSettingsMock, useUpdateSettingsMock, mutateMock, refetchMock } =
  vi.hoisted(() => ({
    useSettingsMock: vi.fn(),
    useUpdateSettingsMock: vi.fn(),
    mutateMock: vi.fn(),
    refetchMock: vi.fn(),
  }));

vi.mock("../queries/useSettings", () => ({
  useSettings: () => useSettingsMock(),
  useUpdateSettings: () => useUpdateSettingsMock(),
}));

describe("preference formatters", () => {
  it("formatNumber supports Spanish and international separators", () => {
    expect(formatNumber(1234567.5, "es")).toBe("1.234.567,5");
    expect(formatNumber(1234567.5, "intl")).toBe("1,234,567.5");
    // Thousands grouping and trailing-zero trimming apply in both formats.
    expect(formatNumber(5020000, "intl")).toBe("5,020,000");
    expect(formatNumber(5.5, "intl")).toBe("5.5");
    // Negative zero and non-finite values stay sign- and dash-stable.
    expect(formatNumber(-0, "intl")).toBe("0");
    expect(formatNumber(-1234.25, "intl")).toBe("-1,234.25");
    expect(formatNumber(NaN, "intl")).toBe("—");
    expect(formatNumber(Infinity, "intl")).toBe("—");
  });

  it("formatTableValue keeps the em dash and string fallback in both formats", () => {
    expect(formatTableValue(null, "intl")).toBe("—");
    expect(formatTableValue(undefined, "intl")).toBe("—");
    expect(formatTableValue(1234.5, "intl")).toBe("1,234.5");
    expect(formatTableValue(1234.5, "es")).toBe("1.234,5");
    expect(formatTableValue("hola", "intl")).toBe("hola");
    expect(formatTableValue(true, "intl")).toBe("true");
  });

  it("formatTimestamp supports relative and absolute dates", () => {
    const iso = new Date(Date.now() - 5 * DAY_MS).toISOString();
    expect(formatTimestamp(iso, "relative")).toBe("hace 5 días");

    // Anchor on a local date so the assertion is timezone-independent.
    const localDate = new Date(2024, 0, 5, 12, 0, 0);
    expect(formatTimestamp(localDate.toISOString(), "absolute")).toBe("05/01/2024");

    expect(formatTimestamp("not-a-date", "absolute")).toBe("—");
  });

  it("formatTimestamp reads a zone-less database timestamp as UTC", () => {
    // One in the morning in UTC: on any machine west of Greenwich this is still
    // the previous day, so a local-time parse would land on the wrong date.
    const utc = new Date("2026-10-27T01:09:18Z");
    const expected = `${String(utc.getDate()).padStart(2, "0")}/${String(
      utc.getMonth() + 1,
    ).padStart(2, "0")}/${utc.getFullYear()}`;

    expect(formatTimestamp("2026-10-27 01:09:18", "absolute")).toBe(expected);
  });

  it("formatCost renders each currency symbol, and none is a bare number", () => {
    expect(formatCost(0.125, "US$")).toBe("US$ 0,1250");
    expect(formatCost(0.125, "$")).toBe("$ 0,1250");
    expect(formatCost(0.125, "USD")).toBe("USD 0,1250");
    expect(formatCost(0.125, "none")).toBe("0,1250");
  });

  it("DEFAULT_PREFERENCES reproduces the pre-preference rendering exactly", () => {
    expect(DEFAULT_PREFERENCES).toEqual({
      numberFormat: "es",
      dateFormat: "relative",
      currencySymbol: "US$",
      openBehavior: "new_session",
    });

    const iso = new Date(Date.now() - 5 * DAY_MS).toISOString();
    expect(formatNumber(1234.5, DEFAULT_PREFERENCES.numberFormat)).toBe(
      formatNumberEs(1234.5),
    );
    expect(formatTableValue(1234.5, DEFAULT_PREFERENCES.numberFormat)).toBe(
      "1.234,5",
    );
    expect(formatTimestamp(iso, DEFAULT_PREFERENCES.dateFormat)).toBe(
      formatRelativeTimeEs(iso),
    );
    expect(formatCost(0.125, DEFAULT_PREFERENCES.currencySymbol)).toBe(
      "US$ 0,1250",
    );
  });
});

describe("PreferencesCard", () => {
  beforeEach(() => {
    useSettingsMock.mockReset();
    mutateMock.mockReset();
    useUpdateSettingsMock.mockReset();
    useSettingsMock.mockReturnValue({
      data: {
        user_id: 1,
        has_api_key: false,
        number_format: "intl",
        date_format: "absolute",
        currency_symbol: "$",
        open_behavior: "last_session",
      },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: refetchMock,
    });
    useUpdateSettingsMock.mockReturnValue({ mutate: mutateMock, isPending: false });
    // Mirror the api call resolving successfully.
    mutateMock.mockImplementation(
      (_data: unknown, options?: { onSuccess?: () => void }) =>
        options?.onSuccess?.(),
    );
  });

  it("renders the stored values in the four controls", () => {
    renderWithProviders(<PreferencesCard />);

    expect((screen.getByLabelText("Formato de números") as HTMLSelectElement).value).toBe(
      "intl",
    );
    expect((screen.getByLabelText("Formato de fechas") as HTMLSelectElement).value).toBe(
      "absolute",
    );
    expect(
      (screen.getByLabelText("Símbolo de moneda") as HTMLSelectElement).value,
    ).toBe("$");
    expect(
      (screen.getByLabelText("Comportamiento al abrir") as HTMLSelectElement).value,
    ).toBe("last_session");
  });

  it("renders exactly the four settings and no decimals or separator control", () => {
    const { container } = renderWithProviders(<PreferencesCard />);

    // One control per real preference. Neither a decimals nor a thousands
    // separator setting exists in `user_settings`, so the form must not grow
    // one (the board's preview is derived, not configured).
    expect(container.querySelectorAll("select, input, textarea")).toHaveLength(4);
    const labels = Array.from(container.querySelectorAll("select")).map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "Formato de números",
      "Formato de fechas",
      "Símbolo de moneda",
      "Comportamiento al abrir",
    ]);
    expect(labels.some((label) => /decimal|separador/i.test(label ?? ""))).toBe(
      false,
    );
  });

  it("states that only the number format reaches the model", () => {
    renderWithProviders(<PreferencesCard />);

    const number = screen.getByLabelText("Formato de números");
    const helpId = number.getAttribute("aria-describedby");
    expect(helpId).toBe("pref-number-format-help");
    const help = document.getElementById(helpId as string);
    expect(help?.textContent ?? "").toMatch(/modelo/i);
  });

  it("derives the on-screen preview from the chosen number format", () => {
    renderWithProviders(<PreferencesCard />);

    // beforeEach stores `intl`, so the preview shows international separators.
    expect(screen.getByText("1,234.56")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Formato de números"), {
      target: { value: "es" },
    });
    expect(screen.getByText("1.234,56")).toBeTruthy();
  });

  it("saves a change and shows the confirmation", () => {
    renderWithProviders(<PreferencesCard />);

    fireEvent.change(screen.getByLabelText("Formato de números"), {
      target: { value: "es" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar preferencias" }));

    expect(mutateMock).toHaveBeenCalledWith(
      {
        number_format: "es",
        date_format: "absolute",
        currency_symbol: "$",
        open_behavior: "last_session",
      },
      expect.anything(),
    );
    expect(screen.getByRole("status").textContent).toBe("Preferencias guardadas");
  });

  it("restores every default with the reset button", () => {
    renderWithProviders(<PreferencesCard />);

    fireEvent.click(
      screen.getByRole("button", { name: "Restablecer valores por defecto" }),
    );

    expect(mutateMock).toHaveBeenCalledWith(
      {
        number_format: "es",
        date_format: "relative",
        currency_symbol: "US$",
        open_behavior: "new_session",
      },
      expect.anything(),
    );
    expect((screen.getByLabelText("Formato de números") as HTMLSelectElement).value).toBe(
      "es",
    );
    expect((screen.getByLabelText("Formato de fechas") as HTMLSelectElement).value).toBe(
      "relative",
    );
    expect(screen.getByRole("status").textContent).toBe("Preferencias restablecidas");
  });

  it("shows the shared loading state instead of the form while settings load", () => {
    useSettingsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isPending: true,
      isFetching: true,
      fetchStatus: "fetching",
      isError: false,
      error: null,
      refetch: refetchMock,
    });
    renderWithProviders(<PreferencesCard />);

    expect(screen.getByRole("status").textContent).toBe(
      "Cargando preferencias…",
    );
    expect(screen.queryByLabelText("Formato de números")).toBeNull();
  });

  it("shows an error card with retry instead of degrading to defaults", () => {
    // D3 (F7): a failed settings read must never silently serve defaults.
    useSettingsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: true,
      error: new Error("boom"),
      refetch: refetchMock,
    });
    renderWithProviders(<PreferencesCard />);

    expect(screen.getByRole("alert").textContent).toContain(
      "No se pudieron cargar las preferencias",
    );
    expect(screen.queryByLabelText("Formato de números")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the offline notice instead of the form when settings are paused (T10)", () => {
    useSettingsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: true,
      isFetching: false,
      fetchStatus: "paused",
      isError: false,
      error: null,
      refetch: refetchMock,
    });
    renderWithProviders(<PreferencesCard />);

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByLabelText("Formato de números")).toBeNull();
  });
});
