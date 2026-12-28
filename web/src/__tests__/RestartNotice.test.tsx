import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { RestartNotice } from "../App";
import { COPY } from "../routes/setup/copy";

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
});
