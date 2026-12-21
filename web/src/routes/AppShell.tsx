import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Routes,
  Route,
  useNavigate,
  Link,
  NavLink,
  Navigate,
  useLocation,
} from "react-router-dom";
import { useQueryClient, useIsMutating } from "@tanstack/react-query";
import {
  useLocalProfileStatus,
  useMe,
  type User,
} from "../queries/useAuth";
import { emailFlowsEnabled, useAppConfig } from "../queries/useAppConfig";
import { useSettings } from "../queries/useSettings";
import { isProviderConfigured } from "./settings/configured";
import UpdateNotice from "../components/UpdateNotice";
import { useSessions } from "../queries/useSessions";
import { useFilesGlobal } from "../queries/useFiles";
import { useChatStore } from "../stores/useChatStore";
import { RouteErrorBoundary } from "../components/ErrorCard";
import { LazyRoute } from "../components/LazyRoute";
import { GuidedTour, useGuidedTourStore } from "../components/GuidedTour";
import { useWizardStore } from "../stores/useWizardStore";
import { useSessionEvents, type SessionEvent } from "../lib/useSessionEvents";
import { PreferencesProvider, usePreferences } from "../lib/preferences";
import { PendingDeletionScreen } from "../components/PendingDeletionScreen";
import { landingDestination } from "../lib/landing";
import { resolveDisplayName } from "../lib/displayName";
import type { ChatSession } from "../queries/useSessions";

// Module-level loaders so `LazyRoute` gets a stable `load` reference across the
// shell's re-renders (a new function per render would rebuild the lazy).
const loadChatView = () => import("./ChatView");
const loadFilesView = () => import("./FilesView");
const loadSettingsView = () => import("./SettingsView");
const loadSetupScreen = () => import("./SetupScreen");
const loadArchiveList = () => import("./ArchiveList");
const loadProfileView = () => import("./ProfileView");

function Loading() {
  return <div>Loading...</div>;
}

/**
 * Which shell drawer is open, if any. The nav drawer and the chat drawer share
 * this one value (S7): setting either closes the other by construction, so the
 * two can never be drawn together.
 */
export type ShellDrawer = "nav" | "chats" | null;

interface ShellDrawerValue {
  openDrawer: ShellDrawer;
  setOpenDrawer: (drawer: ShellDrawer) => void;
}

const ShellDrawerContext = createContext<ShellDrawerValue | null>(null);

/** Provides the shell's shared drawer value (see `useShellDrawer`). */
export function ShellDrawerProvider({
  value,
  children,
}: {
  value: ShellDrawerValue;
  children: ReactNode;
}) {
  return (
    <ShellDrawerContext.Provider value={value}>
      {children}
    </ShellDrawerContext.Provider>
  );
}

/**
 * The shell drawer the caller should open. Falls back to local state when no
 * provider is mounted, so a view rendered on its own (the unit tests) still
 * opens and closes its drawer.
 */
export function useShellDrawer(): ShellDrawerValue {
  const context = useContext(ShellDrawerContext);
  const [localDrawer, setLocalDrawer] = useState<ShellDrawer>(null);
  return context ?? { openDrawer: localDrawer, setOpenDrawer: setLocalDrawer };
}

/**
 * Track a media query in the browser. jsdom does not implement `matchMedia`, so
 * the hook reports `false` there and the desktop markup is what the DOM tests
 * see; the responsive geometry itself is a media query.
 */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mediaQueryList = window.matchMedia(query);
    const onChange = () => setMatches(mediaQueryList.matches);
    onChange();
    mediaQueryList.addEventListener?.("change", onChange);
    return () => mediaQueryList.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}

/**
 * Nav glyphs, drawn inline so the shell ships no icon dependency and no extra
 * request. Dark Cockpit asks for 20px stroke icons "always with labels": the
 * label carries the meaning, so the glyph is hidden from assistive tech.
 */
type NavIconName = "chat" | "files" | "archives" | "settings";

