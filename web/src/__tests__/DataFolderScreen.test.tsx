import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, act } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { ApiError } from "../lib/api";
import { setRestartState } from "../lib/restartPending";

const { useDataFolderMock, chooseMock, useChooseDataFolderMock } = vi.hoisted(
  () => ({
    useDataFolderMock: vi.fn(),
    chooseMock: vi.fn(),
    useChooseDataFolderMock: vi.fn(),
  })
);

vi.mock("../queries/useDataFolder", () => ({
  useDataFolder: () => useDataFolderMock(),
  useChooseDataFolder: () => useChooseDataFolderMock(),
}));

// Screens the gate must not show while the folder is undecided, plus the
// normal landing once it is decided. DataFolderScreen itself is left real.
vi.mock("../routes/LoginScreen", () => ({ default: () => <div>login-screen</div> }));
vi.mock("../routes/RegisterScreen", () => ({
  default: () => <div>register-screen</div>,
}));
vi.mock("../routes/CheckEmailScreen", () => ({
  default: () => <div>check-email-screen</div>,
}));
vi.mock("../routes/VerifyEmailScreen", () => ({
  default: () => <div>verify-email-screen</div>,
}));
vi.mock("../routes/ForgotPasswordScreen", () => ({
  default: () => <div>forgot-password-screen</div>,
}));
vi.mock("../routes/ResetPasswordScreen", () => ({
  default: () => <div>reset-password-screen</div>,
}));
vi.mock("../routes/TermsScreen", () => ({ default: () => <div>terms-screen</div> }));
vi.mock("../routes/AppShell", () => ({ default: () => <div>app-shell</div> }));

import App from "../App";
import DataFolderScreen from "../routes/DataFolderScreen";

const UNDECIDED = {
  decided: false,
  path: "/home/dan/datos",
  default_path: "/home/dan/.local/share/datara",
};

const HEADING = /dónde guardamos tus datos/i;

function setDecisionError(error: unknown = null) {
  useChooseDataFolderMock.mockReturnValue({
    mutateAsync: chooseMock,
    isPending: false,
    error,
  });
}

function renderScreen(onContinue?: () => void, missingPath?: string) {
  return renderWithProviders(
    <DataFolderScreen
      currentPath={UNDECIDED.path}
      defaultPath={UNDECIDED.default_path}
      missingPath={missingPath}
      onContinue={onContinue}
    />
  );
}

/* The desktop shell publishes its verbs on `window.pywebview.api`; with none
 * the screen must behave like a plain browser tab. The real bridge is left in
 * place, so these tests exercise the same path the packaged app uses. */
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
  setRestartState("idle");
  useDataFolderMock.mockReturnValue({
    data: UNDECIDED,
    isLoading: false,
    isError: false,
  });
  setDecisionError();
});

describe("data-folder gate (S1/S5)", () => {
  it("shows the data-folder screen while undecided, not the login", async () => {
    renderWithProviders(<App />, { route: "/login" });

    expect(await screen.findByRole("heading", { name: HEADING })).toBeTruthy();
    expect(screen.queryByText("login-screen")).toBeNull();
  });

  it("renders the app normally once decided", async () => {
    useDataFolderMock.mockReturnValue({
      data: { ...UNDECIDED, decided: true },
      isLoading: false,
      isError: false,
    });

    renderWithProviders(<App />, { route: "/login" });

    expect(await screen.findByText("login-screen")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: HEADING })).toBeNull();
  });
});

/* S1/S3: a pointer whose folder disappeared must send the analyst back to the
 * picker with the gone path named before choosing again. The path is shown as
 * recorded, never normalised nor replaced by a generic "not found". */
describe("DataFolderScreen missing folder notice (S1/S3)", () => {
  it("sends the gate back to the picker, not the wizard, when the folder is gone", async () => {
    useDataFolderMock.mockReturnValue({
      data: { ...UNDECIDED, missing_path: "/unidad/de-red/borrada/../datos" },
      isLoading: false,
      isError: false,
    });

    renderWithProviders(<App />, { route: "/login" });

    expect(await screen.findByRole("heading", { name: HEADING })).toBeTruthy();
    expect(
      screen.getByText("/unidad/de-red/borrada/../datos")
    ).toBeTruthy();
    expect(screen.queryByText("login-screen")).toBeNull();
  });

  it("names the missing path exactly as recorded and still offers to pick", () => {
    renderScreen(undefined, "/unidad/de-red/borrada/../datos");

    // Verbatim: a normalised display would swallow the redundant ``..``.
    expect(
      screen.getByText("/unidad/de-red/borrada/../datos")
    ).toBeTruthy();
    // The available action is choosing a folder, not continuing with the gap.
    expect(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Usar la carpeta recomendada" })
    ).toBeTruthy();
  });
});

