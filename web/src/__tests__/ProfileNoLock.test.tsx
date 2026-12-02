import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { COPY } from "../routes/setup/copy";

/* S1 (odd/tasks/local-lock-guard.md): a passwordless local profile has no
 * logout semantics -- signing out re-enters automatically -- so "Cerrar
 * sesión" is disabled and a notice explains why and leads to the lock
 * section. A locked profile keeps the button, and a hosted account is left
 * byte-for-byte unchanged. */
const { useMeMock, configMock, statusMock, logoutMock, navigateMock } =
  vi.hoisted(() => ({
    useMeMock: vi.fn(),
    configMock: vi.fn(),
    statusMock: vi.fn(),
    logoutMock: vi.fn(),
    navigateMock: vi.fn(),
  }));

vi.mock("../queries/useAuth", () => ({
  useMe: () => useMeMock(),
  useLogout: () => ({ mutateAsync: logoutMock, isPending: false }),
  useChangePassword: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  useUpdateName: () => ({ mutate: vi.fn(), isPending: false }),
  useRequestAccountDeletion: () => ({
    mutate: vi.fn(),
    isPending: false,
    reset: vi.fn(),
  }),
  useCancelAccountDeletion: () => ({ mutate: vi.fn(), isPending: false }),
  useActiveSessions: () => ({
    data: { sessions: [], new_session_at: null },
    isLoading: false,
    error: null,
  }),
  useCloseSession: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
  useCloseOtherSessions: () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
  }),
  useAcknowledgeNewSession: () => ({ mutate: vi.fn(), isPending: false }),
  useLocalProfileStatus: () => statusMock(),
  useLocalProfileLock: () => ({ mutate: vi.fn(), isPending: false }),
  LOCAL_PASSWORD_MIN_LENGTH: 8,
}));

vi.mock("../queries/useAppConfig", () => ({
  useAppConfig: () => configMock(),
  emailFlowsEnabled: () => true,
}));

vi.mock("../queries/useActivity", () => ({
  useActivity: () => ({
    data: {
      events: [],
      month: { chats: 0, analyses: 0, files: 0, rows: 0, archives: 0 },
    },
    isLoading: false,
    error: null,
  }),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import ProfileView from "../routes/ProfileView";

function localUser() {
  return {
    data: { id: 1, email: null, name: "Ana", pending_deletion_at: null },
    isLoading: false,
    error: null,
  };
}

function hostedUser() {
  return {
    data: {
      id: 1,
      email: "dan@datara.ai",
      name: null,
      pending_deletion_at: null,
    },
    isLoading: false,
    error: null,
  };
}

function localConfig() {
  return { data: { mode: "local" }, isError: false };
}

function hostedConfig() {
  return { data: { mode: "hosted" }, isError: false };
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

describe("ProfileView logout without a lock (S1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    logoutMock.mockResolvedValue(undefined);
  });

  it("disables Cerrar sesión and shows the notice that leads to the lock section", () => {
    configMock.mockReturnValue(localConfig());
    statusMock.mockReturnValue(unlockedStatus());
    useMeMock.mockReturnValue(localUser());

    renderWithProviders(<ProfileView />);

    const button = screen.getByRole("button", {
      name: "Cerrar sesión",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    // The notice is the exact S1 copy and its link jumps to the lock section.
    const link = screen.getByRole("link", {
      name: COPY.PROFILE.NO_LOCK_LOGOUT_NOTICE,
    });
    expect(link.getAttribute("href")).toBe("#local-lock");
    expect(document.getElementById("local-lock")).toBeTruthy();
  });

  it("does not sign out when the disabled control is activated", () => {
    configMock.mockReturnValue(localConfig());
    statusMock.mockReturnValue(unlockedStatus());
    useMeMock.mockReturnValue(localUser());

    renderWithProviders(<ProfileView />);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    expect(logoutMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("keeps Cerrar sesión working once the profile has a lock", async () => {
    configMock.mockReturnValue(localConfig());
    statusMock.mockReturnValue(lockedStatus());
    useMeMock.mockReturnValue(localUser());

    renderWithProviders(<ProfileView />);
    const button = screen.getByRole("button", {
      name: "Cerrar sesión",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);

    await waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));
    expect(navigateMock).toHaveBeenCalledWith("/first-run", { replace: true });
  });

  it("leaves a hosted profile unchanged", () => {
    configMock.mockReturnValue(hostedConfig());
    useMeMock.mockReturnValue(hostedUser());

    renderWithProviders(<ProfileView />);

    const button = screen.getByRole("button", {
      name: "Cerrar sesión",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(
      screen.queryByRole("link", {
        name: COPY.PROFILE.NO_LOCK_LOGOUT_NOTICE,
      }),
    ).toBeNull();
  });
});