const NAV_ICON_PATHS: Record<NavIconName, ReactNode> = {
  chat: <path d="M20.5 12a8.5 8.5 0 0 1-12.3 7.6L3.5 21l1.4-4.7A8.5 8.5 0 1 1 20.5 12Z" />,
  files: <path d="M3 7a2 2 0 0 1 2-2h3.6l2 2.5H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
  archives: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V12l3.5 2" />
    </>
  ),
  settings: (
    <>
      <path d="M4 8h3M11 8h9M4 16h9M17 16h3" />
      <circle cx="9" cy="8" r="2" />
      <circle cx="15" cy="16" r="2" />
    </>
  ),
};

function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg
      className="d-nav-ico"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {NAV_ICON_PATHS[name]}
    </svg>
  );
}

function NotFound() {
  return (
    <div style={{ textAlign: "center", marginTop: 80 }}>
      <h2>404</h2>
      <p>This page does not exist.</p>
      <Link to="/app/chat">Back to Chat</Link>
    </div>
  );
}

function withErrorBoundary(viewName: string, element: ReactNode) {
  return (
    <RouteErrorBoundary viewName={viewName}>{element}</RouteErrorBoundary>
  );
}

/**
 * Where /app lands, decided once.
 *
 * An app with nothing configured opens Ajustes, which in turn opens its guided
 * mode (S5); once a provider and a model are stored, chat is the destination
 * and Ajustes is the only door to configuration. Login redirects here rather
 * than straight to chat, so the decision lives in one place.
 */
function AppLanding() {
  const { data: settings, isLoading } = useSettings();
  const { openBehavior } = usePreferences();
  const sessionsQuery = useSessions();
  if (isLoading) return <Loading />;
  const target = landingDestination({
    configured: isProviderConfigured(settings),
    openBehavior,
    sessionsLoading: sessionsQuery.isLoading,
    newestSessionId: sortSessionsNewestFirst(sessionsQuery.data ?? [])[0]?.id ?? null,
  });
  if (target === null) return <Loading />;
  return <Navigate to={target} replace />;
}

/** Return a copy of *sessions* sorted newest-first by ``updated_at``.
 *
 * The values are DB strings (``YYYY-MM-DD HH:MM:SS``), so a lexicographic
 * compare is chronological. Kept in one place so CREATED and UPDATED cannot
 * drift apart in their ordering. */
function sortSessionsNewestFirst(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((a, b) =>
    String(b.updated_at).localeCompare(String(a.updated_at)),
  );
}

export default function AppShell() {
  const navigate = useNavigate();
  const { data: user, isLoading } = useMe();
  const config = useAppConfig();

  // Signing out (or losing the session) lands on the mode's front door (F1/T1,
  // S1): local mode has no email login, so it goes to the local landing -- the
  // password screen when the profile is locked, otherwise whatever /first-run
  // does. Hosted mode keeps going to /login. The mode is read first: an
  // unreadable mode falls back to /login, the same fail-open rule the rest of
  // the app uses.
  useEffect(() => {
    if (isLoading || user) return;
    if (!config.data && !config.isError) return;
    navigate(emailFlowsEnabled(config) ? "/login" : "/first-run", {
      replace: true,
    });
  }, [user, isLoading, config, navigate]);

  if (isLoading) return <div>Checking auth...</div>;
  if (!user) return null;

  // A scheduled deletion locks the app (S6/S7): the only paths are cancelling
  // the deletion or signing out. Rendered before the shell's data hooks so a
  // pending account opens no session/file queries or SSE stream (D6).
  if (user.pending_deletion_at) {
    return (
      <PreferencesProvider>
        <PendingDeletionScreen deadline={user.pending_deletion_at} />
      </PreferencesProvider>
    );
  }

  return <LockStepGate user={user} />;
}