describe("DataFolderScreen (S1/S6)", () => {
  it("shows the folder that would be used and the recommended one", () => {
    renderScreen();

    expect(screen.getByText(UNDECIDED.path)).toBeTruthy();
    expect(screen.getByText(UNDECIDED.default_path)).toBeTruthy();
  });

  it("accepts a typed path and sends it to PUT", async () => {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      path: "/otra/carpeta",
      synced_client: null,
    });
    renderScreen();

    fireEvent.change(screen.getByLabelText("Carpeta de datos"), {
      target: { value: "/otra/carpeta" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    );

    await waitFor(() => expect(chooseMock).toHaveBeenCalledWith("/otra/carpeta"));
  });

  it("sends default_path when the analyst takes the recommended folder", async () => {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      synced_client: null,
    });
    renderScreen();

    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta recomendada" })
    );

    await waitFor(() =>
      expect(chooseMock).toHaveBeenCalledWith(UNDECIDED.default_path)
    );
  });

  it("tells the analyst to restart after a decision, without faking a reload", async () => {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      path: "/otra/carpeta",
      synced_client: null,
    });
    renderScreen();

    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta recomendada" })
    );

    expect(await screen.findByText(/vuelve a abrir Datara/i)).toBeTruthy();
  });

  it("names the sync risk once and still lets the analyst continue", async () => {
    const onContinue = vi.fn();
    chooseMock.mockResolvedValue({
      decided: true,
      path: "/home/dan/Dropbox/datos",
      default_path: UNDECIDED.default_path,
      synced_client: "Dropbox",
    });
    renderScreen(onContinue);

    fireEvent.change(screen.getByLabelText("Carpeta de datos"), {
      target: { value: "/home/dan/Dropbox/datos" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    );

    const warning = await screen.findByRole("alert");
    expect(warning.textContent).toContain("Dropbox");

    const continueButton = screen.getByRole("button", {
      name: "Continuar",
    }) as HTMLButtonElement;
    expect(continueButton.disabled).toBe(false);
    fireEvent.click(continueButton);
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("shows no sync warning when the response carries no synced client", async () => {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      path: "/otra/carpeta",
      synced_client: null,
    });
    renderScreen();

    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta recomendada" })
    );
    await screen.findByText(/vuelve a abrir Datara/i);

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["invalid_path", 422, /absoluta/i],
    ["path_not_writable", 422, /no se puede escribir/i],
    ["already_decided", 409, /ya fue decidida/i],
  ])("renders its own message for %s", (code, status, expected) => {
    setDecisionError(
      new ApiError(status, { detail: { code, message: "server text" } })
    );
    renderScreen();

    expect(screen.getByRole("alert").textContent).toMatch(expected);
  });

  it("renders the chosen folder in the path well with its state tag", () => {
    renderScreen();

    const path = screen.getByText(UNDECIDED.path);
    expect(path.className).toContain("d-pathbox-path");
    expect(screen.getByText("vacía")).toBeTruthy();
  });

  it("points a later change at the Ajustes section by name", () => {
    renderScreen();

    // The first-run screen promised "solo desde Ajustes con un reinicio"; now
    // that the section exists, the promise names where the control lives.
    expect(screen.getByText(/sección Carpeta de datos/i)).toBeTruthy();
  });

  it("warns that a missing folder is created before the analyst confirms", () => {
    renderScreen();

    expect(
      screen.getByText("Si la carpeta no existe, Datara la crea.")
    ).toBeTruthy();
    expect(chooseMock).not.toHaveBeenCalled();
  });

  it("shows the resolved path the server decided, not the typed one", async () => {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      path: "/datos/resuelta",
      synced_client: null,
    });
    renderScreen();

    fireEvent.change(screen.getByLabelText("Carpeta de datos"), {
      target: { value: "/datos/con/../resuelta" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    );

    expect(await screen.findByText("/datos/resuelta")).toBeTruthy();
    expect(screen.queryByText("/datos/con/../resuelta")).toBeNull();
  });

  it("keeps describing the attempted folder while the analyst edits the path", async () => {
    const error = new ApiError(422, {
      detail: {
        code: "path_not_writable",
        message:
          "No se puede escribir en la carpeta de datos: /primera/carpeta. Elige otra ruta.",
      },
    });
    setDecisionError(error);
    chooseMock.mockRejectedValue(error);
    renderScreen();

    const input = screen.getByLabelText("Carpeta de datos") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "/primera/carpeta" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    );
    await waitFor(() =>
      expect(chooseMock).toHaveBeenCalledWith("/primera/carpeta")
    );

    // The well names the folder that failed and its state...
    expect(screen.getByText("/primera/carpeta")).toBeTruthy();
    expect(screen.getByText("solo lectura")).toBeTruthy();

    // ...while the field shows what the analyst is typing now.
    fireEvent.change(input, { target: { value: "/segunda/carpeta" } });
    expect(input.value).toBe("/segunda/carpeta");
    expect(screen.getByText("/primera/carpeta")).toBeTruthy();
    expect(screen.queryByText("/segunda/carpeta")).toBeNull();
  });

  it("shows the not-writable error and still offers another folder", () => {
    setDecisionError(
      new ApiError(422, {
        detail: {
          code: "path_not_writable",
          message:
            "No se puede escribir en la carpeta de datos: /datos. Elige otra ruta.",
        },
      })
    );
    renderScreen();

    expect(screen.getByRole("alert").textContent).toMatch(/no se puede escribir/i);
    expect(screen.getByText("solo lectura")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Elegir otra carpeta" })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    ).toBeTruthy();
  });

  it("warns that a disconnected folder would silently start a new profile", () => {
    setDecisionError(
      new ApiError(422, {
        detail: {
          code: "path_missing",
          message:
            "No se pudo crear la carpeta de datos: /mnt/disco/Datara. Elige otra ruta.",
        },
      })
    );
    renderScreen();

    expect(screen.getByRole("alert").textContent).toMatch(
      /no encuentro la carpeta/i
    );
    expect(screen.getByText("no existe")).toBeTruthy();
    // Nothing was created in this state, so the footnote may not claim it was;
    // it may only warn that a creatable path becomes an empty folder.
    expect(screen.getByText(/no se creó la carpeta/i)).toBeTruthy();
    expect(screen.queryByText(/Datara creó esa carpeta vacía/i)).toBeNull();
    expect(screen.queryByText(/arrancaría un perfil nuevo sin avisar/i)).toBeNull();
    expect(screen.queryByText(/no crea una carpeta vacía/i)).toBeNull();
  });

  it("reads the failure code, not the server prose", () => {
    // The endpoint once answered three different situations under one code and
    // the screen guessed by matching Spanish wording. The same sentence with
    // the other code must now land on the other state.
    setDecisionError(
      new ApiError(422, {
        detail: {
          code: "path_not_writable",
          message:
            "No se pudo crear la carpeta de datos: /datos. Elige otra ruta.",
        },
      })
    );
    renderScreen();

    expect(screen.getByText("solo lectura")).toBeTruthy();
    expect(screen.queryByText("no existe")).toBeNull();
  });

  it("names a path that is not a folder as missing, not as read-only", () => {
    setDecisionError(
      new ApiError(422, {
        detail: {
          code: "path_missing",
          message:
            "La ruta elegida no es una carpeta: /datos/plain.txt. Elige otra ruta.",
        },
      })
    );
    renderScreen();

    expect(screen.getByText("no existe")).toBeTruthy();
    expect(screen.queryByText("solo lectura")).toBeNull();
  });
});

