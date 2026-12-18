/**
 * The guided first-boot tour, rendered as a rail (F4 / T4, S1–S6, S10, S11,
 * direction B, D1–D8).
 *
 * It opens with a welcome (D6/S10) that says what Datara is and how it works
 * before any menu is shown, and that welcome navigates NOWHERE (D7): the screen
 * the analyst was on stays behind the rail. From the second row on it walks the
 * app's tabs: every later step keeps the route to open and the tour navigates
 * there through the `onGoTo` prop the shell hands in, so the real section shows
 * behind the rail. The rail is pinned to the top-right of the content area and
 * its scrim covers only that area, so the sidebar stays legible (S1): there is
 * no spotlight hole cut over the anchor.
 *
 * The rail is a list (D1): seven rows, each a button, with the rows before the
 * current one marked done, the current one expanded (only it shows its body,
 * S3/S4) and the rows after it dimmed. Jumping to a row makes it current and
 * navigates to its route, so the eyebrow, the current row and the screen on
 * display always agree (S6/D3). The closing step hands the analyst to the
 * provider wizard (`/app/setup`).
 *
 * Perfil is not a menu entry but the user block at the bottom of the sidebar, so
 * the Perfil step rings that block instead of pointing at a nav item (S11/D8).
 * The ring is a class toggled by an effect: nothing measures or positions
 * anything, because the anchor-measurement code is gone and stays gone.
 *
 * Navigation is a prop, never an import: the component stays renderable without
 * a Router (the specs render it bare) and every DOM/imperative navigation still
 * lives in the shell.
 *
 * It is offered once, to a profile whose stored `tutorial_seen` is false, and
 * only from inside the signed-in shell, i.e. AFTER the lock-step gate (D1), so
 * the mandatory step and the tour never fight over the same first entry.
 * Skipping it, finishing it or pressing Escape marks it through
 * `POST /api/auth/tutorial-seen` (T1) and invalidates `me`, so it does not come
 * back (S3). A refused mark closes it for this session anyway and writes
 * nothing: the tour reappears on a later launch instead of faking the flag.
 *
 * Since D33 the tour is one pass. The empty chat state's slot used to reopen it
 * and now opens the analysis onboarding (wizard 3) instead, so `openTour()` has
 * no UI caller left: it stays on the store for evaluation and the specs.
 */
import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import { useMarkTutorialSeen } from "../queries/useAuth";

/**
 * Whether the tour is on screen, and whether this app session already closed
 * the first-entry offer.
 *
 * `firstEntryClosed` is deliberately in memory only: it keeps the tour down
 * while the analyst works (no nagging), and it dies with the page so a refused
 * mark lets the tour come back on the next launch. Nothing here is the source
 * of truth for "already seen" -- that lives in the profile (S3).
 */
interface GuidedTourUiState {
  open: boolean;
  firstEntryClosed: boolean;
  openTour: () => void;
  closeTour: () => void;
}

export const useGuidedTourStore = create<GuidedTourUiState>((set) => ({
  open: false,
  firstEntryClosed: false,
  openTour: () => set({ open: true }),
  closeTour: () => set({ open: false, firstEntryClosed: true }),
}));

interface TourStep {
  /**
   * Route the step opens so its own section shows behind the rail, or `null`
   * for a step that navigates nowhere -- the welcome (S10/D7).
   */
  route: string | null;
  /**
   * Optional `data-tour` anchor this step points at OUTSIDE the rail, e.g. the
   * sidebar's user block for Perfil (S11). It is looked up by attribute and
   * given the `.d-tour-focus` ring: no measurement, no positioning.
   */
  highlight?: string;
  title: string;
  body: string;
}

/** The walk, in order. The last step is the one that finishes the tour. */
export const TOUR_STEPS: TourStep[] = [
  // The welcome. No route on purpose: the walk starts walking the tabs on the
  // second row, so the analyst reads what Datara is before the screen changes
  // under the rail (S10/D7).
  {
    route: null,
    title: "Empieza",
    body: "Datara es tu analista: subes un archivo, le preguntas en tus palabras y te responde con tablas.",
  },
  {
    route: "/app/settings",
    title: "Ajustes",
    body: "Proveedor, clave y modelo. Conviene dejarlo listo antes de preguntar.",
  },
  {
    route: "/app/chat",
    title: "Chat",
    body: "Adjuntas un archivo, escribes tu pregunta y Datara responde con tablas.",
  },
  {
    route: "/app/files",
    title: "Archivos",
    body: "Subes y ordenas los archivos que después analizas desde el Chat.",
  },
  {
    route: "/app/archives",
    title: "Historial",
    body: "Los análisis que guardas, listos para volver a consultarlos.",
  },
  {
    route: "/app/profile",
    highlight: "nav-profile",
    title: "Perfil",
    body: "Tu nombre, la contraseña y, en modo local, el bloqueo.",
  },
  {
    route: "/app/setup",
    title: "Configura tu proveedor",
    body: "Te dejo en el asistente: proveedor, clave y prueba de conexión.",
  },
];