/**
 * The lock-step gate (F1 / T3, S1, S3, D1).
 *
 * A local profile cannot reach the app's data without a password (S1), so a
 * signed-in local analyst whose profile still has no password is sent to
 * /app/lock-step and cannot reach the rest of the app until they turn the lock
 * on. The decision is the server's `lock_required` alone: the onboarding
 * wizard's `lock_step_pending` flag is navigation state and no longer grants
 * access (S3).
 *
 * The gate is split in two so a hosted account never queries the local-only
 * status: a local profile has no email, so the already-known user payload is
 * enough to tell them apart. The inner gate owns the status query and the two
 * latches that keep the screen honest.
 */
function LockStepGate({ user }: { user: User }) {
  if (user.email !== null) return <AppShellContent user={user} />;
  return <LocalLockStepGate user={user} />;
}

function LocalLockStepGate({ user }: { user: User }) {
  const status = useLocalProfileStatus();
  const location = useLocation();
  // The lock was seen required in this mount. It keeps the screen on the path
  // even if a refetch stops reporting it, so the rescue key cannot disappear
  // between the lock being turned on and the analyst keeping it. The latch is
  // written in an effect, never during render: a render-phase write can be
  // thrown away with the render that carried it (concurrent rendering), and
  // then the latch would never have flipped.
  const lockWasRequired = useRef(false);
  useEffect(() => {
    if (status.data?.lock_required) lockWasRequired.current = true;
  }, [status.data]);
  // The lock was turned on in this mount. It releases the gate without waiting
  // for the status query to refetch, so an answered step cannot loop.
  const [answered, setAnswered] = useState(false);
  // The lock-step screen is code-split too; bind its `onAnswered` here so it
  // still goes through `LazyRoute` like every other lazy route in the shell.
  const loadLockStepScreen = useCallback(
    () =>
      import("./LockStepScreen").then((mod) => ({
        default: () => <mod.default onAnswered={() => setAnswered(true)} />,
      })),
    [],
  );

  if (status.isLoading) return <Loading />;

  // The effect that latches the ref runs after the first commit, so the data
  // itself is read here too: this is what keeps the very first render from
  // leaking the app before the latch flips.
  const lockRequired =
    status.data?.lock_required === true || lockWasRequired.current;

  // Unlike `DataFolderGate`, which fails open because the folder picker is a
  // first-run convenience, this gate fails CLOSED: the lock is mandatory
  // (S1), so a status read that failed must not release the app. The panel has
  // no route into the app and only offers a retry; once the retry succeeds the
  // gate resolves normally, so a later refetch can never yank the analyst out
  // of a task they were never allowed to start.
  if (status.isError && !lockRequired) {
    return <LockStepStatusError onRetry={() => void status.refetch()} />;
  }

  const showStep = lockRequired && !answered;
  if (showStep) {
    if (location.pathname !== "/app/lock-step") {
      return <Navigate to="/app/lock-step" replace />;
    }
    return <LazyRoute viewName="Lock step" load={loadLockStepScreen} />;
  }

  // A reload after answering lands on the same URL; send it back into the app
  // instead of showing a 404.
  if (location.pathname === "/app/lock-step") {
    return <Navigate to="/app" replace />;
  }

  return <AppShellContent user={user} />;
}

/**
 * Shown when the local-profile status cannot be read (F1 / T6, D1).
 *
 * The lock step is mandatory on the path, so a failed status read cannot
 * release the app the way `DataFolderGate` releases on a failed folder probe:
 * that gate guards a first-run convenience, this one guards a step the
 * maintainer required. The panel offers only a retry -- no route into the app
 * -- so a later successful refetch resolves the gate instead of pulling the
 * analyst out of a task.
 */
function LockStepStatusError({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="alert"
      style={{ maxWidth: 440, margin: "80px auto", padding: 24 }}
    >
      <h1>No pudimos comprobar el paso de bloqueo</h1>
      <p style={{ color: "#666" }}>
        Datara no pudo verificar si ya configuraste el bloqueo de tu perfil.
        Por seguridad, no vamos a abrir la app hasta confirmarlo. Vuelve a
        intentarlo.
      </p>
      <button type="button" onClick={onRetry} style={{ padding: "6px 16px" }}>
        Reintentar
      </button>
    </div>
  );
}

