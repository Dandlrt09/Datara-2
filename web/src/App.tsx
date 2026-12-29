import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  canRequestRestart,
  clearRestartPending,
  setRestartPending,
  useBoundedRestart,
} from "./lib/restartPending";
import { useDataFolder } from "./queries/useDataFolder";
import { COPY } from "./routes/setup/copy";
import { emailFlowsEnabled, useAppConfig } from "./queries/useAppConfig";
import { BootSplash } from "./components/BootSplash";
import { DesktopCloseGuard } from "./components/DesktopCloseGuard";
import { LazyRoute } from "./components/LazyRoute";

// F7-advisories (T6): module-level loaders, so `LazyRoute` gets a stable `load`
// reference across re-renders (a new function per render would rebuild the lazy
// component and remount the screen). Before this, every route below was a bare
// `lazy()`, so a chunk that could not be fetched (offline, or a cut
// mid-navigation) rejected the import and tore the whole tree down: a blank
// page with no message.
const loadFirstRunScreen = () => import("./routes/FirstRunScreen");
const loadLoginScreen = () => import("./routes/LoginScreen");
const loadRegisterScreen = () => import("./routes/RegisterScreen");
const loadCheckEmailScreen = () => import("./routes/CheckEmailScreen");
const loadVerifyEmailScreen = () => import("./routes/VerifyEmailScreen");
const loadForgotPasswordScreen = () => import("./routes/ForgotPasswordScreen");
const loadResetPasswordScreen = () => import("./routes/ResetPasswordScreen");
const loadAppShell = () => import("./routes/AppShell");
const loadTermsScreen = () => import("./routes/TermsScreen");

function Loading() {
  return <div>Loading...</div>;
}

/** The `pywebview` surface the desktop shell exposes, narrowed to the verb this
 * file needs. The bridge owns the real call; this only decides whether to offer
 * the desktop-only button, so a browser tab keeps the manual instruction. */
interface ShellWindow extends Window {
  pywebview?: { api?: { restart?: () => Promise<boolean> | boolean } };
}

function useDesktopRestart(): boolean {
  const check = () =>
    typeof (window as ShellWindow).pywebview?.api?.restart === "function";
  const [available, setAvailable] = useState(check);
  useEffect(() => {
    if (available) return;
    const onReady = () => setAvailable(check());
    window.addEventListener("pywebviewready", onReady);
    onReady();
    return () => window.removeEventListener("pywebviewready", onReady);
  }, [available]);
  return available;
}

/**
 * The restart notice shown after the analyst picks a new data folder in the
 * same boot (L12). The chosen folder only takes effect on the next boot -- the
 * server resolves the store path once at import and never re-opens it -- so
 * letting the app continue here would create the profile in the old database
 * and orphan the first row after the restart. There is no honest way to apply
 * the choice in place: `window.location.reload()` reloads the SPA but does not
 * re-open the store either.
 */
export function RestartNotice() {
  const canRestart = useDesktopRestart();
  const { state, requestRestart } = useBoundedRestart();

  useEffect(() => {
    // The flag is the close guard's signal that a restart is pending (H2 / S5).
    // This notice *is* that state, so it raises the flag while it is on screen
    // and clears it on the way out: when the notice goes away the restart no
    // longer applies, and the flag can no longer stay latched for the rest of
    // the boot. The bounded request below keeps the button from wedging.
    setRestartPending(true);
    return () => clearRestartPending();
  }, []);

  return (
    <div style={{ maxWidth: 400, margin: "80px auto", padding: 24 }}>
      <h1>Reinicia Datara</h1>
      <p role="status">
        Cierra Datara y vuelve a abrirla. Elegiste una carpeta nueva y se usa a
        partir del próximo arranque. Si sigues ahora, tu perfil se guardaría en
        la carpeta anterior.
      </p>
      {canRestart && (
        <button
          type="button"
          className="d-btn d-btn-primary d-btn-lg d-btn-block"
          disabled={!canRequestRestart(state)}
          onClick={requestRestart}
        >
          {state === "restarting" ? COPY.RESTART.PENDING : COPY.RESTART.BUTTON}
        </button>
      )}
      {state === "refused" && (
        <p className="d-alert d-alert-error" role="alert">
          {COPY.RESTART.FAILED}
        </p>
      )}
      {state === "unconfirmed" && (
        <p className="d-alert d-alert-error" role="alert">
          {COPY.RESTART.UNCONFIRMED}
        </p>
      )}
    </div>
  );
}

/**
 * First-run gate (S1/S5): until the analyst decides where the data lives, the
 * data-folder screen is the only thing they see, before login or registration.
 *
 * A failed probe falls through to the normal routes so a backend hiccup cannot
 * brick the app; the picker is a first-run convenience, not an auth gate.
 *
 * Once this boot has seen the folder undecided, deciding it does not release
 * the app: the choice applies next boot, so the analyst gets the restart notice
 * instead (L12). The ref is a latch, because React Query has no `staleTime`
 * here and a later refetch or window focus would otherwise fall back into the
 * same boot.
 */
