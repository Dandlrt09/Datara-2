import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";

/* F1 / T3: the lock is mandatory on the onboarding path (S1/S4). The screen and
 * the gate talk to the network through the shared hooks, so these tests mock
 * `useAuth` (like `ProfileLock.test.tsx`) and let the real components render:
 * the wall with no way to postpone, the one-time rescue key, and the gate that
 * keys on the server's `lock_required` are what is under test. */
const { useMeMock, statusMock, lockState } = vi.hoisted(() => ({
  useMeMock: vi.fn(),
  statusMock: vi.fn(),
  lockState: { mutate: vi.fn(), isPending: false },
}));

vi.mock("../queries/useAuth", () => ({
  useMe: () => useMeMock(),
  useLocalProfileStatus: () => statusMock(),
  useLocalProfileLock: () => ({
    mutate: lockState.mutate,
    isPending: lockState.isPending,
  }),
  LOCAL_PASSWORD_MIN_LENGTH: 8,
}));

import LockStepScreen from "../routes/LockStepScreen";
import AppShell from "../routes/AppShell";
import { ONBOARDING_STEPS } from "../routes/setup/copy";

function localUser() {
  return {
    data: { id: 1, email: null, name: "Ana", pending_deletion_at: null },
    isLoading: false,
    error: null,
  };
}

/** The server's truth for a profile that exists with no password (S1/S2): the
 * lock is required. `lock_step_pending` is deliberately false, so the gate
 * tests prove the wizard flag no longer decides access. */
function requiredStatus() {
  return {
    data: {
      exists: true,
      hosted_accounts: false,
      locked: false,
      lock_required: true,
      lock_step_pending: false,
    },
    isLoading: false,
    error: null,
  };
}

/** The inverse: the wizard flag says the step is pending, but the server says no
 * lock is required, so the wall must not appear. */
function flagOnlyStatus() {
  return {
    data: {
      exists: true,
      hosted_accounts: false,
      locked: false,
      lock_required: false,
      lock_step_pending: true,
    },
    isLoading: false,
    error: null,
  };
}

/** A status read that failed at mount: no data, an error, and a retry hook.
 * This is what a single 500 used to turn into a released app. */
function errorStatus(refetch: () => void = () => {}) {
  return {
    data: undefined,
    isLoading: false,
    error: new Error("status unavailable"),
    isError: true,
    refetch,
  };
}