/** The signed-in app shell. Split from `AppShell` so the pending-deletion gate
 * can short-circuit before any of these data hooks run (D6). */
function AppShellContent({ user }: { user: User }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Query hooks for trigger conditions - use same query keys as views (shared cache)
  const sessionsQuery = useSessions();
  const filesQuery = useFilesGlobal();
  // The same cached `["settings"]` query `AppLanding` uses, so the shell and
  // the landing read one answer: it tells the shell whether closing the
  // first-entry tour hands the analyst to the provider wizard. An empty cache
  // starts the request here, and the hand-off waits for the answer instead of
  // reading "still loading" as "unconfigured" (see `closeTourFromShell`).
  const settingsQuery = useSettings();
  // Provider + model stored (S4): the onboarding only comes back once the app
  // can actually answer, and the same helper the landing and the tour's exit
  // read keeps the rule in one place.
  const providerConfigured = isProviderConfigured(settingsQuery?.data);
  const isStreaming = useChatStore((state) => state.isStreaming);

  // Wizard state
  const wizard = useWizardStore();
  const { open: wizardOpen, openWizard } = wizard;

  // The route feeds two different readers: the wizard trigger below (`/app/setup`
  // owns the screen while the first configuration is in flight, D30) and the
  // responsive shell further down (the Chat route is full-bleed, S2; every other
  // route keeps the 24px frame). Resolved once, here, so both read one value.
  const location = useLocation();
  const isChatRoute =
    location.pathname === "/app/chat" ||
    location.pathname.startsWith("/app/chat/");
  const isSetupRoute = location.pathname === "/app/setup";

  // First-run wizard trigger derivation
  // Design contract: triggerHolds = !!user && queries resolved && 0 sessions && 0 files
  //   && !isStreaming && !dismissed && no in-flight session creation
  //   && the setup screen is not mounted (D30)
  // `sessionCreating` is observed globally via the shared ["createSession"] key:
  // react-query v5 mutation state is per-hook-instance, so a local isPending in
  // AppShell could not see the mutation started by a view (e.g. FilesView). While
  // it is pending the sessions cache still reads [] with isSuccess === true, so
  // without this term the auto-open effect would fire for the whole request window.
  const sessionCreating = useIsMutating({ mutationKey: ["createSession"] }) > 0;
  const triggerHolds = !!user
    && sessionsQuery.isSuccess && filesQuery.isSuccess
    && (sessionsQuery.data ?? []).length === 0
    && (filesQuery.data ?? []).length === 0
    && !isStreaming && !wizard.dismissed
    && !sessionCreating
    && !isSetupRoute;

  // Un-engaged auto-close effect: when wizard is open but not engaged/manual, and trigger flips false
  useEffect(() => {
    if (wizard.open && !wizard.engaged && !wizard.manual && !triggerHolds) {
      wizard.closeWizard();
    }
  }, [triggerHolds, wizard.open, wizard.engaged, wizard.manual, wizard]);

  // Guided first-boot tour (F4/T4, S2, S3, D5). Mounted HERE, inside the signed-in
  // shell, so it can only ever appear after `LockStepGate` resolved: the
  // mandatory lock step and the tour never fight over the same first entry.
  // `user.tutorial_seen` is the server-side flag (T1): EXPLICITLY false means
  // this profile has not seen it yet (`undefined` -- an older payload shape --
  // never starts a tour). The offer happens once per app session:
  // `firstEntryClosed` keeps it down after a skip, a finish or a refused mark
  // without pretending the flag was written. `openTour()` reopens it by hand
  // (D5), which is also the only way to evaluate it on an existing profile.
  const tour = useGuidedTourStore();
  // The offer does NOT wait for a configured provider (S2): the first step is
  // exactly the one that explains Ajustes and sends the analyst there, so
  // gating it on the provider contradicted the tour itself. Its anchors are the
  // sidebar entries, which exist on every route.
  const tourVisible =
    tour.open || (!tour.firstEntryClosed && user.tutorial_seen === false);

  // Auto-open effect (S4): the analysis onboarding comes back on its own, but
  // only after a provider and a model are configured and only once the
  // first-entry tour is gone. The ordering is the point: the tour owns the
  // first entry, so while it is on screen (`tourVisible`) the wizard must stay
  // down -- the two overlays never fight. `triggerHolds` supplies the
  // empty-start preconditions (0 sessions, 0 files, both queries resolved,
  // nothing streaming, no session creation in flight, not dismissed);
  // `providerConfigured` makes this a configuration hand-off rather than a
  // replacement for `/app/setup`; `!wizard.open` keeps it idempotent. Manual
  // opens do not come through here: `openWizard(true)` bypasses the dismissed
  // latch on its own.
  //
  // D30: the hand-off happens AFTER the provider wizard, never on top of it.
  // `triggerHolds` is false while `/app/setup` is mounted, so the flow's own
  // save cannot open this overlay over itself -- and an un-engaged wizard that
  // was open when the analyst came back to configuration is closed by the
  // un-engaged auto-close effect below, which reads the same term.
  useEffect(() => {
    if (triggerHolds && providerConfigured && !tourVisible && !wizardOpen) {
      openWizard();
    }
  }, [triggerHolds, providerConfigured, tourVisible, wizardOpen, openWizard]);

  // The shell owns the tour's exit destination (S1/L11). Closing the
  // FIRST-entry offer on an app with no provider hands the analyst to the
  // provider wizard, so the tutorial flows into configuration. A manual reopen
  // (the offer was already closed once) only closes and never moves the
  // analyst. `firstEntryClosed` is read before `closeTour()` flips it.
  const closeTourFromShell = useCallback(() => {
    const wasFirstEntry = !useGuidedTourStore.getState().firstEntryClosed;
    tour.closeTour();
    // Hand off only on a definite answer (S1/L11). While `["settings"]` is in
    // flight `data` is undefined and `isProviderConfigured` would read
    // "unconfigured", sending an already-configured analyst to the wizard. An
    // unresolved settings read must never be read as "unconfigured": close the
    // tour and stay put until the query resolves.
    if (
      wasFirstEntry &&
      settingsQuery.isSuccess &&
      !isProviderConfigured(settingsQuery.data)
    ) {
      navigate("/app/setup", { replace: true });
    }
  }, [tour, settingsQuery.isSuccess, settingsQuery.data, navigate]);

  // SSE event handling
  const onEvent = useCallback(
    (event: SessionEvent) => {
      // Empty/failed cache (e.g. the initial sessions fetch failed while the
      // backend was restarting): patching would no-op on `old === undefined`,
      // so recover the list with a refetch instead of dropping the event.
      if (!queryClient.getQueryData<ChatSession[]>(["sessions"])) {
        queryClient.invalidateQueries({ queryKey: ["sessions"] });
        return;
      }
      // Cancel in-flight refetches before patching to avoid race conditions
      queryClient.cancelQueries({ queryKey: ["sessions"] });
      queryClient.setQueryData<ChatSession[]>(["sessions"], (old) => {
        if (!old) return old;
        // SSE wire vocabulary per spec R1: event name ∈ {CREATED, UPDATED,
        // TITLED, DELETED, STREAMING_STARTED, STREAMING_ENDED} — these are
        // the raw uppercase enum NAMES, not dotted lowercase.
        switch (event.type) {
          case "CREATED": {
            // Payload: {"session": {id, title, created_at, updated_at,
            // is_streaming}}. A missing/malformed payload must not insert
            // `undefined` into the cache — return the list unchanged instead.
            const created = event.payload.session as ChatSession | undefined;
            if (
              !created ||
              typeof created !== "object" ||
              typeof created.id !== "string"
            ) {
              return old;
            }
            const exists = old.some((s) => s.id === created.id);
            const next = exists
              ? old.map((s) => (s.id === created.id ? { ...s, ...created } : s))
              : [created, ...old];
            return sortSessionsNewestFirst(next);
          }
          case "UPDATED": {
            // Payload: {"updated_at": <DB timestamp>}. Never carries
            // is_streaming: only the recency field is touched, then the list
            // is re-sorted so the bumped session floats to the top.
            const updatedAt = event.payload.updated_at;
            if (typeof updatedAt !== "string") {
              return old;
            }
            return sortSessionsNewestFirst(
              old.map((s) =>
                s.id === event.session_id ? { ...s, updated_at: updatedAt } : s,
              ),
            );
          }
          case "TITLED":
            return old.map((s) =>
              s.id === event.session_id
                ? { ...s, title: (event.payload.title as string) ?? s.title }
                : s,
            );
          case "DELETED": {
            // If the user is currently viewing the deleted session, leave the
            // ghost chat and land on the new-chat route.
            if (useChatStore.getState().activeSessionId === event.session_id) {
              navigate("/app/chat");
            }
            return old.filter((s) => s.id !== event.session_id);
          }
          case "STREAMING_STARTED":
            return old.map((s) =>
              s.id === event.session_id ? { ...s, is_streaming: true } : s,
            );
          case "STREAMING_ENDED":
            return old.map((s) =>
              s.id === event.session_id ? { ...s, is_streaming: false } : s,
            );
          case "HISTORY_TRUNCATED":
            // A truncated edit invalidates the loaded pagination chain for the
            // session; the sidebar itself is unaffected (return old).
            useChatStore.getState().bumpHistoryReset(event.session_id);
            return old;
          default:
            return old;
        }
      });
    },
    [queryClient, navigate],
  );

  const onReconnected = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["sessions"] });
    // The event bus is best-effort (drop-on-full, non-persistent): a tab whose
    // SSE stream was down during a truncating edit never received
    // HISTORY_TRUNCATED and would keep rendering the deleted rows. Re-derive
    // the active session's loaded windows from the authoritative newest page
    // by firing the same reset signal; `useMessages` drops its stale older
    // windows and refetches the newest one. Read the active id imperatively so
    // this callback gains no render dependency.
    const active = useChatStore.getState().activeSessionId;
    if (active) {
      useChatStore.getState().bumpHistoryReset(active);
    }
  }, [queryClient]);

  useSessionEvents({ onEvent, onReconnected });

  // The same resolver Perfil uses (T1/D6): a chosen name wins, and an account
  // with no name keeps showing the email-derived one. A local profile has no
  // address at all (F1/T5), so the block below shows a neutral label instead.
  const displayName = resolveDisplayName(user.name, user.email);

  // Responsive shell state (T1). Bare layout (L10/S3): the provider wizard
  // drops the shell's chrome, but only once the tour is closed -- the tour
  // anchors its steps on sidebar entries, so hiding the sidebar while it is
  // open would point at nothing.
  const bareLayout = isSetupRoute && !tourVisible;

  // Below 768px the sidebar is the off-canvas drawer the top bar opens (S5),
  // and the one `openDrawer` value is shared with the chat drawer so they can
  // never be open together (S7).
  const isMobileNav = useMediaQuery("(max-width: 767px)");
  const [openDrawer, setOpenDrawer] = useState<ShellDrawer>(null);
  const navDrawerOpen = openDrawer === "nav";
  const navRef = useRef<HTMLElement>(null);
  const navTriggerRef = useRef<HTMLButtonElement>(null);

  // Close the nav drawer; `returnFocus` hands focus back to the hamburger, so
  // every close path (button, scrim, Escape) ends where it started (S5).
  const closeNav = useCallback((returnFocus: boolean) => {
    setOpenDrawer(null);
    if (returnFocus) navTriggerRef.current?.focus();
  }, []);

  // Move focus to the first control when the nav drawer opens.
  useEffect(() => {
    if (!navDrawerOpen) return;
    navRef.current?.querySelector<HTMLElement>("a, button")?.focus();
  }, [navDrawerOpen]);

  // A nav link navigates; the drawer must not stay over the route it just
  // opened (S5). Keyed on `pathname` + `key`, so a navigation from anywhere
  // (an SSE event, a redirect, the back button) closes it too -- not only a
  // tap on a link. No focus return: navigating on is not a cancel.
  useEffect(() => {
    setOpenDrawer(null);
  }, [location.pathname, location.key]);

  // Escape closes the nav drawer only while focus is inside it (S5). Scoping
  // the listener to the drawer element keeps a single Escape from also firing
  // a control elsewhere on the page that handles it for itself.
  useEffect(() => {
    if (!navDrawerOpen) return;
    const nav = navRef.current;
    if (!nav) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      closeNav(true);
    };
    nav.addEventListener("keydown", onKeyDown);
    return () => nav.removeEventListener("keydown", onKeyDown);
  }, [navDrawerOpen, closeNav]);

  // Growing past the mobile breakpoint unmounts the top bar and the scrim that
  // own this drawer. The state must not outlive its layout: keeping it would
  // re-open the drawer with no user action and with no trigger left to return
  // focus to (S5).
  useEffect(() => {
    if (!isMobileNav) setOpenDrawer(null);
  }, [isMobileNav]);

  return (
    <>
      <div className="d-shell">
        {/* Mobile top bar (S5): below 768px the sidebar is an off-canvas
            drawer and this 56px bar owns the hamburger and the wordmark. It is
            mounted only when the viewport is actually mobile, so the desktop
            DOM keeps exactly one "Datara" (the sidebar wordmark). */}
        {isMobileNav && !bareLayout && (
          <header className="d-topbar">
            <button
              ref={navTriggerRef}
              type="button"
              className="d-topbar-trigger"
              aria-label="Menú de navegación"
              aria-expanded={navDrawerOpen}
              aria-controls="d-nav"
              onClick={() => setOpenDrawer(navDrawerOpen ? null : "nav")}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <span className="d-topbar-brand">Datara</span>
          </header>
        )}

        {/* Sidebar. Every nav entry below carries its own `data-tour` anchor
            for the guided tour (F4/T4); they are inert markup, not behaviour.

            Styling moved to the `.d-shell-nav` / `.d-nav-*` classes of
            web/src/styles/global.css: the shell is where a hover state and a
            current-page state are needed, and inline styles carry no
            pseudo-class. Geometry stays inline where it belongs to a single
            element.

            Responsive (S4/S5): 768-1023px is the 64px icon rail (labels out,
            `aria-label` + `title` in), and below 768px this same element is
            the off-canvas drawer the top bar opens. */}
        {!bareLayout && (
        <nav
          id="d-nav"
          ref={navRef}
          data-tour="sidebar"
          className="d-shell-nav"
          data-open={navDrawerOpen}
          aria-label="Navegación principal"
        >
          <h2 className="d-brand" aria-label="Datara">
            <span className="d-brand-dot" aria-hidden="true" />
            {!isMobileNav && <span className="d-brand-word">Datara</span>}
          </h2>
          <NavLink
            to="/app/chat"
            data-tour="nav-chat"
            className="d-nav-item"
            aria-label="Chat"
            title="Chat"
          >
            <NavIcon name="chat" />
            <span className="d-nav-label">Chat</span>
          </NavLink>
          <NavLink
            to="/app/files"
            data-tour="nav-files"
            className="d-nav-item"
            aria-label="Archivos"
            title="Archivos"
          >
            <NavIcon name="files" />
            <span className="d-nav-label">Archivos</span>
          </NavLink>
          <NavLink
            to="/app/archives"
            data-tour="nav-archives"
            className="d-nav-item"
            aria-label="Historial"
            title="Historial"
          >
            <NavIcon name="archives" />
            <span className="d-nav-label">Historial</span>
          </NavLink>
          <NavLink
            to="/app/settings"
            data-tour="nav-settings"
            className="d-nav-item"
            aria-label="Ajustes"
            title="Ajustes"
          >
            <NavIcon name="settings" />
            <span className="d-nav-label">Ajustes</span>
          </NavLink>
          <div className="d-nav-spacer">
            <Link
              to="/app/profile"
              data-tour="nav-profile"
              className="d-user"
              title={displayName}
            >
              <span aria-hidden="true" className="d-avatar">
                {displayName.charAt(0).toUpperCase()}
              </span>
              <span className="d-user-lines">
                <span className="d-user-name">{displayName}</span>
                <span className="d-user-meta">
                  {user.email || "Perfil local"}
                </span>
              </span>
            </Link>
          </div>
        </nav>
        )}

        {/* Scrim for the mobile nav drawer: a real button so a click closes
            the drawer; `tabIndex={-1}` keeps it out of the tab order. */}
        {isMobileNav && !bareLayout && (
          <button
            type="button"
            className="d-nav-scrim"
            data-open={navDrawerOpen}
            aria-label="Cerrar la navegación"
            tabIndex={-1}
            onClick={() => closeNav(true)}
          />
        )}

        {/* Main content. The Chat route drops the 24px frame (S2); every other
            route keeps it. The shared shell-drawer value is provided here so
            the chat drawer and this nav drawer can never be open together
            (S7). */}
        <ShellDrawerContext.Provider value={{ openDrawer, setOpenDrawer }}>
          <main
            className={
              isChatRoute ? "d-shell-main d-shell-main--full" : "d-shell-main"
            }
          >
            {/* The update notice answers "is there a newer version?" once, at
                start, on every screen: it used to live inside Ajustes, so only
                someone who opened the settings screen ever saw it. */}
            <div style={{ padding: "16px 24px 0" }}>
              <UpdateNotice />
            </div>
            <PreferencesProvider>
              <Suspense fallback={<Loading />}>
                <Routes>
                  <Route
                    path="/chat/:sessionId?"
                    element={withErrorBoundary(
                      "Chat",
                      <LazyRoute viewName="Chat" load={loadChatView} />,
                    )}
                  />
                  <Route
                    path="/files"
                    element={withErrorBoundary(
                      "Files",
                      <LazyRoute viewName="Files" load={loadFilesView} />,
                    )}
                  />
                  <Route
                    path="/settings"
                    element={withErrorBoundary(
                      "Settings",
                      <LazyRoute viewName="Settings" load={loadSettingsView} />,
                    )}
                  />
                  {/* The first configuration is its own screen (S2): a fresh
                      install lands here, Ajustes is what you reach once it is
                      done, and this URL is where "volver a configurar" goes. */}
                  <Route
                    path="/setup"
                    element={withErrorBoundary(
                      "Setup",
                      <LazyRoute viewName="Setup" load={loadSetupScreen} />,
                    )}
                  />
                  {/* A stale bookmark or reload after the step was answered. */}
                  <Route path="/lock-step" element={<Navigate to="/app" replace />} />
                  <Route
                    path="/archives"
                    element={withErrorBoundary(
                      "Archives",
                      <LazyRoute viewName="Archives" load={loadArchiveList} />,
                    )}
                  />
                  <Route
                    path="/profile"
                    element={withErrorBoundary(
                      "Profile",
                      <LazyRoute viewName="Profile" load={loadProfileView} />,
                    )}
                  />
                  <Route index element={<AppLanding />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </PreferencesProvider>
          </main>
        </ShellDrawerContext.Provider>

        {/* The analysis onboarding (wizard 3) is no longer a modal mounted here:
            direction A renders it as a sheet INSIDE the Chat view's main area,
            so `ChatView` mounts it when `wizard.open` is true. This shell keeps
            owning *when* it opens — the S4 trigger above (configured provider,
            empty start, no tour on screen) and the un-engaged auto-close — and
            `wizard.openWizard(true)` still opens it on demand, bypassing the
            dismissed latch. */}

        {/* Guided first-boot tour - spotlight layer over the real UI. */}
        {tourVisible && (
          <GuidedTour onClose={closeTourFromShell} onGoTo={navigate} />
        )}
      </div>
    </>
  );
}