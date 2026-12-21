/**
 * Real-browser layout harness (odd/tasks/repintado-dark-cockpit.md, T4b).
 *
 * Mounts a repainted surface with static props and no backend so a headless
 * browser (`web/e2e/layout.e2e.ts`) can measure its real layout. jsdom cannot
 * lay text out, so no behavioural test in this repo could see the class of bug
 * that shipped in 0.2.0 (a unitless `line-height` multiplying the font size and
 * tearing both dialogs apart). This page is what gives the browser something to
 * measure.
 *
 * It is deliberately NOT part of the app: `vite build` only knows the default
 * `index.html` entry, so neither this file nor `visual-check.html` reaches the
 * production entry chunk. The Vite dev server serves it at
 * `/visual-check.html?surface=<id>`.
 *
 * The `PrivacyPanel` needs React Query; its network calls are answered by
 * Playwright `page.route` fixtures in the spec, not by a fetch stub here, so
 * the harness stays a plain static page with no test-only code paths.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SaveAnalysisDialog } from "./components/SaveAnalysisDialog";
import { PrivacyPanel } from "./components/PrivacyPanel";
import { NameDialog } from "./components/NameDialog";
import { ChangePasswordDialog } from "./components/ChangePasswordDialog";
import FilesView from "./routes/FilesView";
// The document defaults, the `.d-*` classes and the `d-fade-in`/`d-rise`
// keyframes the dialogs animate with all live here.
import "./styles/global.css";

/** The surfaces the harness can mount, keyed by the `?surface=` value. */
const SURFACES = [
  "save-analysis",
  "privacy",
  "files",
  "name-dialog",
  "change-password",
] as const;
type Surface = (typeof SURFACES)[number];

function readSurface(): Surface {
  const value = new URLSearchParams(window.location.search).get("surface");
  return SURFACES.includes(value as Surface) ? (value as Surface) : "save-analysis";
}

const noop = () => {};

function Harness({ surface }: { surface: Surface }) {
  if (surface === "privacy") {
    return <PrivacyPanel sessionId="visual-check-session" open onClose={noop} />;
  }
  if (surface === "files") {
    // `FilesView` mounts without a router; its per-row queries are answered by
    // the Playwright `page.route` fixtures in `files.e2e.ts`, same as the
    // privacy surface above. No test-only code path lives here.
    return <FilesView />;
  }
  if (surface === "name-dialog") {
    // T7b.7c: the two profile dialogs that used to be light-theme islands. The
    // mutations behind them are never fired here: the harness only needs their
    // chrome laid out.
    return (
      <NameDialog open initialName="Daniel" onSuccess={noop} onCancel={noop} />
    );
  }
  if (surface === "change-password") {
    return <ChangePasswordDialog open onSuccess={noop} onCancel={noop} />;
  }
  return (
    <SaveAnalysisDialog
      open
      defaultName="Análisis de ventas"
      onConfirm={noop}
      onCancel={noop}
    />
  );
}

// `retry: false` so a fixture that fails surfaces immediately instead of
// keeping the panel stuck in its loading state for the default backoff.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Harness surface={readSurface()} />
    </QueryClientProvider>
  </StrictMode>
);
