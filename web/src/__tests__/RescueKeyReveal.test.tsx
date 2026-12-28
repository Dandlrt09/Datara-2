import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { RescueKeyReveal } from "../components/RescueKeyReveal";

/* The reveal moved out of `FirstRunScreen` into its own component; these tests
 * pin its contract directly so the move cannot quietly change it. */
const KEY = "CLAVE-SECRETA";

function stubClipboard(writeText: (value: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    value: undefined,
    configurable: true,
    writable: true,
  });
});

describe("RescueKeyReveal (S1 / H8)", () => {
  it("copies the exact key to the clipboard and confirms it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    renderWithProviders(<RescueKeyReveal rescueKey={KEY} onContinue={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copiar" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(KEY));
    expect(
      await screen.findByText("Clave copiada al portapapeles."),
    ).toBeTruthy();
  });

  it("does not pretend the copy worked when the clipboard rejects", async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error("denied")));

    renderWithProviders(<RescueKeyReveal rescueKey={KEY} onContinue={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copiar" }));

    expect(await screen.findByText(/no se pudo copiar/i)).toBeTruthy();
    expect(screen.getByText(/copiarla a mano/i)).toBeTruthy();
    expect(screen.queryByText("Clave copiada al portapapeles.")).toBeNull();
  });

  it("exposes the key well as selectable text", () => {
    renderWithProviders(<RescueKeyReveal rescueKey={KEY} onContinue={vi.fn()} />);

    const well = screen.getByText(KEY).closest("pre") as HTMLElement;
    expect(well.style.userSelect).toBe("text");
  });

  it("calls onContinue", () => {
    const onContinue = vi.fn();
    renderWithProviders(
      <RescueKeyReveal rescueKey={KEY} onContinue={onContinue} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