function DataFolderGate({ children }: { children: ReactNode }) {
  const { data, isError } = useDataFolder();
  const queryClient = useQueryClient();
  // Reflects whether this boot ever saw the folder undecided.
  const sawUndecided = useRef(false);

  if (data && !data.decided) sawUndecided.current = true;

  // The picker takes the props its screen needs, so the loader closes over
  // them. It is memoized because `LazyRoute` rebuilds its lazy component when
  // `load` changes, which would remount the screen and lose the picked path.
  const folderPath = data?.path ?? "";
  const defaultFolderPath = data?.default_path ?? "";
  const missingFolderPath = data?.missing_path ?? null;
  const loadDataFolderScreen = useCallback(
    () =>
      import("./routes/DataFolderScreen").then((mod) => ({
        default: () => (
          <mod.default
            currentPath={folderPath}
            defaultPath={defaultFolderPath}
            missingPath={missingFolderPath}
            onContinue={() => {
              void queryClient.invalidateQueries({ queryKey: ["data-folder"] });
            }}
          />
        ),
      })),
    [folderPath, defaultFolderPath, missingFolderPath, queryClient],
  );

  // Evaluated first (D1/S1): once this boot saw the folder undecided, only an
  // explicitly undecided read releases the app. A decided refetch and an
  // erroring or undefined refetch all keep the notice, so a failed probe
  // cannot reopen the app in the boot that chose the folder.
  if (sawUndecided.current && data?.decided !== false) {
    return <RestartNotice />;
  }
  if (isError) return <>{children}</>;
  if (data?.decided) return <>{children}</>;
  if (!data) return <Loading />;

  return <LazyRoute viewName="Data folder" load={loadDataFolderScreen} />;
}

/**
 * Email-flow gate (F1 / T1, D2/D6): in ``local`` mode there is no email, so the
 * registration / verification / recovery screens are not routed -- they stay in
 * the code for the hosted deployment. While the mode loads nothing renders (no
 * flash of a screen that is about to disappear); if it cannot be read the
 * screens stay reachable, as before.
 */
function HostedOnly({ children }: { children: ReactNode }) {
  const config = useAppConfig();

  if (!config.data && !config.isError) return <Loading />;
  if (!emailFlowsEnabled(config)) return <Navigate to="/first-run" replace />;
  return <>{children}</>;
}

/**
 * The email login belongs to the hosted deployment. It used to stay routable in
 * local mode so an install carrying hosted accounts had a way in (D3 / S5), but
 * that form is a dead end there: the mode gate refuses its POST with a 403 and
 * the only exit was editing the URL. The maintainer reversed D3 / S5 on
 * 15/12/2026, so local mode now sends the login route to the local profile
 * screen. An unreadable mode still fails open to the login, as before.
 */
function HostedLogin({ children }: { children: ReactNode }) {
  const config = useAppConfig();

  if (!config.data && !config.isError) return <Loading />;
  if (!emailFlowsEnabled(config)) return <Navigate to="/first-run" replace />;
  return <>{children}</>;
}

/**
 * Where an unauthenticated visitor lands (F1 / T2c). In local mode there is no
 * login, so the front door is the first-run screen; hosted keeps sending to
 * login. The mode is read before deciding, and an unreadable mode falls back
 * to login, the same fail-open rule `HostedOnly` uses (T1).
 */
function UnauthenticatedLanding() {
  const config = useAppConfig();

  if (!config.data && !config.isError) return <Loading />;
  return (
    <Navigate to={emailFlowsEnabled(config) ? "/login" : "/first-run"} replace />
  );
}

export default function App() {
  return (
    <>
      {/* F4 / T3 (S1): the boot splash sits above the router, not inside it, so
          it covers the very first load of every screen, for any user and in
          any mode. It is decorative -- `aria-hidden`, no role, no focusable
          content -- and dismisses itself, so it never gates the app. */}
      <BootSplash />
      {/* S2/S3: the desktop shell's close warning, mounted above the router so
          it can appear over any screen. Inert in a browser tab. */}
      <DesktopCloseGuard />
      <Suspense fallback={<Loading />}>
        <DataFolderGate>
          <Routes>
            {/* Local-mode identity (F1 / T2c): outside `HostedOnly` (it would
                bounce to /login) and outside /app (AppShell's guard would too),
                but inside the F3b data-folder gate, which runs first. */}
            <Route
              path="/first-run"
              element={<LazyRoute viewName="First run" load={loadFirstRunScreen} />}
            />
            <Route
              path="/login"
              element={
                <HostedLogin>
                  <LazyRoute viewName="Login" load={loadLoginScreen} />
                </HostedLogin>
              }
            />
            <Route
              path="/register"
              element={
                <HostedOnly>
                  <LazyRoute viewName="Register" load={loadRegisterScreen} />
                </HostedOnly>
              }
            />
            {/* Email verification and password recovery (S3/S4). Both link
                targets are frontend routes, never the API: a mail prefetcher
                must not be able to consume a one-shot token (D9). */}
            <Route
              path="/check-email"
              element={
                <HostedOnly>
                  <LazyRoute
                    viewName="Check email"
                    load={loadCheckEmailScreen}
                  />
                </HostedOnly>
              }
            />
            <Route
              path="/verify-email"
              element={
                <HostedOnly>
                  <LazyRoute
                    viewName="Verify email"
                    load={loadVerifyEmailScreen}
                  />
                </HostedOnly>
              }
            />
            <Route
              path="/forgot-password"
              element={
                <HostedOnly>
                  <LazyRoute
                    viewName="Forgot password"
                    load={loadForgotPasswordScreen}
                  />
                </HostedOnly>
              }
            />
            <Route
              path="/reset-password"
              element={
                <HostedOnly>
                  <LazyRoute
                    viewName="Reset password"
                    load={loadResetPasswordScreen}
                  />
                </HostedOnly>
              }
            />
            <Route
              path="/terminos"
              element={<LazyRoute viewName="Terms" load={loadTermsScreen} />}
            />
            <Route
              path="/app/*"
              element={<LazyRoute viewName="App shell" load={loadAppShell} />}
            />
            <Route path="*" element={<UnauthenticatedLanding />} />
          </Routes>
        </DataFolderGate>
      </Suspense>
    </>
  );
}