describe("DataFolderScreen folder picker (S7 / H5)", () => {
  it("shows no picker button in a browser tab (no shell)", () => {
    renderScreen();

    expect(
      screen.queryByRole("button", { name: "Elegir carpeta…" })
    ).toBeNull();
  });

  it("fills the field with the picked path and runs the existing validation", async () => {
    const pick = vi.fn(async () => "/elegida/carpeta");
    installShell({ pick_folder: pick });
    const error = new ApiError(422, {
      detail: {
        code: "path_not_writable",
        message:
          "No se puede escribir en la carpeta de datos: /elegida/carpeta. Elige otra ruta.",
      },
    });
    chooseMock.mockRejectedValue(error);
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Elegir carpeta…" }));

    await waitFor(() =>
      expect(chooseMock).toHaveBeenCalledWith("/elegida/carpeta")
    );
    expect(pick).toHaveBeenCalledTimes(1);
    // The picked path is the one the existing rules ran against: it is what the
    // field holds and what the path well names.
    const input = screen.getByLabelText("Carpeta de datos") as HTMLInputElement;
    expect(input.value).toBe("/elegida/carpeta");
    expect(screen.getByText("/elegida/carpeta")).toBeTruthy();
  });

  it("keeps the manual path and says so when the shell cannot open the dialog", async () => {
    const pick = vi.fn(async () => {
      throw new Error("shell is gone");
    });
    installShell({ pick_folder: pick });
    renderScreen();

    const input = screen.getByLabelText("Carpeta de datos") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "/manual/carpeta" } });
    fireEvent.click(screen.getByRole("button", { name: "Elegir carpeta…" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /no se pudo abrir el diálogo/i
    );
    expect(chooseMock).not.toHaveBeenCalled();
    expect(input.value).toBe("/manual/carpeta");
  });

  it("leaves everything untouched when the dialog is cancelled", async () => {
    const pick = vi.fn(async () => null);
    installShell({ pick_folder: pick });
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Elegir carpeta…" }));
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));

    expect(chooseMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Elegir carpeta…" })
    ).toBeTruthy();
  });
});

