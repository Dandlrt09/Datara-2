import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import ProfileView from "../routes/ProfileView";
import { NAME_UPDATED_NOTICE } from "../components/NameDialog";
import { COPY } from "../routes/setup/copy";

const {
  useMeMock,
  logoutMock,
  navigateMock,
  updateNameState,
  meRefetch,
  configMock,
  statusMock,
  usageMock,
} = vi.hoisted(() => ({
  useMeMock: vi.fn(),
  logoutMock: vi.fn(),
  navigateMock: vi.fn(),
  updateNameState: { mutate: vi.fn(), pending: false },
  meRefetch: vi.fn(),
  configMock: vi.fn(),
  statusMock: vi.fn(),
  usageMock: vi.fn(),
}));

vi.mock("../queries/useAuth", () => ({
  useMe: () => useMeMock(),
  useLogout: () => ({ mutateAsync: logoutMock, isPending: false }),
  useChangePassword: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  useUpdateName: () => ({
    mutate: updateNameState.mutate,
    isPending: updateNameState.pending,
  }),
  useRequestAccountDeletion: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  useCancelAccountDeletion: () => ({ mutate: vi.fn(), isPending: false }),
  useActiveSessions: () => ({
    data: { sessions: [], new_session_at: null },
    isLoading: false,
    isPending: false,
    isFetching: false,
    fetchStatus: "idle",
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useCloseSession: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
  useCloseOtherSessions: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
  useAcknowledgeNewSession: () => ({ mutate: vi.fn(), isPending: false }),
  useLocalProfileStatus: () => statusMock(),
  useLocalProfileLock: () => ({ mutate: vi.fn(), isPending: false }),
  useLocalProfileRotateRescue: () => ({ mutate: vi.fn(), isPending: false }),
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
    isPending: false,
    isFetching: false,
    fetchStatus: "idle",
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

// The cards below ProfileView talk to their own queries; keep them resolved so
// this suite isolates the profile states (F7 / T6).
vi.mock("../queries/useUsage", () => ({
  useUsage: () => usageMock(),
}));

vi.mock("../queries/useSettings", () => ({
  useSettings: () => ({
    data: { user_id: 1 },
    isLoading: false,
    isPending: false,
    isFetching: false,
    fetchStatus: "idle",
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useUpdateSettings: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

describe("ProfileView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    logoutMock.mockResolvedValue(undefined);
    updateNameState.pending = false;
    updateNameState.mutate.mockReset();
    useMeMock.mockReturnValue({
      data: { id: 1, email: "dan@datara.ai", name: null },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: meRefetch,
    });
    configMock.mockReturnValue({ data: { mode: "hosted" }, isError: false });
    statusMock.mockReturnValue({
      data: {
        exists: true,
        hosted_accounts: false,
        locked: false,
        lock_step_pending: false,
      },
      isLoading: false,
      error: null,
    });
    usageMock.mockReturnValue({
      data: { months: [] },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it("renders the heading and the read-only email", () => {
    renderWithProviders(<ProfileView />);

    // T7b.2: the page title is the account name, under the `Tu cuenta`
    // eyebrow, exactly as board 04 draws it.
    expect(screen.getByRole("heading", { level: 1, name: "dan" })).toBeTruthy();
    // The email is shown in the index identity line and in the read-only row,
    // never as an editable field.
    expect(screen.getAllByText("dan@datara.ai").length).toBeGreaterThan(0);
    expect(screen.getByText("Correo electrónico")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("derives the display name and avatar letter from the email", () => {
    renderWithProviders(<ProfileView />);

    // The derived name now shows three times: the page title, the index
    // identity block and the Nombre row value, all fed by the same resolved
    // name (T1/D6/D7). T7b.2 moved the old avatar block into the index.
    expect(screen.getAllByText("dan")).toHaveLength(3);
    expect(screen.getByText("D")).toBeTruthy();
    expect(screen.getByText("Nombre")).toBeTruthy();
  });

  it("shows the chosen name instead of the email local part", () => {
    useMeMock.mockReturnValue({
      data: { id: 1, email: "dan@datara.ai", name: "Daniel Del Rio" },
      isLoading: false,
      error: null,
    });
    renderWithProviders(<ProfileView />);

    expect(screen.getAllByText("Daniel Del Rio")).toHaveLength(3);
    // The index monogram follows the chosen name too.
    expect(screen.getByText("D")).toBeTruthy();
    expect(screen.queryByText("dan")).toBeNull();
  });

  it("lets the longest allowed name wrap instead of widening the card", () => {
    // Live finding (L11): with `overflowWrap` missing, a long name pushed the
    // heading past the card border. The rule is that no allowed name can widen
    // the layout, so the heading must break inside a word.
    useMeMock.mockReturnValue({
      data: { id: 1, email: "dan@datara.ai", name: "N".repeat(50) },
      isLoading: false,
      error: null,
    });
    renderWithProviders(<ProfileView />);

    // T7b.2: the page title is the account name now, so the wrap rule is
    // pinned on it; the index name is not a heading, so this stays unambiguous.
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "N".repeat(50),
    });

    expect(heading.style.overflowWrap).toBe("anywhere");
  });

  it("opens the name dialog from the Nombre row", () => {
    renderWithProviders(<ProfileView />);

    fireEvent.click(screen.getByRole("button", { name: "Editar" }));

    expect(screen.getByRole("dialog", { name: "Editar nombre" })).toBeTruthy();
  });

  it("closes the name dialog and shows the notice once it is saved", async () => {
    updateNameState.mutate.mockImplementation(
      (_vars: unknown, options: { onSuccess: () => void }) => options.onSuccess(),
    );
    renderWithProviders(<ProfileView />);

    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Nombre"), {
      target: { value: "Daniel Del Rio" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status").textContent).toBe(NAME_UPDATED_NOTICE);
  });

  it("opens the change-password dialog from the Cambiar button", () => {
    renderWithProviders(<ProfileView />);

    fireEvent.click(screen.getByRole("button", { name: "Cambiar" }));

    expect(screen.getByRole("dialog", { name: "Cambiar contraseña" })).toBeTruthy();
  });

  it("logs out and navigates to /login from the Sesión card", async () => {
    renderWithProviders(<ProfileView />);

    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    await waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));
    expect(navigateMock).toHaveBeenCalledWith("/login", { replace: true });
  });

  it("opens the delete-account dialog from the danger zone", () => {
    renderWithProviders(<ProfileView />);

    // The danger zone lives in its own section: reach it from the index first.
    fireEvent.click(screen.getByRole("button", { name: "Eliminar cuenta" }));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar mi cuenta" }));

    expect(screen.getByRole("dialog", { name: "Eliminar cuenta" })).toBeTruthy();
  });

  it("shows the shared loading state while the user is unknown", () => {
    useMeMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isPending: true,
      isFetching: true,
      fetchStatus: "fetching",
      isError: false,
      error: null,
      refetch: meRefetch,
    });
    renderWithProviders(<ProfileView />);

    expect(screen.getByRole("status").textContent).toBe("Cargando perfil…");
  });

  it("shows the offline notice instead of a blank screen when the profile is paused (T10)", () => {
    useMeMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: true,
      isFetching: false,
      fetchStatus: "paused",
      isError: false,
      error: null,
      refetch: meRefetch,
    });
    renderWithProviders(<ProfileView />);

    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Perfil" })).toBeNull();
  });

  it("shows an error card with retry instead of a blank screen on failure", () => {
    // D3 (F7): a failed profile query must never render as nothing to show.
    useMeMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: true,
      error: new Error("boom"),
      refetch: meRefetch,
    });
    renderWithProviders(<ProfileView />);

    expect(screen.queryByRole("heading", { name: "Perfil" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "No se pudo cargar el perfil",
    );
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(meRefetch).toHaveBeenCalledTimes(1);
  });

  it("renders nothing instead of crashing when there is no user", () => {
    useMeMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: meRefetch,
    });
    renderWithProviders(<ProfileView />);

    expect(screen.queryByRole("heading", { name: "Perfil" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cerrar sesión" })).toBeNull();
  });
});

/* T7b.1 (direction B, the account console): the screen is a shell of three
 * instruments, an index of sections and one section mounted at a time. These
 * are the new behaviors; the tests above keep every original assertion and
 * only navigate the index first. */
describe("ProfileView console shell (T7b.1)", () => {
  beforeEach(() => {
    // This suite is a sibling of the one above, so it sets its own profile.
    useMeMock.mockReturnValue({
      data: { id: 1, email: null, name: "Ana", pending_deletion_at: null },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: meRefetch,
    });
    configMock.mockReturnValue({ data: { mode: "local" }, isError: false });
    statusMock.mockReturnValue({
      data: {
        exists: true,
        hosted_accounts: false,
        locked: false,
        lock_step_pending: false,
      },
      isLoading: false,
      error: null,
    });
    window.location.hash = "";
  });

  it("shows the account name as the page title under the Tu cuenta eyebrow", () => {
    renderWithProviders(<ProfileView />);

    expect(screen.getByRole("heading", { level: 1, name: "Ana" })).toBeTruthy();
    // The eyebrow and the stage heading share the label, so at least one shows.
    expect(screen.getAllByText("Tu cuenta").length).toBeGreaterThan(0);
  });

  it("renders the index identity block with its monogram, name and address", () => {
    renderWithProviders(<ProfileView />);

    const index = screen.getByRole("navigation", {
      name: "Secciones del perfil",
    });
    expect(within(index).getByText("Ana")).toBeTruthy();
    expect(within(index).getByText("Perfil local")).toBeTruthy();
    expect(within(index).getByText("A")).toBeTruthy();
  });

  it("renders one section at a time, starting with Tu cuenta", () => {
    renderWithProviders(<ProfileView />);

    // Tu cuenta is mounted (its logout row is here); the other sections are not.
    expect(screen.getByRole("button", { name: "Cerrar sesión" })).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Bloqueo del perfil" }),
    ).toBeNull();
    expect(screen.queryByRole("heading", { name: "Consumo" })).toBeNull();
  });

  it("switches to the lock section from its index entry", () => {
    renderWithProviders(<ProfileView />);

    fireEvent.click(screen.getByRole("button", { name: "Bloqueo del perfil" }));

    expect(
      screen.getByRole("heading", { name: "Bloqueo del perfil" }),
    ).toBeTruthy();
    // The section that was mounted is gone again.
    expect(screen.queryByRole("button", { name: "Cerrar sesión" })).toBeNull();
  });

  it("opens the lock section when the URL carries the #local-lock hash", () => {
    renderWithProviders(<ProfileView />, { route: "/app/profile#local-lock" });

    expect(
      screen.getByRole("heading", { name: "Bloqueo del perfil" }),
    ).toBeTruthy();
  });

  it("reaches the lock section from the logout notice link", () => {
    renderWithProviders(<ProfileView />);

    fireEvent.click(
      screen.getByRole("link", { name: COPY.PROFILE.NO_LOCK_LOGOUT_NOTICE }),
    );

    expect(
      screen.getByRole("heading", { name: "Bloqueo del perfil" }),
    ).toBeTruthy();
  });

  it("shows an em dash for the lock gauge on a hosted account", () => {
    configMock.mockReturnValue({ data: { mode: "hosted" }, isError: false });
    renderWithProviders(<ProfileView />);

    const gauge = within(screen.getByRole("group", { name: "Bloqueo" }));
    expect(gauge.getByText("—")).toBeTruthy();
  });

  it("reads the current UTC month in the consumption gauge, not the first entry", () => {
    configMock.mockReturnValue({ data: { mode: "hosted" }, isError: false });
    const currentMonth = new Date().toISOString().slice(0, 7);
    usageMock.mockReturnValue({
      data: {
        months: [
          {
            month: "2020-01",
            tokens_in: 1,
            tokens_out: 1,
            cost_usd: 9,
            cost_known: true,
            analyses: 0,
            archives: 0,
          },
          {
            month: currentMonth,
            tokens_in: 1000,
            tokens_out: 234,
            cost_usd: 0.5,
            cost_known: true,
            analyses: 1,
            archives: 0,
          },
        ],
      },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithProviders(<ProfileView />);

    const gauge = within(screen.getByRole("group", { name: "Consumo" }));
    expect(gauge.getByText("US$ 0,5000")).toBeTruthy();
    expect(gauge.getByText(/1\.234 tokens/)).toBeTruthy();
  });
});

/* T7b.6: board 10 (`Eliminar cuenta`) presented inside its console section.
 * The deletion semantics are today's (the schedule endpoint, the grace and the
 * redirects never move); these tests pin the board's presentation and the
 * truthful note, and the class names that let the stylesheet drop the
 * `!important` / `:has()` overrides. */
describe("ProfileView deletion section (T7b.6)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMeMock.mockReturnValue({
      data: { id: 1, email: null, name: "Ana", pending_deletion_at: null },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: meRefetch,
    });
    configMock.mockReturnValue({ data: { mode: "local" }, isError: false });
    statusMock.mockReturnValue({
      data: {
        exists: true,
        hosted_accounts: false,
        locked: false,
        lock_step_pending: false,
      },
      isLoading: false,
      error: null,
    });
    window.location.hash = "";
  });

  function openDanger() {
    renderWithProviders(<ProfileView />);
    fireEvent.click(screen.getByRole("button", { name: "Eliminar cuenta" }));
  }

  it("shows the state row, the doomed list and the real waiting copy", () => {
    openDanger();

    expect(screen.getByText("Estado")).toBeTruthy();
    expect(screen.getByText("Sin pedido")).toBeTruthy();
    expect(
      screen.getByText("Nada programado: la cuenta sigue activa."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Se borra en 7 días. Puedes cancelarlo antes de esa fecha.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Espera de 7 días")).toBeTruthy();
    expect(screen.getByText("Tus chats y todos sus mensajes")).toBeTruthy();
    expect(
      screen.getByText("Los archivos que subiste, del disco incluido"),
    ).toBeTruthy();
    expect(screen.getByText("Los análisis guardados y sus tablas")).toBeTruthy();
    expect(
      screen.getByText("Preferencias y los totales de la bitácora"),
    ).toBeTruthy();
  });

  it("does not claim the deletion is cancelled from the profile", () => {
    openDanger();

    expect(
      screen.getByText("Una vez programado, este perfil deja de abrirse"),
    ).toBeTruthy();
    expect(
      screen.getByText(/No se cancela desde este perfil/),
    ).toBeTruthy();
    expect(screen.queryByText(/iniciando sesión/i)).toBeNull();
  });

  it("shows the scheduled state row when a deletion is pending", () => {
    useMeMock.mockReturnValue({
      data: {
        id: 1,
        email: null,
        name: "Ana",
        pending_deletion_at: "2099-01-01 00:00:00",
      },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: meRefetch,
    });

    openDanger();

    expect(screen.getByText("Eliminación programada")).toBeTruthy();
    expect(screen.queryByText("Sin pedido")).toBeNull();
  });

  // Independent verifier's probe (T7b.7): the profile's danger section never
  // offers cancellation -- that lives on the pending-deletion wall only.
  it("never offers cancellation from the profile danger section", () => {
    openDanger();

    expect(screen.getByText("Sin pedido")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar mi cuenta" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Eliminar cuenta" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Cancelar el borrado" }),
    ).toBeNull();
  });

  it("opens the ELIMINAR and password safeguard from the section", () => {
    openDanger();

    fireEvent.click(screen.getByRole("button", { name: "Eliminar mi cuenta" }));
    const dialog = screen.getByRole("dialog", { name: "Eliminar cuenta" });
    expect(within(dialog).getByLabelText(/ELIMINAR.*confirmar/)).toBeTruthy();
    expect(within(dialog).getByLabelText("Contraseña actual")).toBeTruthy();
  });

  it("carries the console class names so the stylesheet can drop the overrides", () => {
    renderWithProviders(<ProfileView />);

    expect(
      screen.getByLabelText("Estado de la cuenta").className,
    ).toContain("d-profile-strip");
    const index = screen.getByRole("navigation", {
      name: "Secciones del perfil",
    });
    expect(index.parentElement?.className).toContain("d-profile-console");
  });
});

/* S3 / H11: the lock section stops pointing at the Contraseña row and reaches
 * the real change-password flow itself. */
describe("ProfileView lock section reaches the change-password flow (S3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMeMock.mockReturnValue({
      data: { id: 1, email: null, name: "Ana", pending_deletion_at: null },
      isLoading: false,
      isPending: false,
      isFetching: false,
      fetchStatus: "idle",
      isError: false,
      error: null,
      refetch: meRefetch,
    });
    configMock.mockReturnValue({ data: { mode: "local" }, isError: false });
    statusMock.mockReturnValue({
      data: {
        exists: true,
        hosted_accounts: false,
        locked: true,
        lock_step_pending: false,
      },
      isLoading: false,
      error: null,
    });
    window.location.hash = "";
  });

  it("opens the change-password dialog from the lock section", () => {
    renderWithProviders(<ProfileView />);

    fireEvent.click(screen.getByRole("button", { name: "Bloqueo del perfil" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Cambiar contraseña" }),
    );

    expect(
      screen.getByRole("dialog", { name: "Cambiar contraseña" }),
    ).toBeTruthy();
  });
});
