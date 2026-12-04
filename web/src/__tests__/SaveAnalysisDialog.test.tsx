import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { SaveAnalysisDialog } from "../components/SaveAnalysisDialog";
import { elevation, palette } from "../design/tokens";
import { duration, easing } from "../design/motion";

/**
 * jsdom normalizes a colour when inline styles are read back: a hex becomes
 * `rgb()` and a translucent tint keeps its alpha as a number. The T2f skin
 * assertions convert the token values through `asComputed` instead of
 * hardcoding strings, the same way `ErrorCard.test.tsx` does.
 */
const asComputed = (value: string): string => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  }
  const functional = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (functional) {
    const [r, g, b, a] = functional[1].split(",").map((part) => part.trim());
    return a === undefined
      ? `rgb(${r}, ${g}, ${b})`
      : `rgba(${r}, ${g}, ${b}, ${Number(a)})`;
  }
  return value;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SaveAnalysisDialog", () => {
  it("renders nothing when closed", () => {
    render(
      <SaveAnalysisDialog
        open={false}
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prefills the name input with defaultName and focuses it", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas Q3"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Nombre del análisis") as HTMLInputElement;
    expect(input.value).toBe("Ventas Q3");
    // Default focus lands on the input so typing starts immediately.
    expect(document.activeElement).toBe(input);
  });

  it("disables confirm for an empty or whitespace-only name", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName=""
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Guardar" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Nombre del análisis"), {
      target: { value: "   " },
    });
    expect(confirm.disabled).toBe(true);
  });

  it("trims the name before calling onConfirm", () => {
    const onConfirm = vi.fn();
    render(
      <SaveAnalysisDialog
        open
        defaultName=""
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Nombre del análisis"), {
      target: { value: "  Ventas Q3  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(onConfirm).toHaveBeenCalledWith("Ventas Q3");
  });

  it("invokes onCancel on Escape without confirming", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("ignores Escape while pending", () => {
    const onCancel = vi.fn();
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={onCancel}
        pending
      />,
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("invokes onCancel on Cancel without confirming", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("disables both actions while pending", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        pending
      />,
    );
    expect(
      (screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Guardando…" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("renders the error copy inside the dialog", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        error="No se pudo guardar el análisis. Inténtalo de nuevo."
      />,
    );
    expect(
      screen.getByRole("alert").textContent,
    ).toContain("No se pudo guardar el análisis. Inténtalo de nuevo.");
  });

  it("caps the name input at 200 characters", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Nombre del análisis").getAttribute("maxLength"),
    ).toBe("200");
  });

  it("skins the name field with the additive d-input class", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // The dark control lives in global.css, not in an inline style: a class is
    // the only way to express `:hover` / `:focus-visible`.
    expect(screen.getByLabelText("Nombre del análisis").className).toBe(
      "d-input",
    );
  });

  it("reuses the shared d-btn classes for both actions", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const cancel = screen.getByRole("button", { name: "Cancelar" });
    const confirm = screen.getByRole("button", { name: "Guardar" });
    expect(cancel.className).toBe("d-btn d-btn-secondary");
    expect(confirm.className).toBe("d-btn d-btn-primary");
    // The accent fill lives in the class now; the legacy #007bff inline is gone.
    expect(confirm.style.background).toBe("");
  });

  it("paints the modal with Dark Cockpit surface tokens and a flat scrim", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const overlay = dialog.parentElement as HTMLElement;
    // Same treatment as the privacy panel: solid surface, never white.
    expect(overlay.style.background).toBe("rgba(0, 0, 0, 0.5)");
    expect(dialog.style.background).toBe(asComputed(palette.surface));
    expect(dialog.style.borderColor).toBe(asComputed(palette.borderSubtle));
    expect(dialog.style.borderRadius).toBe("12px");
    expect(dialog.style.boxShadow).toBe(elevation.lg);
    expect(dialog.style.padding).toBe("24px");
  });

  it("uses ink-dim and the error token instead of the legacy light literals", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        error="No se pudo guardar el análisis. Inténtalo de nuevo."
      />,
    );
    // #444 and #c62828 are gone, replaced by the tokens.
    expect(screen.getByText("Nombre del análisis").style.color).toBe(
      asComputed(palette.inkDim),
    );
    expect(screen.getByRole("alert").style.color).toBe(
      asComputed(palette.errorText),
    );
  });

  it("animates the entrance with the shared motion tokens", () => {
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const overlay = dialog.parentElement as HTMLElement;
    expect(overlay.style.animation).toBe(
      `d-fade-in ${duration.base}ms ${easing.standard} both`,
    );
    expect(dialog.style.animation).toBe(
      `d-rise ${duration.slow}ms ${easing.decelerate} both`,
    );
  });

  it("collapses the entrance under prefers-reduced-motion", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    render(
      <SaveAnalysisDialog
        open
        defaultName="Ventas"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const overlay = dialog.parentElement as HTMLElement;
    expect(overlay.style.animation).toBe("");
    expect(dialog.style.animation).toBe("");
  });
});
