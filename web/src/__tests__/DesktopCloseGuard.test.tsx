import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, act } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { COPY } from "../routes/setup/copy";
import { DesktopCloseGuard } from "../components/DesktopCloseGuard";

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

  it("states the real risk instead of claiming the work is lost (S3)", () => {
    // The maintainer's first draft said "todo lo trabajado se pierde"; the data
    // lives in the local database and closing deletes nothing. The copy must
    // keep saying that, so the warning stays true.
    expect(COPY.PROFILE.CLOSE_GUARD_BODY).not.toContain("se pierde");
    expect(COPY.PROFILE.CLOSE_GUARD_BODY).toContain("no se borra al cerrar");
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
