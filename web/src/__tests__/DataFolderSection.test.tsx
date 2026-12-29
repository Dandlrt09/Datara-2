import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, act } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { setRestartPending, setRestartState } from "../lib/restartPending";

/* The section talks to the network through the shared `api` wrapper, so these
 * tests mock that wrapper (not the hooks) and let the real queries and mutation
 * run. That way the request the screen sends lives under test too. */
const { getMock, postMock, apiMock } = vi.hoisted(() => {
  const getMock = vi.fn();
  const postMock = vi.fn();
  return {
    getMock,
    postMock,
    apiMock: {
      get: getMock,
      post: postMock,
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, api: apiMock };
});

import DataFolderSection from "../routes/settings/DataFolderSection";
import { ApiError } from "../lib/api";

const DECIDED = {
  decided: true,
  path: "/home/dan/datos",
  default_path: "/home/dan/.local/share/datara",
  missing_path: null,
};

const MOVED = {
  path: "/nueva/carpeta",
  previous_path: "/home/dan/datos",
  default_path: DECIDED.default_path,
  verified_rows: { messages: 3 },
};

interface ShellApi {
  pick_folder?: () => Promise<string | null> | string | null;
  restart?: () => Promise<boolean> | boolean;
}
interface ShellWindow extends Window {
  pywebview?: { api?: ShellApi };
}

function installShell(api: ShellApi): void {
  (window as ShellWindow).pywebview = { api };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete (window as ShellWindow).pywebview;
  setRestartPending(false);
  setRestartState("idle");
  getMock.mockResolvedValue(DECIDED);
  postMock.mockResolvedValue(MOVED);
});

/* S1: Ajustes offers a section that says which folder is in use and lets the
 * analyst choose another one. The typed path is the browser fallback; the move
 * is a POST the screen sends with the chosen path. */
describe("DataFolderSection (S1)", () => {
  it("shows the folder in use and sends the typed path to POST /move", async () => {
    renderWithProviders(<DataFolderSection />, { route: "/app/settings" });

    expect(
      await screen.findByRole("heading", { name: "Carpeta de datos" })
    ).toBeTruthy();
    expect(screen.getByText(DECIDED.path)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Carpeta nueva"), {
      target: { value: "/nueva/carpeta" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Mover los datos" }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/data-folder/move", {
        path: "/nueva/carpeta",
      })
    );
  });

  it("fills the field from the shell folder picker", async () => {
    installShell({ pick_folder: async () => "/elegida/carpeta" });
    renderWithProviders(<DataFolderSection />, { route: "/app/settings" });
    await screen.findByText(DECIDED.path);

    fireEvent.click(screen.getByRole("button", { name: "Elegir carpeta…" }));

    await waitFor(() =>
      expect(
        (screen.getByLabelText("Carpeta nueva") as HTMLInputElement).value
      ).toBe("/elegida/carpeta")
    );
  });
});

/* S2/S3 in plain words: before moving, the section says the data is COPIED and
 * the current folder stays where it is as a backup. */
describe("DataFolderSection backup promise (S3)", () => {
  it("says the data is copied and the current folder stays as a backup", async () => {
    renderWithProviders(<DataFolderSection />, { route: "/app/settings" });
    await screen.findByText(DECIDED.path);

    expect(screen.getByText(/copia la base de datos/i)).toBeTruthy();
    expect(screen.getByText(/queda como respaldo/i)).toBeTruthy();
  });
});

/* S7: the move takes effect on the NEXT boot. A success shows the new folder
 * and a pending restart with the restart action, and never claims the running
 * app already switched. A refusal shows the server's own message and leaves the
 * displayed folder exactly as it was. */
describe("DataFolderSection move outcome (S7)", () => {
  it("shows the new folder and a pending restart after a successful move", async () => {
    installShell({ restart: async () => true });
    renderWithProviders(<DataFolderSection />, { route: "/app/settings" });
    await screen.findByText(DECIDED.path);

    fireEvent.change(screen.getByLabelText("Carpeta nueva"), {
      target: { value: MOVED.path },
    });
    fireEvent.click(screen.getByRole("button", { name: "Mover los datos" }));

    expect(await screen.findByText(MOVED.path)).toBeTruthy();
    expect(screen.getByText(/próximo arranque/i)).toBeTruthy();
    // It never claims the running app already switched to the new folder.
    expect(screen.getByText(/sigue usando la carpeta anterior/i)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Reiniciar Datara" })
    ).toBeTruthy();
  });

  it("surfaces the server's refusal message and keeps the displayed folder", async () => {
    const message =
      "La carpeta elegida ya contiene una instalación de Datara (datara.db). " +
      "Elige una carpeta distinta que esté vacía.";
    postMock.mockRejectedValue(
      new ApiError(409, {
        detail: { code: "destination_has_database", message },
      })
    );
    renderWithProviders(<DataFolderSection />, { route: "/app/settings" });
    await screen.findByText(DECIDED.path);

    fireEvent.change(screen.getByLabelText("Carpeta nueva"), {
      target: { value: "/otra/carpeta" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Mover los datos" }));

    expect((await screen.findByRole("alert")).textContent).toBe(message);
    // The folder shown as in use is still the old one.
    expect(screen.getByText(DECIDED.path)).toBeTruthy();
  });
});

/* S9: with no folder decided yet there is nothing to move, and that decision
 * belongs to the first-run gate, so the section does not appear at all. */
describe("DataFolderSection undecided (S9)", () => {
  it("does not offer the move when no folder is decided", async () => {
    getMock.mockResolvedValue({ ...DECIDED, decided: false });

    renderWithProviders(<DataFolderSection />, { route: "/app/settings" });
    await waitFor(() => expect(getMock).toHaveBeenCalled());

    expect(
      screen.queryByRole("heading", { name: "Carpeta de datos" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Mover los datos" })
    ).toBeNull();
  });
});

/* A: a failed read must not make the section disappear with no reason. It
 * shows the same card the other surfaces show, with a retry that refetches the
 * status. A failed REVALIDATION keeps the folder on screen behind the stale
 * marker instead of replacing it. */
describe("DataFolderSection unreadable status (A)", () => {
  it("shows an error card with a retry when the status cannot be read", async () => {
    getMock.mockRejectedValue(new ApiError(500, { detail: "boom" }));
    renderWithProviders(<DataFolderSection />, { route: "/app/settings" });

    expect(
      await screen.findByRole("heading", { name: "Carpeta de datos" })
    ).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
  });

  it("keeps the folder on screen with the stale marker when a revalidation fails", async () => {
    getMock
      .mockResolvedValueOnce(DECIDED)
      .mockRejectedValue(new ApiError(500, { detail: "boom" }));
    const { qc } = renderWithProviders(<DataFolderSection />, {
      route: "/app/settings",
    });
    await screen.findByText(DECIDED.path);

    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["data-folder"] });
    });

    expect(await screen.findByText(/sin actualizar/i)).toBeTruthy();
    expect(screen.getByText(DECIDED.path)).toBeTruthy();
  });
});
