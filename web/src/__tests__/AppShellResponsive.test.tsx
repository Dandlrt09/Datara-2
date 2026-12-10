import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, act } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";

/**
 * Responsive shell (odd/tasks/chat-angosto.md, T1: S2, S3, S4, S5).
 *
 * What a jsdom test CAN see: the route-dependent full-bleed modifier, the
 * drawer's aria contract, the focus moves, and the single shared drawer value
 * that keeps the nav drawer and the chat drawer from ever being open together
 * (S7). What it CANNOT see -- the 64px rail, the off-canvas geometry -- is a
 * media query and is guarded by the real-browser harness.
 */

const { useMeMock, useSettingsMock } = vi.hoisted(() => ({
  useMeMock: vi.fn(),
  useSettingsMock: vi.fn(),
}));

vi.mock("../queries/useSettings", () => ({
  useSettings: () => useSettingsMock(),
  useUpdateSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("../queries/useAuth", () => ({
  useMe: () => useMeMock(),
  useLogout: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useChangePassword: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  useUpdateName: () => ({ mutate: vi.fn(), isPending: false }),
}));

/**
 * The Chat route is the one screen whose full-bleed layout this unit changes.
 * The stub keeps the real drawer contract (it reads the shell's shared drawer
 * value through `useShellDrawer`) without dragging every chat query into this
 * spec.
 */
vi.mock("../routes/ChatView", async () => {
  const { useShellDrawer } = await import("../routes/AppShell");
  return {
    default: function ChatStub() {
      const { openDrawer, setOpenDrawer } = useShellDrawer();
      return (
        <div data-testid="chat-view">
          <h1>Chat</h1>
          <button
            type="button"
            aria-expanded={openDrawer === "chats"}
            onClick={() =>
              setOpenDrawer(openDrawer === "chats" ? null : "chats")
            }
          >
            Chats
          </button>
        </div>
      );
    },
  };
});
vi.mock("../routes/FilesView", () => ({
  default: () => <div data-testid="files-view">Files</div>,
}));
vi.mock("../routes/SettingsView", () => ({
  default: () => <div data-testid="settings-view">Settings</div>,
}));
vi.mock("../routes/ArchiveList", () => ({
  default: () => <div data-testid="archives-view">Archives</div>,
}));
vi.mock("../routes/ProfileView", () => ({
  default: () => <div data-testid="profile-view">Perfil</div>,
}));

import AppShell from "../routes/AppShell";

/** jsdom does not implement `matchMedia`; this stands in for it. */
function stubViewport(isMobile: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: isMobile,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

/**
 * A `matchMedia` stub whose `matches` can flip and whose `change` listeners
 * fire, so a test can drive a breakpoint crossing the way a real resize does.
 * Returns a setter for the new match state.
 */
function installMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<() => void>();
  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: "",
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener);
    },
    addListener: (listener: () => void) => {
      listeners.add(listener);
    },
    removeListener: (listener: () => void) => {
      listeners.delete(listener);
    },
    dispatchEvent: () => true,
  };
  vi.stubGlobal("matchMedia", vi.fn(() => mediaQueryList));
  return (next: boolean) => {
    matches = next;
    listeners.forEach((listener) => listener());
  };
}

function renderShell(route: string) {
  return renderWithProviders(<AppShell />, { route, path: "/app/*" });
}

