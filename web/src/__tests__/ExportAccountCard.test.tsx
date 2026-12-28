/* Tests for the account export card (T5, repainted in T7b.3; the desktop save
 * channel landed in T4b/S8). The card's whole job is to put the account zip on
 * disk. In a browser tab that is still the old navigation to the export
 * endpoint; in the desktop shell the zip is fetched and written through the
 * system save dialog, because navigating a webview downloads nothing. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import ExportAccountCard, {
  EXPORT_URL,
  exportAccountZipFilename,
} from "../components/ExportAccountCard";

const { assignMock } = vi.hoisted(() => ({ assignMock: vi.fn() }));

interface ShellSaveResult {
  status?: string;
  path?: string | null;
}

interface ShellWindow extends Window {
  pywebview?: {
    api?: {
      save_file_bytes?: (
        name: string,
        data: string,
      ) => Promise<ShellSaveResult>;
    };
  };
}

function installShell(save: (name: string, data: string) => Promise<ShellSaveResult>): void {
  (window as ShellWindow).pywebview = { api: { save_file_bytes: save } };
}

function decodeBase64(encoded: string): number[] {
  const binary = atob(encoded);
  return Array.from(binary, (char) => char.charCodeAt(0));
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  delete (window as ShellWindow).pywebview;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { assign: assignMock },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ExportAccountCard", () => {
  it("renders exactly one action, and it navigates to the zip download", async () => {
    renderWithProviders(<ExportAccountCard />);

    const actions = screen.getAllByRole("button");
    expect(actions).toHaveLength(1);

    fireEvent.click(actions[0]);
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith(EXPORT_URL));
    expect(assignMock).toHaveBeenCalledTimes(1);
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

  it("does not touch the network in a browser tab", async () => {
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ExportAccountCard />);

    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => expect(assignMock).toHaveBeenCalledWith(EXPORT_URL));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ExportAccountCard desktop save (S8/H10)", () => {
  const ZIP_BYTES = [0x50, 0x4b, 0x03, 0x04];

  beforeEach(() => {
    fetchMock.mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array(ZIP_BYTES)]),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  it("names the archive with the export date", () => {
    expect(exportAccountZipFilename(new Date(2026, 0, 2))).toBe(
      "datara-export-2026-01-02.zip",
    );
  });

  it("fetches the zip, saves the exact bytes under the dated name and confirms the path", async () => {
    const save = vi.fn(async (_name: string, _data: string) => ({
      status: "saved",
      path: "/home/ana/datara-export-2026-01-02.zip",
    }));
    installShell(save);

    renderWithProviders(<ExportAccountCard />);
    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [name, encoded] = save.mock.calls[0];
    expect(name).toMatch(/^datara-export-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(decodeBase64(encoded)).toEqual(ZIP_BYTES);
    expect(fetchMock).toHaveBeenCalledWith(EXPORT_URL);
    expect(assignMock).not.toHaveBeenCalled();
    await screen.findByText(/\/home\/ana\/datara-export-/);
  });

  it("stays silent when the save dialog is cancelled", async () => {
    const save = vi.fn(async () => ({ status: "cancelled" }));
    installShell(save);

    renderWithProviders(<ExportAccountCard />);
    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(assignMock).not.toHaveBeenCalled();
  });

  it("announces a failed write instead of pretending the file exists", async () => {
    installShell(async () => ({ status: "failed" }));

    renderWithProviders(<ExportAccountCard />);
    fireEvent.click(screen.getByRole("button"));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /No se pudo guardar/,
    );
    expect(assignMock).not.toHaveBeenCalled();
  });
});