/**
 * The rail itself.
 *
 * `onClose` is owned by the shell: the component never decides visibility on
 * its own, so the first-entry gate and the manual reopen live in one place.
 * `onGoTo` is the shell's navigator, passed in so the tour can open each tab
 * without importing a Router of its own.
 */
export function GuidedTour({
  onClose,
  onGoTo,
}: {
  onClose: () => void;
  onGoTo: (route: string) => void;
}) {
  const markTutorialSeen = useMarkTutorialSeen();
  const [index, setIndex] = useState(0);

  const step = TOUR_STEPS[index];
  const isLast = index === TOUR_STEPS.length - 1;

  const close = useCallback(() => {
    // Close for this app session FIRST and mark it on the server second: a
    // refused request must never trap the analyst behind the tour, and it must
    // not fake the stored flag either -- only the server writes it, so a failed
    // mark simply lets the tour come back on a later launch (S3, D5).
    onClose();
    markTutorialSeen.mutate();
  }, [markTutorialSeen, onClose]);

  // Open the step's own section, so the walk shows the real tab behind the rail
  // instead of merely talking about it. Jumping to a row goes through here too,
  // so the route and the current row never diverge. The welcome has no route and
  // navigates nowhere (S10/D7): the screen the analyst was on stays put.
  useEffect(() => {
    if (step.route) onGoTo(step.route);
  }, [onGoTo, step.route]);

  // Point at what the rail cannot show (S11): while a step carries an anchor,
  // that element wears the `.d-tour-focus` ring. It is a class toggled here and
  // removed on cleanup -- a highlight, not the old spotlight, so nothing is
  // measured, positioned or cut out (D8).
  useEffect(() => {
    if (!step.highlight) return;
    const target = document.querySelector(`[data-tour="${step.highlight}"]`);
    target?.classList.add("d-tour-focus");
    return () => target?.classList.remove("d-tour-focus");
  }, [step.highlight]);

  // The closing step leaves the analyst where its copy points: the provider
  // wizard, to configure the API key. This is the one close that navigates;
  // skip and Escape just close.
  const finish = useCallback(() => {
    if (step.route) onGoTo(step.route);
    close();
  }, [close, onGoTo, step.route]);

  // Escape closes the tour like a skip: both mean "I am done with this".
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close]);

  return (
    <>
      {/* The scrim covers the content area only: the sidebar stays legible on
          purpose (S1), and no hole is cut over the anchor. */}
      <div className="d-tour-scrim" aria-hidden="true" />

      <section
        role="dialog"
        aria-label="Recorrido guiado"
        aria-live="polite"
        className="d-tour-rail"
      >
        <div className="d-tour-head">
          <div>
            <p className="d-tour-eyebrow">
              {`Primera vez · paso ${index + 1} de ${TOUR_STEPS.length}`}
            </p>
            <h2 className="d-tour-title">Recorrido por Datara</h2>
          </div>
          <button
            type="button"
            className="d-tour-close"
            aria-label="Cerrar el recorrido"
            onClick={close}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <ol className="d-tour-steps">
          {TOUR_STEPS.map((tourStep, stepIndex) => {
            const state =
              stepIndex < index ? "done" : stepIndex === index ? "current" : "next";
            return (
              <li key={tourStep.title}>
                <button
                  type="button"
                  className="d-tour-step"
                  data-state={state}
                  aria-current={state === "current" ? "step" : undefined}
                  // The current row marks itself when it points outside the
                  // rail, so the ring on the sidebar has a visible source (S11).
                  data-points-at={
                    state === "current" ? tourStep.highlight : undefined
                  }
                  onClick={() => setIndex(stepIndex)}
                >
                  <span className="d-tour-step-row">
                    <span className="d-tour-num" aria-hidden="true">
                      {state === "done" ? (
                        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                          <path d="m5 13 4 4L19 7" />
                        </svg>
                      ) : (
                        stepIndex + 1
                      )}
                    </span>
                    <span className="d-tour-step-title">{tourStep.title}</span>
                  </span>
                  {/* Only the current row expands its body (S3/D5). */}
                  {state === "current" && (
                    <span className="d-tour-step-body">{tourStep.body}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>

        <div className="d-tour-foot">
          <button
            type="button"
            className="d-tour-btn d-tour-btn--ghost"
            onClick={close}
          >
            Omitir
          </button>
          <span className="d-tour-spacer" />
          {isLast ? (
            <button
              type="button"
              className="d-tour-btn d-tour-btn--primary"
              onClick={finish}
            >
              Terminar
            </button>
          ) : (
            <button
              type="button"
              className="d-tour-btn d-tour-btn--primary"
              onClick={() => setIndex((current) => current + 1)}
            >
              Siguiente
            </button>
          )}
        </div>
      </section>
    </>
  );
}