describe("DataFolderScreen action hierarchy (H7)", () => {
  it("names the field action apart from the recommended one", () => {
    renderScreen();

    // The two used to be indistinguishable when the field already held the
    // recommended path. The primary now says it uses the field; the recommended
    // stays the OS default.
    const fieldAction = screen.getByRole("button", {
      name: "Usar la carpeta del campo",
    });
    const recommended = screen.getByRole("button", {
      name: "Usar la carpeta recomendada",
    });
    expect(fieldAction.textContent).not.toBe(recommended.textContent);
    expect(
      screen.queryByRole("button", { name: "Usar esta carpeta" })
    ).toBeNull();
  });

  it("makes the picker the primary desktop action and demotes the field action", () => {
    installShell({ pick_folder: async () => null });
    renderScreen();

    const picker = screen.getByRole("button", { name: "Elegir carpeta…" });
    expect(picker.className).toContain("d-btn-primary");
    const fieldAction = screen.getByRole("button", {
      name: "Usar la carpeta del campo",
    });
    expect(fieldAction.className).not.toContain("d-btn-primary");
  });
});

/* S4/S5: the confirmation is not a dead end and does not promise a restart
 * it then asks for again. "Elegir otra carpeta" returns to the picker with the
 * typed path intact; "Continuar" only stays where the shell cannot restart. */
describe("DataFolderScreen confirmation actions (S4/S5)", () => {
  async function decide() {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      path: "/datos/resuelta",
      synced_client: null,
    });
    renderScreen();
    fireEvent.change(screen.getByLabelText("Carpeta de datos"), {
      target: { value: "/escrita/a/mano" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    );
    await screen.findByRole("heading", { name: "Carpeta de datos elegida" });
  }

  it("returns to the picker from the confirmation, keeping the typed path", async () => {
    await decide();

    fireEvent.click(
      screen.getByRole("button", { name: "Elegir otra carpeta" })
    );

    expect(screen.getByRole("heading", { name: HEADING })).toBeTruthy();
    // The form keeps what the analyst wrote, not the server's resolved path.
    expect(
      (screen.getByLabelText("Carpeta de datos") as HTMLInputElement).value
    ).toBe("/escrita/a/mano");
  });

  it("makes restart the primary exit and hides Continuar when the shell can restart", async () => {
    installShell({ restart: async () => true });
    await decide();

    expect(screen.queryByRole("button", { name: "Continuar" })).toBeNull();
    const restart = screen.getByRole("button", { name: "Reiniciar Datara" });
    expect(restart.className).toContain("d-btn-primary");
  });
});

