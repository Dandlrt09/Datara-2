/* Tests for the account export card (T5, repainted in T7b.3). The card has no
 * query: its whole job is to send the browser to the export endpoint so the
 * download streams straight to disk. The board `09-exportar-mi-cuenta.html`
 * promises one format and one action, so the assertions pin exactly that: a
 * single control that navigates, and no format radios or progress element the
 * product never had. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import ExportAccountCard, { EXPORT_URL } from "../components/ExportAccountCard";

const { assignMock } = vi.hoisted(() => ({ assignMock: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { assign: assignMock },
  });
});

describe("ExportAccountCard", () => {
  it("renders exactly one action, and it navigates to the zip download", () => {
    renderWithProviders(<ExportAccountCard />);

    const actions = screen.getAllByRole("button");
    expect(actions).toHaveLength(1);

    fireEvent.click(actions[0]);
    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(assignMock).toHaveBeenCalledWith(EXPORT_URL);
  });

  it("offers no format choice and no progress element", () => {
    const { container } = renderWithProviders(<ExportAccountCard />);

    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(container.querySelector("select")).toBeNull();
    expect(container.querySelector("progress")).toBeNull();
  });

  it("names the section and what the archive contains", () => {
    renderWithProviders(<ExportAccountCard />);

    expect(
      screen.getByRole("heading", { name: "Exportar mi cuenta" }),
    ).toBeTruthy();
    expect(screen.getByText(/Chats y mensajes/i)).toBeTruthy();
    expect(screen.getByText(/preferencias/i)).toBeTruthy();
    // One format only: the board says there is nothing to prepare.
    expect(screen.getByText(/no hay nada que preparar/i)).toBeTruthy();
  });
});