describe("LockStepScreen (F1 / T3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lockState.mutate.mockReset();
    lockState.isPending = false;
  });

  it("offers the mandatory lock before the API-key setup, with no way to postpone", () => {
    renderWithProviders(<LockStepScreen />);

    expect(
      screen.getByRole("heading", { name: "Protege tu perfil" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Activar el bloqueo" }),
    ).toBeTruthy();
    // S4: postponing is gone, so the button that named it is absent.
    expect(screen.queryByRole("button", { name: "Ahora no" })).toBeNull();
    // The copy says the password is required to continue, not optional.
    expect(screen.getByText(/obligatoria para continuar/i)).toBeTruthy();
    expect(screen.queryByText(/el bloqueo es opcional/i)).toBeNull();
  });

  it("activates the lock and shows the rescue key exactly once", async () => {
    lockState.mutate.mockImplementation(
      (
        _body: unknown,
        options: { onSuccess: (data: { rescue_key: string }) => void },
      ) => options.onSuccess({ rescue_key: "RESCATE-123" }),
    );
    const onAnswered = vi.fn();

    renderWithProviders(<LockStepScreen onAnswered={onAnswered} />);
    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Activar el bloqueo" }));

    await waitFor(() =>
      expect(lockState.mutate).toHaveBeenCalledWith(
        { password: "secreto123" },
        expect.anything(),
      ),
    );
    // The key is revealed once and never stored; the form is replaced.
    expect(screen.getByText("RESCATE-123")).toBeTruthy();
    expect(
      screen.getByText(/Guárdala en un lugar seguro. No se vuelve a mostrar./i),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Activar el bloqueo" }),
    ).toBeNull();
    // The gate is not released until the analyst keeps the key.
    expect(onAnswered).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

    expect(onAnswered).toHaveBeenCalledTimes(1);
  });

  it("keeps the wall and its error line when activation fails", async () => {
    lockState.mutate.mockImplementation(
      (_body: unknown, options: { onError: () => void }) => options.onError(),
    );
    const onAnswered = vi.fn();

    renderWithProviders(<LockStepScreen onAnswered={onAnswered} />);
    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Activar el bloqueo" }));

    // The screen reacts honestly: the existing error line stays, the form is
    // still there, and the gate was not released.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "No se pudo activar el bloqueo. Vuelve a intentarlo.",
    );
    expect(
      screen.getByRole("button", { name: "Activar el bloqueo" }),
    ).toBeTruthy();
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it("numbers the wall from the onboarding ladder, never as a literal", () => {
    renderWithProviders(<LockStepScreen />);

    // S9 / H4: the position is resolved from the one list, so the expected
    // text moves on its own when a step is added to the ladder; a number
    // written here would stay behind and collide with another screen.
    const position = ONBOARDING_STEPS.indexOf("Bloqueo") + 1;
    expect(
      screen.getByText(`Paso ${position} de ${ONBOARDING_STEPS.length}`),
    ).toBeTruthy();
    // The retired "Primera vez" label does not come back.
    expect(screen.queryByText(/primera vez/i)).toBeNull();
  });

  it("keeps the same ladder number on the rescue-key well (S9 / H4)", async () => {
    lockState.mutate.mockImplementation(
      (
        _body: unknown,
        options: { onSuccess: (data: { rescue_key: string }) => void },
      ) => options.onSuccess({ rescue_key: "RESCATE-123" }),
    );

    renderWithProviders(<LockStepScreen />);
    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Activar el bloqueo" }));

    // The reveal replaces the form but keeps the wall's real place: both
    // faces of the step carry the same number from the same list.
    const position = ONBOARDING_STEPS.indexOf("Bloqueo") + 1;
    expect(await screen.findByText("RESCATE-123")).toBeTruthy();
    expect(
      screen.getByText(`Paso ${position} de ${ONBOARDING_STEPS.length}`),
    ).toBeTruthy();
  });

  it("renders a mismatched confirmation inside the wall with role=alert", () => {
    renderWithProviders(<LockStepScreen />);

    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), {
      target: { value: "otra-clave" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Activar el bloqueo" }));

    const alert = screen.getByRole("alert");
    // The copy is kept verbatim: the mismatch is the only failure this step
    // can show (see the entry front's `## Divergencias conocidas`).
    expect(alert.textContent).toBe("Las contraseñas no coinciden.");
    // It lives inside the wall as `.d-wall-error`, not as a banner elsewhere.
    expect(alert.className).toContain("d-wall-error");
    expect(alert.closest(".d-wall-panel")).not.toBeNull();
    // Client-side validation stopped the request.
    expect(lockState.mutate).not.toHaveBeenCalled();
  });

  it("tells the analyst to keep the rescue key outside this machine", async () => {
    lockState.mutate.mockImplementation(
      (
        _body: unknown,
        options: { onSuccess: (data: { rescue_key: string }) => void },
      ) => options.onSuccess({ rescue_key: "RESCATE-123" }),
    );

    renderWithProviders(<LockStepScreen />);
    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Activar el bloqueo" }));

    // Shown once, and a copy on the same disk saves nobody (S6).
    expect(
      await screen.findByText(
        /fuera de este equipo: en un gestor de contraseñas o en papel/i,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/en el mismo disco no te salva de nada/i),
    ).toBeTruthy();
  });
});

describe("LockStep gate (F1 / T3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lockState.mutate.mockReset();
  });

  it("sends a signed-in local analyst to the lock screen when lock_required", async () => {
    useMeMock.mockReturnValue(localUser());
    statusMock.mockReturnValue(requiredStatus());

    renderWithProviders(<AppShell />, { route: "/app/chat", path: "/app/*" });

    expect(
      await screen.findByRole("heading", { name: "Protege tu perfil" }),
    ).toBeTruthy();
    // The app itself is not reachable while the lock is required.
    expect(screen.queryByText("Datara")).toBeNull();
  });

  it("keys the wall on lock_required alone, never on the wizard flag", async () => {
    useMeMock.mockReturnValue(localUser());

    // lock_required true + lock_step_pending false: the wall still appears.
    statusMock.mockReturnValue(requiredStatus());
    const first = renderWithProviders(<AppShell />, {
      route: "/app/chat",
      path: "/app/*",
    });
    expect(
      await screen.findByRole("heading", { name: "Protege tu perfil" }),
    ).toBeTruthy();
    first.unmount();

    // lock_required false + lock_step_pending true: the flag alone opens nothing.
    statusMock.mockReturnValue(flagOnlyStatus());
    renderWithProviders(<AppShell />, { route: "/app/chat", path: "/app/*" });
    expect(await screen.findByText("Datara")).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Protege tu perfil" }),
    ).toBeNull();
  });

  it("shows the Spanish loading copy while the lock-step chunk loads (D3)", () => {
    useMeMock.mockReturnValue(localUser());
    statusMock.mockReturnValue(requiredStatus());

    renderWithProviders(<AppShell />, { route: "/app/chat", path: "/app/*" });

    // The lock-step route's own Suspense fallback: one line from the shared
    // `LazyRoute`. The maintainer kept it in neutral Spanish (D3), so the
    // English `Loading...` of the shell's private loaders never shows here.
    expect(screen.getByText("Cargando la pantalla…")).toBeTruthy();
    expect(screen.queryByText("Loading...")).toBeNull();
  });

  it("releases the gate once the lock is activated and the key is kept", async () => {
    useMeMock.mockReturnValue(localUser());
    statusMock.mockReturnValue(requiredStatus());
    lockState.mutate.mockImplementation(
      (
        _body: unknown,
        options: { onSuccess: (data: { rescue_key: string }) => void },
      ) => options.onSuccess({ rescue_key: "RESCATE-123" }),
    );

    renderWithProviders(<AppShell />, { route: "/app/chat", path: "/app/*" });
    await screen.findByRole("heading", { name: "Protege tu perfil" });

    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Activar el bloqueo" }));
    expect(await screen.findByText("RESCATE-123")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

    // The status query is still stale (lock_required), but the gate released on
    // the answer, so the app is reachable instead of showing the screen forever.
    expect(await screen.findByText("Datara")).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Protege tu perfil" }),
    ).toBeNull();
  });

  it("keeps the app unreachable when the status query fails at mount", async () => {
    useMeMock.mockReturnValue(localUser());
    statusMock.mockReturnValue(errorStatus());

    renderWithProviders(<AppShell />, { route: "/app/chat", path: "/app/*" });

    // A failed status read must not release the mandatory step: the panel
    // explains the failure and offers a retry, and the app stays out of reach.
    expect(
      await screen.findByText(/no pudimos comprobar/i),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByText("Datara")).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Protege tu perfil" }),
    ).toBeNull();
  });

  it("resolves the gate after the failed status read is retried", async () => {
    useMeMock.mockReturnValue(localUser());
    const refetch = vi.fn(() => {
      statusMock.mockReturnValue(requiredStatus());
    });
    statusMock.mockReturnValue(errorStatus(refetch));

    const { rerender } = renderWithProviders(<AppShell />, {
      route: "/app/chat",
      path: "/app/*",
    });
    await screen.findByRole("button", { name: "Reintentar" });

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetch).toHaveBeenCalledTimes(1);

    // The refetch succeeded: the status now reports the lock required, so the
    // gate resolves to the wall instead of the app.
    rerender(<AppShell />);
    expect(
      await screen.findByRole("heading", { name: "Protege tu perfil" }),
    ).toBeTruthy();
    expect(screen.queryByText("Datara")).toBeNull();
  });
});