describe("DataFolderScreen restart button (S6 / H3)", () => {
  async function decide() {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      path: "/otra/carpeta",
      synced_client: null,
    });
    renderScreen();
    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta recomendada" })
    );
    await screen.findByText(/vuelve a abrir Datara/i);
  }

  it("offers no restart button in a browser tab (no shell)", async () => {
    await decide();

    expect(
      screen.queryByRole("button", { name: "Reiniciar Datara" })
    ).toBeNull();
    // The manual instruction stays the only path.
    expect(screen.getByText(/vuelve a abrir Datara/i)).toBeTruthy();
  });

  it("restarts through the shell when the analyst clicks the button", async () => {
    const restart = vi.fn(async () => true);
    installShell({ restart });
    await decide();

    fireEvent.click(screen.getByRole("button", { name: "Reiniciar Datara" }));

    await waitFor(() => expect(restart).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    // Nothing claims a restart happened: the manual instruction stays visible.
    expect(screen.getByText(/vuelve a abrir Datara/i)).toBeTruthy();
  });

  it("says the restart failed and keeps the manual instruction when the shell refuses", async () => {
    installShell({ restart: async () => false });
    await decide();

    fireEvent.click(screen.getByRole("button", { name: "Reiniciar Datara" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /no se pudo reiniciar/i
    );
    // The window is still here, so the manual instruction must remain visible.
    expect(screen.getByText(/vuelve a abrir Datara/i)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Reiniciar Datara" })
    ).toBeTruthy();
  });

  it("leaves the button unavailable and says the restart could not be confirmed when the shell never answers", async () => {
    // A bridge call that never settles may still be a restart the shell is
    // completing. After the bound, offering the button again would let a retry
    // spawn a second process on the same database, so the control stays off and
    // the screen says the outcome could not be confirmed.
    const restart = vi.fn(() => new Promise<boolean>(() => {}));
    installShell({ restart });
    await decide();

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Reiniciar Datara" }));
      expect(
        (
          screen.getByRole("button", { name: "Reiniciando…" }) as HTMLButtonElement
        ).disabled
      ).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      const button = screen.getByRole("button", {
        name: "Reiniciar Datara",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
      expect(restart).toHaveBeenCalledTimes(1);
      // The manual instruction stays and the outcome is stated honestly.
      expect(screen.getByText(/vuelve a abrir Datara/i)).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toMatch(
        /no pudo confirmar/i
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows a retry after the shell itself refuses", async () => {
    let calls = 0;
    const restart = vi.fn(async () => {
      calls += 1;
      return calls > 1;
    });
    installShell({ restart });
    await decide();

    const button = () =>
      screen.getByRole("button", { name: "Reiniciar Datara" }) as HTMLButtonElement;

    fireEvent.click(button());
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /no se pudo reiniciar/i
    );
    expect(button().disabled).toBe(false);

    fireEvent.click(button());
    await waitFor(() => expect(restart).toHaveBeenCalledTimes(2));
  });
});

/* S9 / H4: the folder is the decision that comes before the wizard, not a rung
 * of it. Its eyebrow must name that, and no state of this screen may claim a
 * numbered position (the one it used to write collided with the lock's). */
describe("DataFolderScreen is not a numbered step (S9 / H4)", () => {
  it("names the previous decision in its eyebrow instead of a ladder position", () => {
    renderScreen();

    expect(screen.getByText("Antes de empezar")).toBeTruthy();
    expect(screen.queryByText(/paso \d+ de \d+/i)).toBeNull();
  });

  it("keeps the decision out of the ladder after choosing, restart honesty intact", async () => {
    chooseMock.mockResolvedValue({
      ...UNDECIDED,
      decided: true,
      path: "/otra/carpeta",
      synced_client: null,
    });
    renderScreen();
    fireEvent.change(screen.getByLabelText("Carpeta de datos"), {
      target: { value: "/otra/carpeta" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta del campo" })
    );

    await screen.findByRole("heading", { name: "Carpeta de datos elegida" });
    expect(screen.getByText("Antes de empezar")).toBeTruthy();
    // The decided state used to be the other "Paso 2 de 3".
    expect(screen.queryByText(/paso \d+ de \d+/i)).toBeNull();
    // The restart language is the folder's own and stays exactly as it was.
    expect(screen.getByText(/vuelve a abrir Datara/i)).toBeTruthy();
  });
});
