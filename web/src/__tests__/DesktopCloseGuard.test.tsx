import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, act, waitFor } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { COPY } from "../routes/setup/copy";
import { DesktopCloseGuard } from "../components/DesktopCloseGuard";
import DataFolderScreen from "../routes/DataFolderScreen";
import { isRestartPending, setRestartPending } from "../lib/restartPending";

// The folder screen's data hook is mocked only so the wiring test below can
// land a decision; the close guard itself never touches it.
const { chooseMock } = vi.hoisted(() => ({ chooseMock: vi.fn() }));

vi.mock("../queries/useDataFolder", () => ({
  useDataFolder: () => ({ data: undefined, isLoading: false, isError: false }),
  useChooseDataFolder: () => ({
    mutateAsync: chooseMock,
    isPending: false,
    error: null,
  }),
}));

/* S2/S3 (odd/tasks/local-lock-guard.md): the desktop shell cancels a close of
 * an unprotected profile and asks the frontend to render the warning. The
 * warning reuses the existing `ConfirmDialog` copy from `COPY`, "Cerrar igual"
 * calls back through `js_api`, and "Poner una contraseña" routes to the lock
 * section. */
const navigateMock = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

interface PywebviewWindow extends Window {
  pywebview?: { api?: { confirm_close?: () => void } };
  __dataraCloseGuardWarn?: () => boolean;
}

function warnFromShell(): void {
  // Exactly what `server/desktop.py` evaluates in the page.
  (window as PywebviewWindow).__dataraCloseGuardWarn?.();
}

describe("DesktopCloseGuard (S2/S3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as PywebviewWindow).pywebview;
    setRestartPending(false);
  });

  it("renders nothing until the shell asks for the warning", () => {
    renderWithProviders(<DesktopCloseGuard />);

    expect(screen.queryByRole("dialog")).toBeNull();
    // The global the desktop shell calls is installed by the mounted guard.
    expect(typeof (window as PywebviewWindow).__dataraCloseGuardWarn).toBe(
      "function",
    );
  });

  it("shows the exact S2 warning when the shell cancels the close", () => {
    renderWithProviders(<DesktopCloseGuard />);

    act(() => warnFromShell());

    const dialog = screen.getByRole("dialog", {
      name: COPY.PROFILE.CLOSE_GUARD_TITLE,
    });
    expect(dialog.textContent).toContain(COPY.PROFILE.CLOSE_GUARD_BODY);
    expect(
      screen.getByRole("button", { name: COPY.PROFILE.CLOSE_GUARD_CONFIRM }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: COPY.PROFILE.CLOSE_GUARD_CANCEL }),
    ).toBeTruthy();
  });

  it("names the real remaining risk instead of describing a world without a lock (S4)", () => {
    // The warning used to claim "anyone who opens Datara can enter your data
    // directly". The mandatory server-side lock made that false; the real risk
    // is someone finishing the setup and keeping the profile. The true half
    // (closing deletes nothing) stays, because the data lives in the local DB.
    const body = COPY.PROFILE.CLOSE_GUARD_BODY;
    expect(body).not.toContain("se pierde");
    expect(body).toContain("no se borra al cerrar");
    // The old world is gone: nobody gets in directly any more.
    expect(body).not.toMatch(/puede entrar directo/i);
    // The real risk is named: completing the lock step and keeping the profile.
    expect(body).toMatch(/terminarlo/i);
    expect(body).toMatch(/quedarse con el perfil/i);
  });

  it("closes the window through js_api on Cerrar igual", () => {
    const confirmClose = vi.fn();
    (window as PywebviewWindow).pywebview = { api: { confirm_close: confirmClose } };
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    fireEvent.click(
      screen.getByRole("button", { name: COPY.PROFILE.CLOSE_GUARD_CONFIRM }),
    );

    expect(confirmClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("routes to the lock section on Poner una contraseña", () => {
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    fireEvent.click(
      screen.getByRole("button", { name: COPY.PROFILE.CLOSE_GUARD_CANCEL }),
    );

    expect(navigateMock).toHaveBeenCalledWith("/app/profile#local-lock");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps Escape on the dismissal path without a restart pending (PRESERVE)", () => {
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(navigateMock).toHaveBeenCalledWith("/app/profile#local-lock");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not throw when the shell call happens with no js_api (browser tab)", () => {
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    // No pywebview: "Cerrar igual" is a no-op instead of a crash.
    expect(() =>
      fireEvent.click(
        screen.getByRole("button", { name: COPY.PROFILE.CLOSE_GUARD_CONFIRM }),
      ),
    ).not.toThrow();
  });
});

describe("DesktopCloseGuard restart context (S5 / H2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setRestartPending(false);
  });

  it("proposes closing to restart, never the lock section, with a restart pending (S5)", () => {
    const confirmClose = vi.fn();
    (window as PywebviewWindow).pywebview = {
      api: { confirm_close: confirmClose },
    };
    setRestartPending(true);
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    // The password path resolves nothing here, so the safe action is restarting.
    expect(
      screen.queryByRole("button", { name: "Poner una contraseña" }),
    ).toBeNull();
    const restart = screen.getByRole("button", {
      name: "Cerrar y volver a abrir",
    });
    fireEvent.click(restart);

    // The shell destroys the window: that IS the manual restart.
    expect(confirmClose).toHaveBeenCalledTimes(1);
    expect(navigateMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("dismisses without navigating when the analyst stays (S5)", () => {
    setRestartPending(true);
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    fireEvent.click(
      screen.getByRole("button", {
        name: "Seguir aquí",
      }),
    );

    expect(navigateMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not destroy the app on Escape with a restart pending (H2 / S5)", () => {
    // Escape is the dismissal gesture, not the restart: it must follow the
    // "Seguir aquí" path instead of tearing the window down.
    const confirmClose = vi.fn();
    (window as PywebviewWindow).pywebview = {
      api: { confirm_close: confirmClose },
    };
    setRestartPending(true);
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(confirmClose).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the lock proposal when no restart is pending (PRESERVE)", () => {
    renderWithProviders(<DesktopCloseGuard />);
    act(() => warnFromShell());

    // The restart variant must not leak into the ordinary profile warning.
    expect(
      screen.queryByRole("button", {
        name: "Cerrar y volver a abrir",
      }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: COPY.PROFILE.CLOSE_GUARD_CANCEL }),
    ).toBeTruthy();
  });

  it("flips the pending flag once the folder screen lands a decision (S5)", async () => {
    chooseMock.mockResolvedValue({
      decided: true,
      path: "/otra/carpeta",
      default_path: "/def",
      synced_client: null,
    });
    renderWithProviders(
      <DataFolderScreen currentPath="/def" defaultPath="/def" />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Usar la carpeta recomendada" }),
    );

    await waitFor(() => expect(isRestartPending()).toBe(true));
  });
});
