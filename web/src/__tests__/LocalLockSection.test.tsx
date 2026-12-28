import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { LocalLockSection } from "../components/LocalLockSection";
import { ApiError } from "../lib/api";

/* The section talks to the rotation route through the real
 * `useLocalProfileRotateRescue` hook, so the tests mock the `api` wrapper (not
 * the hook) and let the error mapping run. Only the status and lock hooks are
 * stubbed, because this suite owns the section in isolation. */
const { postMock, statusMock, lockMutate } = vi.hoisted(() => ({
  postMock: vi.fn(),
  statusMock: vi.fn(),
  lockMutate: vi.fn(),
}));

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return {
    ...actual,
    api: {
      get: vi.fn(),
      post: postMock,
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock("../queries/useAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../queries/useAuth")>();
  return {
    ...actual,
    useLocalProfileStatus: () => statusMock(),
    useLocalProfileLock: () => ({ mutate: lockMutate, isPending: false }),
  };
});

function lockedStatus() {
  return {
    data: {
      exists: true,
      hosted_accounts: false,
      locked: true,
      lock_step_pending: false,
    },
    isLoading: false,
    error: null,
  };
}

function unlockedStatus() {
  return {
    data: {
      exists: true,
      hosted_accounts: false,
      locked: false,
      lock_step_pending: false,
    },
    isLoading: false,
    error: null,
  };
}

function renderSection() {
  const onChangePassword = vi.fn();
  const onCancel = vi.fn();
  renderWithProviders(
    <LocalLockSection
      onChangePassword={onChangePassword}
      onCancel={onCancel}
    />,
  );
  return { onChangePassword, onCancel };
}

function openRotateForm() {
  fireEvent.click(
    screen.getByRole("button", { name: "Generar una clave nueva" }),
  );
}

function submitRotate(password: string) {
  fireEvent.change(screen.getByLabelText("Contraseña actual"), {
    target: { value: password },
  });
  fireEvent.click(screen.getByRole("button", { name: "Generar clave nueva" }));
}

describe("LocalLockSection locked state (S3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the lock state and reaches the change-password flow (S3)", () => {
    statusMock.mockReturnValue(lockedStatus());
    const { onChangePassword } = renderSection();

    expect(
      screen.getByRole("heading", { name: "Bloqueo del perfil" }),
    ).toBeTruthy();
    expect(screen.getByText("Bloqueado")).toBeTruthy();
    // S3: the section reaches the real flow instead of pointing at another
    // screen by label.
    expect(
      screen.queryByText(/usa la fila Contraseña en Tu cuenta/i),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Cambiar contraseña" }),
    );

    expect(onChangePassword).toHaveBeenCalledTimes(1);
  });

  it("warns that the new key retires the current one before rotating (S3)", () => {
    statusMock.mockReturnValue(lockedStatus());
    renderSection();

    openRotateForm();

    // The consequence is stated before anything is sent, not after.
    expect(
      screen.getByText(/la clave actual deja de funcionar/i),
    ).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  it("rotates with the typed password and shows the new key once (S2)", async () => {
    statusMock.mockReturnValue(lockedStatus());
    postMock.mockResolvedValue({ rescue_key: "CLAVE-NUEVA" });
    renderSection();

    openRotateForm();
    submitRotate("secreto123");

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        "/api/auth/local-profile/rotate-rescue",
        { password: "secreto123" },
      ),
    );
    // One reveal: the returned key replaces the form, copy included.
    expect(await screen.findByText("CLAVE-NUEVA")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copiar" })).toBeTruthy();
    expect(screen.queryByLabelText("Contraseña actual")).toBeNull();
  });

  it("shows the server's message and the attempts left on a wrong password (S3)", async () => {
    statusMock.mockReturnValue(lockedStatus());
    postMock.mockRejectedValue(
      new ApiError(401, {
        detail: {
          code: "invalid_password",
          message: "La contraseña no es correcta.",
          attempts_used: 3,
          attempts_remaining: 2,
          max_attempts: 5,
          window_seconds: 900,
        },
      }),
    );
    renderSection();

    openRotateForm();
    submitRotate("mala");

    expect(
      await screen.findByText(
        "La contraseña no es correcta. Te quedan 2 intentos.",
      ),
    ).toBeTruthy();
    // The failure is not a reveal: the form stays so the analyst can retry.
    expect(screen.getByLabelText("Contraseña actual")).toBeTruthy();
  });

  it("says to wait on a 429 without promising it clears itself (S3)", async () => {
    statusMock.mockReturnValue(lockedStatus());
    postMock.mockRejectedValue(
      new ApiError(429, { detail: "Too many attempts, try again later" }),
    );
    renderSection();

    openRotateForm();
    submitRotate("secreto123");

    const alert = await screen.findByText(/Espera antes de volver a intentarlo/i);
    // No claim that the brake lifts on its own.
    expect(alert.textContent).not.toMatch(/sola|automáticamente|se levanta/i);
    // The form stays usable instead of locking the analyst out.
    expect(screen.getByLabelText("Contraseña actual")).toBeTruthy();
  });

  it("never spends a server attempt on an empty password (S3)", () => {
    statusMock.mockReturnValue(lockedStatus());
    renderSection();

    openRotateForm();
    // A stray Enter on the field must not be a request.
    fireEvent.click(screen.getByRole("button", { name: "Generar clave nueva" }));

    expect(postMock).not.toHaveBeenCalled();
    // The analyst stays on the field that can fix it.
    const field = screen.getByLabelText("Contraseña actual") as HTMLInputElement;
    expect(document.activeElement).toBe(field);
  });

  it("never spends a server attempt on a whitespace-only password, and explains why (S3)", () => {
    statusMock.mockReturnValue(lockedStatus());
    renderSection();

    openRotateForm();
    fireEvent.change(screen.getByLabelText("Contraseña actual"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generar clave nueva" }));

    expect(postMock).not.toHaveBeenCalled();
    const field = screen.getByLabelText("Contraseña actual") as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    // The refusal explains itself on the field's own line instead of only
    // moving focus, so a whitespace-only entry is not a silent no-op.
    expect(screen.getByRole("alert").textContent).toMatch(
      /no puede quedar vacía/i,
    );
  });
});

describe("LocalLockSection activation form (preserve)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the activation form and its Ahora no for an unlocked profile", () => {
    statusMock.mockReturnValue(unlockedStatus());
    const { onCancel } = renderSection();

    expect(
      screen.getByRole("button", { name: "Activar bloqueo" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ahora no" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(lockMutate).not.toHaveBeenCalled();
  });

  it("keeps showing the one-time key after activating the lock", () => {
    statusMock.mockReturnValue(unlockedStatus());
    lockMutate.mockImplementation(
      (
        _body: unknown,
        options: { onSuccess: (data: { rescue_key: string }) => void },
      ) => options.onSuccess({ rescue_key: "RESCATE-123" }),
    );
    renderSection();

    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), {
      target: { value: "secreto123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Activar bloqueo" }));

    expect(lockMutate).toHaveBeenCalledWith(
      { password: "secreto123" },
      expect.anything(),
    );
    expect(screen.getByText("RESCATE-123")).toBeTruthy();
  });
});
