import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import FirstRunScreen from "../routes/FirstRunScreen";
import LockStepScreen from "../routes/LockStepScreen";
import { ONBOARDING_STEPS } from "../routes/setup/copy";
import { ApiError } from "../lib/api";

/* The screen talks to the network through the shared `api` wrapper, so the
 * tests mock that wrapper (not the hooks) and let the real queries/mutation
 * run. That way the error mapping and the auto-open live under test too. */
const { apiMock, getMock, postMock, navigateMock } = vi.hoisted(() => {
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
    navigateMock: vi.fn(),
  };
});

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, api: apiMock };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

/** Network the mocked wrapper answers: the session check and the local-profile
 * probe. `user` null means "no session" (the check rejects with 401).
 * `hosted` is the `hosted_accounts` flag the probe reports and `locked` the
 * `locked` flag (F1 / T4). */
const net: {
  user: unknown;
  exists: boolean;
  hosted: boolean;
  locked: boolean;
  rescueAttempts: { used: number; max_attempts: number; window_seconds: number };
} = {
  user: null,
  exists: false,
  hosted: false,
  locked: false,
  rescueAttempts: { used: 0, max_attempts: 5, window_seconds: 900 },
};

beforeEach(() => {
  vi.clearAllMocks();
  net.user = null;
  net.exists = false;
  net.hosted = false;
  net.locked = false;
  net.rescueAttempts = { used: 0, max_attempts: 5, window_seconds: 900 };
  navigateMock.mockReset();
  getMock.mockImplementation((url: string) => {
    if (url === "/api/auth/me") {
      return net.user
        ? Promise.resolve(net.user)
        : Promise.reject(new ApiError(401, {}));
    }
    if (url === "/api/auth/local-profile") {
      return Promise.resolve({
        exists: net.exists,
        hosted_accounts: net.hosted,
        locked: net.locked,
        rescue_attempts: net.rescueAttempts,
      });
    }
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
  postMock.mockResolvedValue({
    id: 1,
    email: null,
    name: "Ana",
    pending_deletion_at: null,
  });
});

describe("FirstRunScreen (F1 / T2c)", () => {
  it("shows the creation form when there is no local profile", async () => {
    renderWithProviders(<FirstRunScreen />);

    expect(
      await screen.findByRole("heading", { name: "Crea tu perfil" }),
    ).toBeTruthy();
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Crear perfil" })).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("refuses a blank name", async () => {
    postMock.mockRejectedValue(
      new ApiError(422, { detail: "Name is required" }),
    );

    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Crear perfil" }),
    );

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile", {
        name: "",
      }),
    );
    expect(
      await screen.findByText("Escribe un nombre para tu perfil."),
    ).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("names the untrusted origin on a 403 instead of blaming the mode (D31)", async () => {
    // The server refused the POST because this origin is not allowed --
    // `DATARA_APP_URL` missing on a local install, the exact case that read as
    // "Datara is not in local mode" while the app WAS in local mode.
    postMock.mockRejectedValue(
      new ApiError(403, {
        detail:
          "Cross-origin request rejected: the Origin/Referer is not an allowed Datara origin.",
        code: "csrf_origin_rejected",
      }),
    );

    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Crear perfil" }),
    );

    expect(
      await screen.findByText(/la dirección desde la que está abierta la app/i),
    ).toBeTruthy();
    // The two 403s are different causes: the mode line must not be spent here.
    expect(screen.queryByText(/no está en modo local/i)).toBeNull();
  });

  it("keeps the local-mode line for the mode gate's 403 (D31)", async () => {
    // Same status, other cause: nothing about origins is true here, so the
    // sentence that sends the analyst to the mode is the right one.
    postMock.mockRejectedValue(
      new ApiError(403, { detail: "Local profile is only available in local mode" }),
    );

    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Crear perfil" }),
    );

    expect(
      await screen.findByText(/no está en modo local/i),
    ).toBeTruthy();
    expect(
      screen.queryByText(/la dirección desde la que está abierta la app/i),
    ).toBeNull();
  });

  it("creates the profile with a valid name and lands on /app", async () => {
    renderWithProviders(<FirstRunScreen />);
    fireEvent.change(await screen.findByRole("textbox"), {
      target: { value: "Ana" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear perfil" }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile", {
        name: "Ana",
      }),
    );
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/app", { replace: true }),
    );
  });

  it("opens an existing profile automatically, with no click", async () => {
    net.exists = true;

    renderWithProviders(<FirstRunScreen />);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile", {}),
    );
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/app", { replace: true }),
    );
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the retry when the automatic open fails", async () => {
    net.exists = true;
    postMock.mockRejectedValueOnce(new ApiError(500, { detail: "boom" }));

    renderWithProviders(<FirstRunScreen />);

    const retry = await screen.findByRole("button", {
      name: "Vuelve a intentarlo",
    });
    expect(navigateMock).not.toHaveBeenCalled();

    fireEvent.click(retry);

    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/app", { replace: true }),
    );
  });

  it("offers the local profile form when there are hosted accounts and no local profile", async () => {
    // D3 used to send this visitor to the email login, which in local mode is no
    // longer a route: the redirect bounced back here and parked the screen on a
    // spinner. The maintainer reversed the decision on 15/12/2026, so the form
    // is what the visitor gets, with a notice that the email accounts exist but
    // are not used in local mode.
    net.hosted = true;

    renderWithProviders(<FirstRunScreen />);

    expect(await screen.findByRole("textbox")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Crear perfil" })).toBeTruthy();
    expect(screen.getByText(/en modo local no se/i)).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalled();
    expect(postMock).not.toHaveBeenCalled();
  });

  it("still auto-opens the profile when hosted accounts are also present", async () => {
    net.exists = true;
    net.hosted = true;

    renderWithProviders(<FirstRunScreen />);

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile", {}),
    );
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/app", { replace: true }),
    );
    expect(navigateMock).not.toHaveBeenCalledWith("/login", { replace: true });
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("sends an already signed-in visitor straight to /app", async () => {
    net.user = { id: 1, email: null, name: "Ana", pending_deletion_at: null };

    renderWithProviders(<FirstRunScreen />);

    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/app", { replace: true }),
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(postMock).not.toHaveBeenCalled();
  });

  it("asks for the password instead of opening a locked profile", async () => {
    net.exists = true;
    net.locked = true;

    renderWithProviders(<FirstRunScreen />);

    expect(
      await screen.findByRole("heading", { name: "Abre tu perfil" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Contraseña")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abrir" })).toBeTruthy();
    // The dead end is stated plainly (D4): losing both secrets means starting over.
    expect(
      screen.getByText(
        /Si olvidas la contraseña y pierdes la clave de rescate/i,
      ),
    ).toBeTruthy();
    // The lock must never be bypassed by the silent auto-open (D4).
    expect(postMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("shows the inline error when the password is wrong", async () => {
    net.exists = true;
    net.locked = true;
    postMock.mockRejectedValueOnce(new ApiError(401, { detail: "Invalid password" }));

    renderWithProviders(<FirstRunScreen />);
    fireEvent.change(await screen.findByLabelText("Contraseña"), {
      target: { value: "mala" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Abrir" }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile/open", {
        password: "mala",
      }),
    );
    expect(await screen.findByText("La contraseña no es correcta.")).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("opens the locked profile with the right password and lands on /app", async () => {
    net.exists = true;
    net.locked = true;

    renderWithProviders(<FirstRunScreen />);
    fireEvent.change(await screen.findByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Abrir" }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile/open", {
        password: "secreto123",
      }),
    );
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/app", { replace: true }),
    );
  });

  it("rescues a locked profile, shows the new key once and lands on /app", async () => {
    net.exists = true;
    net.locked = true;
    // A successful rescue opens a session and rotates the key: the server
    // returns only the NEW key, so the session check must answer now.
    postMock.mockImplementation((url: string) => {
      if (url === "/api/auth/local-profile/rescue") {
        net.user = { id: 1, email: null, name: "Ana", pending_deletion_at: null };
        return Promise.resolve({ rescue_key: "CLAVE-NUEVA" });
      }
      return Promise.resolve({
        id: 1,
        email: null,
        name: "Ana",
        pending_deletion_at: null,
      });
    });

    renderWithProviders(<FirstRunScreen />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Usar la clave de rescate" }),
    );
    fireEvent.change(screen.getByLabelText("Clave de rescate"), {
      target: { value: "CLAVE-VIEJA" },
    });
    fireEvent.change(screen.getByLabelText("Contraseña nueva"), {
      target: { value: "otra-clave-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Usar clave de rescate" }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile/rescue", {
        rescue_key: "CLAVE-VIEJA",
        new_password: "otra-clave-123",
      }),
    );
    // The new key is revealed once and the screen waits for the analyst to keep it.
    expect(await screen.findByText("CLAVE-NUEVA")).toBeTruthy();
    expect(
      screen.getByText("Guarda esta clave nueva: no se vuelve a mostrar."),
    ).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/app", { replace: true }),
    );
  });
});

describe("FirstRunScreen start-over (S1 / S2 / S5)", () => {
  /** The warning panel is only reachable from the locked branch. */
  function renderLocked() {
    net.exists = true;
    net.locked = true;
    return renderWithProviders(<FirstRunScreen />);
  }

  async function openStartOver() {
    fireEvent.click(
      await screen.findByRole("button", { name: "Crear nueva cuenta" }),
    );
  }

  function typeConfirmation(value: string) {
    fireEvent.change(screen.getByLabelText(/Escribe ELIMINAR/i), {
      target: { value },
    });
  }

  it("offers the start-over button on the locked branch (S1)", async () => {
    renderLocked();

    expect(
      await screen.findByRole("button", { name: "Crear nueva cuenta" }),
    ).toBeTruthy();
    // The old copy promised "empezar de cero" with no button; it must not lie.
    expect(screen.queryByText(/la única salida/i)).toBeNull();
  });

  it("shows the warning and the typed confirmation before removing anything (S2)", async () => {
    renderLocked();
    await openStartOver();

    expect(
      screen.getByRole("heading", { name: "Crear una cuenta nueva" }),
    ).toBeTruthy();
    expect(screen.getByText(/no se puede deshacer/i)).toBeTruthy();
    expect(
      screen.getByText(/Las cuentas con correo no se ven afectadas/i),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(/Escribe ELIMINAR/i),
    ).toBeTruthy();
    const confirm = screen.getByRole("button", {
      name: "Eliminar y crear cuenta nueva",
    }) as HTMLButtonElement;
    // Nothing in the first click may remove anything: only the word arms it.
    expect(confirm.disabled).toBe(true);
    expect(postMock).not.toHaveBeenCalled();
  });

  it("arms the confirmation only with the exact word (S2)", async () => {
    renderLocked();
    await openStartOver();
    const confirm = () =>
      screen.getByRole("button", {
        name: "Eliminar y crear cuenta nueva",
      }) as HTMLButtonElement;

    typeConfirmation("eliminar");
    expect(confirm().disabled).toBe(true);

    typeConfirmation("ELIMINAR");
    expect(confirm().disabled).toBe(false);
  });

  it("cancels the start-over without removing anything (S2)", async () => {
    renderLocked();
    await openStartOver();

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(
      screen.queryByRole("heading", { name: "Crear una cuenta nueva" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Crear nueva cuenta" }),
    ).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  it("wipes the local account and lands on the creation form (S3)", async () => {
    postMock.mockImplementation((url: string) => {
      if (url === "/api/auth/local-profile/reset") {
        net.exists = false;
        net.locked = false;
        net.user = null;
        return Promise.resolve(undefined);
      }
      return Promise.resolve({
        id: 1,
        email: null,
        name: "Ana",
        pending_deletion_at: null,
      });
    });

    renderLocked();
    await openStartOver();
    typeConfirmation("ELIMINAR");
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar y crear cuenta nueva" }),
    );

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile/reset", {
        confirmation: "ELIMINAR",
      }),
    );
    expect(
      await screen.findByRole("heading", { name: "Crea tu perfil" }),
    ).toBeTruthy();
  });

  it("keeps the locked rescue path reachable when a hosted account exists (S5)", async () => {
    net.hosted = true;
    renderLocked();

    expect(
      await screen.findByRole("heading", { name: "Abre tu perfil" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Crear nueva cuenta" }),
    ).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalledWith("/login", { replace: true });
  });

  it("keeps the creation form after a start-over when a hosted account exists (S5)", async () => {
    net.hosted = true;
    postMock.mockImplementation((url: string) => {
      if (url === "/api/auth/local-profile/reset") {
        net.exists = false;
        net.locked = false;
        net.user = null;
        return Promise.resolve(undefined);
      }
      return Promise.resolve({
        id: 1,
        email: null,
        name: "Ana",
        pending_deletion_at: null,
      });
    });

    renderLocked();
    await openStartOver();
    typeConfirmation("ELIMINAR");
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar y crear cuenta nueva" }),
    );

    expect(
      await screen.findByRole("heading", { name: "Crea tu perfil" }),
    ).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalledWith("/login", { replace: true });
  });
});

describe("FirstRunScreen entry states (S1 / S5 / S6)", () => {
  it("welcomes the analyst with the entry copy, never \"Primera vez\" (S1)", async () => {
    renderWithProviders(<FirstRunScreen />);

    // The greeting is the eyebrow, not the legacy process label.
    expect(await screen.findByText(/te damos la bienvenida/i)).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Crea tu perfil" }),
    ).toBeTruthy();
    expect(screen.queryByText(/primera vez/i)).toBeNull();
  });

  it("offers to unlock an existing profile instead of creating one (S6)", async () => {
    // An existing profile can never be replaced by a second one: when the
    // automatic open fails, the screen retries the open, it does not fall back
    // to the creation form.
    net.exists = true;
    postMock.mockRejectedValueOnce(new ApiError(500, { detail: "boom" }));

    renderWithProviders(<FirstRunScreen />);

    expect(
      await screen.findByRole("heading", {
        name: "Ya hay un perfil en este equipo",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Vuelve a intentarlo" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Crear perfil" })).toBeNull();
  });

  it("tells the lost-key dead end that starting over deletes the uploads (S6)", async () => {
    net.exists = true;
    net.locked = true;

    renderWithProviders(<FirstRunScreen />);

    expect(
      await screen.findByRole("heading", {
        name: "Si perdiste las dos, no hay entrada",
      }),
    ).toBeTruthy();
    expect(screen.getByText(/borra el perfil y todo lo que subiste/i)).toBeTruthy();
    expect(screen.getByText(/No hay vuelta atrás/i)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Crear nueva cuenta" }),
    ).toBeTruthy();
    // The server removes the uploaded bytes on reset (`auth.py:1128` calls
    // `remove_user_uploads`), so the copy may not promise the files survive.
    expect(screen.queryByText(/los archivos siguen en la carpeta/i)).toBeNull();
  });

  it("renders a failure under its own field as an alert (S6)", async () => {
    postMock.mockRejectedValue(
      new ApiError(422, { detail: "Name is required" }),
    );

    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Crear perfil" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Escribe un nombre para tu perfil.");
    expect(alert.className).toContain("d-field-error");
    const field = screen.getByLabelText("Nombre").closest(".d-field");
    expect(field).not.toBeNull();
    expect(field?.contains(alert)).toBe(true);
  });

  it("does not pin a server failure on the name field (R3-002)", async () => {
    postMock.mockRejectedValueOnce(new ApiError(500, { detail: "boom" }));

    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Crear perfil" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.className).toContain("d-alert-error");
    const field = screen.getByLabelText("Nombre").closest(".d-field");
    expect(field?.contains(alert)).toBe(false);
  });

  it("puts a too-short new password under the password field (R3-001)", async () => {
    net.exists = true;
    net.locked = true;
    postMock.mockRejectedValue(
      new ApiError(422, { detail: "Password must be at least 8 characters" }),
    );

    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Usar la clave de rescate" }),
    );
    fireEvent.change(screen.getByLabelText("Clave de rescate"), {
      target: { value: "CLAVE-VIEJA" },
    });
    fireEvent.change(screen.getByLabelText("Contraseña nueva"), {
      target: { value: "corta" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar clave de rescate" }),
    );

    const alert = await screen.findByRole("alert");
    const field = screen
      .getByLabelText("Contraseña nueva")
      .closest(".d-field");
    expect(field?.contains(alert)).toBe(true);
    expect(
      screen.getByLabelText("Clave de rescate").closest(".d-field")
        ?.contains(alert),
    ).toBe(false);
  });

  it("puts a schema 422 under the rescue key, not the password (R3-001)", async () => {
    net.exists = true;
    net.locked = true;
    postMock.mockRejectedValue(
      new ApiError(422, { detail: [{ loc: ["body", "rescue_key"], msg: "string required" }] }),
    );

    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Usar la clave de rescate" }),
    );
    fireEvent.change(screen.getByLabelText("Clave de rescate"), {
      target: { value: "CLAVE-VIEJA" },
    });
    fireEvent.change(screen.getByLabelText("Contraseña nueva"), {
      target: { value: "otra-clave-123" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar clave de rescate" }),
    );

    const alert = await screen.findByRole("alert");
    expect(
      screen.getByLabelText("Clave de rescate").closest(".d-field")
        ?.contains(alert),
    ).toBe(true);
    expect(
      screen.getByLabelText("Contraseña nueva").closest(".d-field")
        ?.contains(alert),
    ).toBe(false);
  });
});

describe("FirstRunScreen rescue attempt counter (S5)", () => {
  /** The counter belongs to the rescue path only: the password door has no
   * counter of its own, and the status read is the only source before typing. */
  function renderLockedRescue() {
    net.exists = true;
    net.locked = true;
    return renderWithProviders(<FirstRunScreen />);
  }

  async function openRescue() {
    fireEvent.click(
      await screen.findByRole("button", { name: "Usar la clave de rescate" }),
    );
  }

  function submitRescue() {
    fireEvent.change(screen.getByLabelText("Clave de rescate"), {
      target: { value: "CLAVE-VIEJA" },
    });
    fireEvent.change(screen.getByLabelText("Contraseña nueva"), {
      target: { value: "otra-clave-123" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar clave de rescate" }),
    );
  }

  it("shows how many attempts are left from the status read (S5)", async () => {
    net.rescueAttempts = { used: 2, max_attempts: 5, window_seconds: 900 };

    renderLockedRescue();
    await openRescue();

    // The board's sentence, with the live numbers the status read carries.
    expect(await screen.findByText("Van 2 de 5 intentos")).toBeTruthy();
  });

  it("updates what is left after a failed rescue (S5)", async () => {
    net.rescueAttempts = { used: 2, max_attempts: 5, window_seconds: 900 };
    postMock.mockRejectedValue(
      new ApiError(401, {
        detail: {
          code: "invalid_rescue_key",
          message: "La clave de rescate no es válida.",
          attempts_used: 3,
          attempts_remaining: 2,
          max_attempts: 5,
          window_seconds: 900,
        },
      }),
    );

    renderLockedRescue();
    await openRescue();
    submitRescue();

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/auth/local-profile/rescue", {
        rescue_key: "CLAVE-VIEJA",
        new_password: "otra-clave-123",
      }),
    );
    // The wrong-key line survives, and what is left now comes from the 401
    // detail instead of a second read.
    expect(
      await screen.findByText(
        "La clave de rescate no es correcta. Te quedan 2 intentos.",
      ),
    ).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("says too many attempts and keeps the form alive on a 429 (S5)", async () => {
    postMock.mockRejectedValue(
      new ApiError(429, { detail: "Too many attempts, try again later" }),
    );

    renderLockedRescue();
    await openRescue();
    submitRescue();

    expect(
      await screen.findByText(/demasiados intentos con la clave de rescate/i),
    ).toBeTruthy();
    // The wait ends on its own: the form must stay usable instead of locking
    // the analyst out of the only way back in.
    expect(screen.getByLabelText("Clave de rescate")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Usar clave de rescate" }),
    ).toBeTruthy();
    expect(navigateMock).not.toHaveBeenCalled();
  });
});

describe("FirstRunScreen rescue-key reveal (S1 / H8)", () => {
  const RESCUE_KEY = "CLAVE-NUEVA";

  /** Reach the one-time reveal through the real rescue flow: a locked profile,
   * the rescue form, and the server rotating the key. */
  function setupRescue() {
    net.exists = true;
    net.locked = true;
    postMock.mockImplementation((url: string) => {
      if (url === "/api/auth/local-profile/rescue") {
        net.user = { id: 1, email: null, name: "Ana", pending_deletion_at: null };
        return Promise.resolve({ rescue_key: RESCUE_KEY });
      }
      return Promise.resolve({
        id: 1,
        email: null,
        name: "Ana",
        pending_deletion_at: null,
      });
    });
  }

  async function revealKey() {
    renderWithProviders(<FirstRunScreen />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Usar la clave de rescate" }),
    );
    fireEvent.change(screen.getByLabelText("Clave de rescate"), {
      target: { value: "CLAVE-VIEJA" },
    });
    fireEvent.change(screen.getByLabelText("Contraseña nueva"), {
      target: { value: "otra-clave-123" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Usar clave de rescate" }),
    );
    await screen.findByText(RESCUE_KEY);
  }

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

  it("copies the exact key to the clipboard and confirms it (S1)", async () => {
    setupRescue();
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    await revealKey();
    fireEvent.click(screen.getByRole("button", { name: "Copiar" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(RESCUE_KEY));
    expect(
      await screen.findByText("Clave copiada al portapapeles."),
    ).toBeTruthy();
  });

  it("does not pretend the copy worked when the clipboard rejects (S1)", async () => {
    setupRescue();
    stubClipboard(vi.fn().mockRejectedValue(new Error("denied")));

    await revealKey();
    fireEvent.click(screen.getByRole("button", { name: "Copiar" }));

    // The honest failure line names the manual fallback instead of a fake ok.
    expect(await screen.findByText(/no se pudo copiar/i)).toBeTruthy();
    expect(screen.getByText(/copiarla a mano/i)).toBeTruthy();
    expect(screen.queryByText("Clave copiada al portapapeles.")).toBeNull();
  });

  it("exposes the key well as selectable text (S1)", async () => {
    setupRescue();

    await revealKey();
    const well = screen.getByText(RESCUE_KEY).closest("pre") as HTMLElement;

    expect(well.style.userSelect).toBe("text");
  });

  it("selects the whole key on click as a manual fallback (S1)", async () => {
    setupRescue();

    await revealKey();
    const well = screen.getByText(RESCUE_KEY).closest("pre") as HTMLElement;
    fireEvent.click(well);

    expect(window.getSelection()?.toString()).toBe(RESCUE_KEY);
  });
});

/* S9 / H4: the onboarding rail draws the ladder every screen numbers from, and
 * the lock wall takes its real place in it. The data-folder decision is not a
 * rung, so two screens can no longer claim the same step. */
describe("FirstRunScreen onboarding ladder (S9 / H4)", () => {
  /** The rail's numbered labels as rendered text, keyed by their number. */
  function railLabels(): Map<string, string> {
    const labels = new Map<string, string>();
    for (const item of within(screen.getByRole("list")).getAllByRole(
      "listitem",
    )) {
      const [number, ...rest] = (item.textContent ?? "").trim().split(" ");
      labels.set(number, rest.join(" "));
    }
    return labels;
  }

  it("draws the rail from the one ladder, in order", async () => {
    renderWithProviders(<FirstRunScreen />);
    await screen.findByRole("heading", { name: "Crea tu perfil" });

    const rail = screen.getByRole("list");
    expect([...railLabels().values()]).toEqual([...ONBOARDING_STEPS]);
    // The folder decision is not a rung; the lock replaces it.
    expect(within(rail).queryByText(/carpeta de datos/i)).toBeNull();
    expect(
      railLabels().get(String(ONBOARDING_STEPS.indexOf("Bloqueo") + 1)),
    ).toBe("Bloqueo");
  });

  it("highlights only the profile rung on the first step", async () => {
    renderWithProviders(<FirstRunScreen />);
    await screen.findByRole("heading", { name: "Crea tu perfil" });

    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    const current = items.filter(
      (item) => item.getAttribute("aria-current") === "step",
    );
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toBe("1 Perfil");
  });

  it("gives the lock wall the rung the rail labels Bloqueo, never the folder's", async () => {
    const first = renderWithProviders(<FirstRunScreen />);
    await screen.findByRole("heading", { name: "Crea tu perfil" });
    const labels = railLabels();
    first.unmount();

    renderWithProviders(<LockStepScreen />);
    const counter = screen.getByText(/^Paso \d+ de \d+$/).textContent ?? "";
    const match = /^Paso (\d+) de (\d+)$/.exec(counter)!;
    const number = match[1];
    const total = match[2];

    // The total follows the list, so adding a rung moves this number on its own.
    expect(total).toBe(String(ONBOARDING_STEPS.length));
    // The wall is the lock, not the folder and not the provider: no collision.
    expect(labels.get(number)).toBe("Bloqueo");
    expect(labels.get(number)).not.toBe("Proveedor");
  });
});
