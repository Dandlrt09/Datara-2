import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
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

    fireEvent.keyDown(document, { key: "Escape" });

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
});
