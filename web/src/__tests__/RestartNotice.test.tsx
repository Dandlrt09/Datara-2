import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { RestartNotice } from "../App";
import { COPY } from "../routes/setup/copy";
import {
  isRestartPending,
  setRestartPending,
  setRestartState,
} from "../lib/restartPending";

/* S6 / H3 (odd/tasks/arreglos-0-2-9.md): the full-screen "Reinicia Datara"
 * notice asks the analyst to close and reopen the app. In the desktop build it
 * offers a button that does it through `restartDesktopApp`; in a browser tab
 * there is no process to relaunch, so only the manual instruction stays. When
 * the shell answers false or throws, the notice says the restart did not work
 * and keeps the manual instruction: it never implies a restart happened. */

interface ShellApi {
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
});

describe("RestartNotice restart button (S6 / H3)", () => {
  it("shows only the manual instruction in a browser tab (no shell)", () => {
    render(<RestartNotice />);

    expect(
      screen.getByText(/se usa a partir del próximo arranque/i)
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: COPY.RESTART.BUTTON })
    ).toBeNull();
  });

  it("restarts through the shell when the button is clicked", async () => {
    const restart = vi.fn(async () => true);
    installShell({ restart });
    render(<RestartNotice />);

    fireEvent.click(screen.getByRole("button", { name: COPY.RESTART.BUTTON }));

    await waitFor(() => expect(restart).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    // Nothing claims a restart happened: the manual instruction stays.
    expect(
      screen.getByText(/se usa a partir del próximo arranque/i)
    ).toBeTruthy();
  });

  it("says the restart failed and keeps the manual instruction when the shell refuses", async () => {
    installShell({ restart: async () => false });
    render(<RestartNotice />);

    fireEvent.click(screen.getByRole("button", { name: COPY.RESTART.BUTTON }));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /no se pudo reiniciar/i
    );
    // The window is still here, so the manual instruction and the button stay.
    expect(
      screen.getByText(/se usa a partir del próximo arranque/i)
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: COPY.RESTART.BUTTON })
    ).toBeTruthy();
  });

  it("never claims a restart happened when the shell call throws", async () => {
    installShell({
      restart: async () => {
        throw new Error("shell is gone");
      },
    });
    render(<RestartNotice />);

    fireEvent.click(screen.getByRole("button", { name: COPY.RESTART.BUTTON }));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /no se pudo reiniciar/i
    );
    expect(
      screen.queryByText(/reiniciando/i)
    ).toBeNull();
  });

  it("leaves the button unavailable and says the restart could not be confirmed when the shell never answers", async () => {
    // The wait is bounded so the control cannot wedge on "Reiniciando…", but the
    // shell may still be completing the restart it was asked for. Re-offering
    // the button would let a retry spawn a second process on the same database,
    // so after the bound the control stays off for this boot and the notice says
    // the outcome could not be confirmed instead of claiming a failure.
    const restart = vi.fn(() => new Promise<boolean>(() => {}));
    installShell({ restart });
    render(<RestartNotice />);

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: COPY.RESTART.BUTTON }));
      expect(
        (
          screen.getByRole("button", {
            name: COPY.RESTART.PENDING,
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      const button = screen.getByRole("button", {
        name: COPY.RESTART.BUTTON,
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      // The request went out once and the disabled control cannot send another.
      fireEvent.click(button);
      expect(restart).toHaveBeenCalledTimes(1);
      // The notice says the restart was requested but could not be confirmed,
      // and keeps the manual instruction.
      expect((screen.getByRole("alert")).textContent).toMatch(
        /no pudo confirmar/i
      );
      expect(
        screen.getByText(/se usa a partir del próximo arranque/i)
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows a retry after the shell itself refuses", async () => {
    // A confirmed refusal is the one outcome where the button may come back:
    // the shell answered false, so no replacement process is on its way.
    let calls = 0;
    const restart = vi.fn(async () => {
      calls += 1;
      return calls > 1;
    });
    installShell({ restart });
    render(<RestartNotice />);

    const button = () =>
      screen.getByRole("button", {
        name: COPY.RESTART.BUTTON,
      }) as HTMLButtonElement;

    fireEvent.click(button());
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /no se pudo reiniciar/i
    );
    expect(button().disabled).toBe(false);

    fireEvent.click(button());
    await waitFor(() => expect(restart).toHaveBeenCalledTimes(2));
  });
});

/* H2 / S5: the flag is the close guard's only signal that a restart is pending.
 * It used to be a one-way latch; the notice now owns it, so when the notice goes
 * away the restart no longer applies and the flag is cleared for the same boot. */
describe("RestartNotice owns the restart-pending flag (H2 / S5)", () => {
  it("raises the flag while it is on screen and clears it when it unmounts", () => {
    const { unmount } = render(<RestartNotice />);

    expect(isRestartPending()).toBe(true);

    unmount();

    expect(isRestartPending()).toBe(false);
  });
});
