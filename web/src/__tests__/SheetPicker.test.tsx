import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { SheetPicker } from "../components/SheetPicker";

const { useSelectFileSheetMock } = vi.hoisted(() => ({
  useSelectFileSheetMock: vi.fn(),
}));

vi.mock("../queries/useFiles", () => ({
  useSelectFileSheet: () => useSelectFileSheetMock(),
}));

describe("SheetPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("names the sheet count and applies the selected sheet", async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      file_id: 1,
      filename: "book.xlsx",
      sheet_name: "Meta",
      sheets: ["Data", "Meta"],
      row_count: 2,
    });
    useSelectFileSheetMock.mockReturnValue({
      mutateAsync,
      isPending: false,
      isError: false,
    });
    const onSelected = vi.fn();

    renderWithProviders(
      <SheetPicker
        fileId={1}
        sheets={["Data", "Meta"]}
        currentSheet="Data"
        onSelected={onSelected}
      />
    );

    expect(screen.getByText("Este libro tiene 2 hojas")).toBeTruthy();
    // The default message tells the analyst what to do next, in tuteo.
    expect(
      screen.getByText("Datara analizó la primera hoja. Elige qué hoja analizar.")
    ).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "Meta" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Analizar esta hoja" }));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ fileId: 1, sheetName: "Meta" })
    );
    await waitFor(() => expect(onSelected).toHaveBeenCalled());
  });

  it("skins the controls with the shared Dark Cockpit classes", () => {
    useSelectFileSheetMock.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
    });

    renderWithProviders(
      <SheetPicker fileId={1} sheets={["Data", "Meta"]} currentSheet="Data" />
    );

    // The select and the apply button wear the shared cockpit chrome; the
    // picker contributes no private skin of its own.
    expect(screen.getByRole("combobox").className).toBe("d-select");
    expect(
      screen.getByRole("button", { name: "Analizar esta hoja" }).className
    ).toBe("d-btn d-btn-secondary");
  });

  it("frames the sheet select with the shared chevron wrapper (T2i)", () => {
    useSelectFileSheetMock.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
    });

    renderWithProviders(
      <SheetPicker fileId={1} sheets={["Data", "Meta"]} currentSheet="Data" />
    );

    const select = screen.getByRole("combobox");
    const wrap = select.parentElement as HTMLElement;
    expect(wrap.tagName).toBe("SPAN");
    // A control inside a row uses the shared inline mode.
    expect(wrap.className).toBe("d-select-wrap d-select-wrap-inline");
    const chevron = wrap.querySelector("svg");
    expect(chevron).toBeTruthy();
    expect(chevron?.getAttribute("aria-hidden")).toBe("true");
    // The shared wrapper owns the width; no inline geometry is left behind.
    expect(select.getAttribute("style")).toBeNull();
  });

  it("disables the apply button while the switch is pending", () => {
    useSelectFileSheetMock.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: true,
      isError: false,
    });

    renderWithProviders(
      <SheetPicker fileId={1} sheets={["a", "b"]} currentSheet="a" />
    );

    const button = screen.getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("Aplicando…")).toBeTruthy();
  });

  it("surfaces the switch error in the warning card", () => {
    useSelectFileSheetMock.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      isError: true,
      error: new Error("Sheet 'X' not found"),
    });

    renderWithProviders(
      <SheetPicker fileId={1} sheets={["a", "b"]} currentSheet="a" />
    );

    expect(screen.getByText("Sheet 'X' not found")).toBeTruthy();
  });
});