describe("Responsive shell", () => {
  beforeEach(() => {
    useMeMock.mockReturnValue({
      data: { id: 1, email: "test@test.com", name: null },
      isLoading: false,
      error: null,
    });
    useSettingsMock.mockReturnValue({ data: undefined });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // S2: Chat is full-bleed; the other routes keep the 24px frame.
  it("drops the 24px frame only on the Chat route", async () => {
    const chat = renderShell("/app/chat");
    expect(await screen.findByTestId("chat-view")).toBeTruthy();
    expect(
      chat.container.querySelector(".d-shell-main")?.className,
    ).toContain("d-shell-main--full");
    chat.unmount();

    const files = renderShell("/app/files");
    expect(await screen.findByTestId("files-view")).toBeTruthy();
    expect(
      files.container.querySelector(".d-shell-main")?.className,
    ).not.toContain("d-shell-main--full");
  });

  // S4: every nav item keeps an accessible name and a tooltip on the rail.
  it("gives every nav item an accessible name and a tooltip", () => {
    renderShell("/app/chat");

    for (const name of ["Chat", "Archivos", "Historial", "Ajustes"]) {
      const link = screen.getByRole("link", { name });
      expect(link.getAttribute("title")).toBe(name);
    }
    // The brand keeps its wordmark at desktop and still carries the dot the
    // rail swaps in.
    expect(screen.getByText("Datara")).toBeTruthy();
    expect(document.querySelector(".d-brand-dot")).toBeTruthy();
  });

  // S5: below 768px the top bar opens an off-canvas nav drawer.
  it("opens the nav drawer from the top bar and moves focus into it", () => {
    stubViewport(true);
    const { container } = renderShell("/app/chat");

    const trigger = screen.getByRole("button", { name: "Menú de navegación" });
    const nav = container.querySelector("#d-nav")!;
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(nav.getAttribute("data-open")).toBe("false");

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(nav.getAttribute("data-open")).toBe("true");
    // First control in the drawer, i.e. the Chat entry.
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Chat" }));
  });

  it("closes the nav drawer with Escape and returns focus to its trigger", () => {
    stubViewport(true);
    const { container } = renderShell("/app/chat");

    const trigger = screen.getByRole("button", { name: "Menú de navegación" });
    fireEvent.click(trigger);

    fireEvent.keyDown(container.querySelector("#d-nav")!, { key: "Escape" });

    expect(container.querySelector("#d-nav")!.getAttribute("data-open")).toBe("false");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes the nav drawer with its scrim and returns focus to the trigger", () => {
    stubViewport(true);
    const { container } = renderShell("/app/chat");

    const trigger = screen.getByRole("button", { name: "Menú de navegación" });
    fireEvent.click(trigger);
    fireEvent.click(container.querySelector(".d-nav-scrim")!);

    expect(container.querySelector("#d-nav")!.getAttribute("data-open")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  // S7: the two drawers share one open value, so opening one closes the other.
  it("never leaves the nav drawer and the chat drawer open together", async () => {
    stubViewport(true);
    const { container } = renderShell("/app/chat");

    const trigger = screen.getByRole("button", { name: "Menú de navegación" });
    const chatsToggle = await screen.findByRole("button", { name: "Chats" });
    const nav = container.querySelector("#d-nav")!;

    fireEvent.click(trigger);
    expect(nav.getAttribute("data-open")).toBe("true");
    expect(chatsToggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(chatsToggle);
    expect(chatsToggle.getAttribute("aria-expanded")).toBe("true");
    expect(nav.getAttribute("data-open")).toBe("false");

    fireEvent.click(trigger);
    expect(nav.getAttribute("data-open")).toBe("true");
    expect(chatsToggle.getAttribute("aria-expanded")).toBe("false");
  });

  // S5: a nav link navigates, so the drawer must close with it instead of
  // covering the route it just opened.
  it("closes the nav drawer when a nav link navigates", async () => {
    stubViewport(true);
    const { container } = renderShell("/app/chat");

    const trigger = screen.getByRole("button", { name: "Menú de navegación" });
    fireEvent.click(trigger);
    expect(container.querySelector("#d-nav")!.getAttribute("data-open")).toBe("true");

    fireEvent.click(screen.getByRole("link", { name: "Archivos" }));

    expect(await screen.findByTestId("files-view")).toBeTruthy();
    expect(container.querySelector("#d-nav")!.getAttribute("data-open")).toBe("false");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  // S5: Escape closes the drawer only while focus is inside it. A control
  // elsewhere that handles its own Escape (a field, a menu) must not also
  // dismiss the drawer.
  it("keeps the nav drawer open when Escape fires outside it", async () => {
    stubViewport(true);
    const { container } = renderShell("/app/chat");

    fireEvent.click(screen.getByRole("button", { name: "Menú de navegación" }));
    const nav = container.querySelector("#d-nav")!;
    expect(nav.getAttribute("data-open")).toBe("true");

    // Focus moves to the page, e.g. the chat drawer's own toggle.
    const outside = await screen.findByRole("button", { name: "Chats" });
    outside.focus();
    fireEvent.keyDown(outside, { key: "Escape" });

    expect(nav.getAttribute("data-open")).toBe("true");
  });

  // S5: growing past the mobile breakpoint unmounts the top bar; the drawer
  // state must not survive it, or shrinking back would re-open the drawer with
  // no user action and no trigger left to return focus to.
  it("resets the open nav drawer when the viewport crosses back to desktop", () => {
    const setMatches = installMatchMedia(true);
    const { container } = renderShell("/app/chat");

    const trigger = screen.getByRole("button", { name: "Menú de navegación" });
    fireEvent.click(trigger);
    expect(container.querySelector("#d-nav")!.getAttribute("data-open")).toBe("true");

    // The window grows: the top bar (and its hamburger) unmounts.
    act(() => setMatches(false));
    expect(screen.queryByRole("button", { name: "Menú de navegación" })).toBeNull();

    // The window shrinks back: the drawer must be closed, not restored.
    act(() => setMatches(true));
    expect(
      screen
        .getByRole("button", { name: "Menú de navegación" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(container.querySelector("#d-nav")!.getAttribute("data-open")).toBe("false");
  });

  // S2: the full-bleed modifier targets the chat route exactly, not any path
  // that merely shares its prefix.
  it("does not full-bleed a path that only shares the chat prefix", async () => {
    const decoy = renderShell("/app/chatx");
    expect(await screen.findByText("404")).toBeTruthy();
    expect(
      decoy.container.querySelector(".d-shell-main")?.className,
    ).not.toContain("d-shell-main--full");
    decoy.unmount();

    const chat = renderShell("/app/chat/ses-1");
    expect(await screen.findByTestId("chat-view")).toBeTruthy();
    expect(
      chat.container.querySelector(".d-shell-main")?.className,
    ).toContain("d-shell-main--full");
  });
});
