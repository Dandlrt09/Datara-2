import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import {
  LOCAL_PASSWORD_MIN_LENGTH,
  type RescueAttemptDetail,
  useLocalProfile,
  useLocalProfileOpen,
  useLocalProfileRescue,
  useLocalProfileStatus,
  useMe,
} from "../queries/useAuth";
import { COPY } from "./setup/copy";

/** The display-name limit the server enforces (D5); kept here so the
 * over-limit rejection reads as a sentence and not as a server string. */
const MAX_NAME_LENGTH = 50;

function detailMessage(error: ApiError): string | null {
  const body = error.body as { detail?: unknown } | undefined;
  return typeof body?.detail === "string" ? body.detail : null;
}

/** The machine code the CSRF origin guard puts on its 403 (`server/api/
 * csrf_guard.py`). Read instead of the sentence: the sentence is for humans. */
const CSRF_ORIGIN_CODE = "csrf_origin_rejected";

function bodyCode(error: ApiError): string | null {
  const body = error.body as { code?: unknown } | undefined;
  return typeof body?.code === "string" ? body.code : null;
}

/**
 * The two 403s this screen can meet are different causes with the same status
 * (D31): the local-mode gate refused the route ("the app booted hosted"), or
 * the CSRF origin guard refused the request ("this origin is not trusted").
 * Reporting the second as the first sends the analyst to fix what is not
 * broken, so the code tells them apart and each gets its own line.
 */
function forbiddenMessage(error: ApiError): string {
  if (bodyCode(error) === CSRF_ORIGIN_CODE) {
    return "Datara rechazó el pedido por seguridad: la dirección desde la que está abierta la app no está permitida. Abre la app en la misma dirección en la que corre el servidor y vuelve a intentarlo.";
  }
  return "Datara no está en modo local. Abre la app en modo local y vuelve a intentarlo.";
}

/**
 * Turn a local-profile rejection into the line the analyst reads.
 *
 * 422 is either the blank name or the over-limit one, so the server detail
 * tells them apart; a 403 is one of the two causes `forbiddenMessage` splits.
 */
function localProfileErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return forbiddenMessage(error);
    if (error.status === 422) {
      const detail = detailMessage(error);
      if (detail && /at most/i.test(detail)) {
        return `El nombre puede tener hasta ${MAX_NAME_LENGTH} caracteres.`;
      }
      return "Escribe un nombre para tu perfil.";
    }
  }
  return "No se pudo crear tu perfil. Vuelve a intentarlo.";
}

/** Turn a failed unlock into the line the analyst reads (T4/D4). A wrong
 * password and an unset lock are deliberately the same 401 server-side, so the
 * copy cannot be more specific than the server already is. */
function openErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return forbiddenMessage(error);
    if (error.status === 401) return "La contraseña no es correcta.";
    if (error.status === 404) {
      return "Todavía no hay un perfil local en esta instalación.";
    }
  }
  return "No se pudo abrir tu perfil. Vuelve a intentarlo.";
}

/** The counter a refused rescue carries (S5). A wrong key answers 401 with the
 * `detail` as an object instead of a sentence, so the form can say what is
 * left without a second read; anything else — an older server, a schema error
 * — has no counter to report. */
function rescueAttemptsDetail(error: unknown): RescueAttemptDetail | null {
  if (!(error instanceof ApiError)) return null;
  const detail = (error.body as { detail?: unknown } | undefined)?.detail;
  if (typeof detail !== "object" || detail === null) return null;
  const counter = detail as Partial<RescueAttemptDetail>;
  if (
    typeof counter.attempts_remaining !== "number" ||
    typeof counter.max_attempts !== "number"
  ) {
    return null;
  }
  return counter as RescueAttemptDetail;
}

/** What is left after a refused rescue (S5), as a sentence. The number is the
 * server's `attempts_remaining`; nothing is counted on this side. */
function remainingAttemptsLine(remaining: number): string {
  if (remaining <= 0) return "No te quedan intentos.";
  if (remaining === 1) return "Te queda 1 intento.";
  return `Te quedan ${remaining} intentos.`;
}

/** Turn a failed rescue into the line the analyst reads (S5).
 *
 * The rescue sits behind the same persistent limiter as login, so the copy has
 * three cases: a wrong key (401) carries how many attempts are left in its
 * `detail`, the ceiling (429) means the window is full and the analyst must
 * wait, and a 422 is the new password being shorter than the backend allows.
 * The counter is never derived here: it comes from the server. */
function rescueErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // The rescue POST is a state-changing call too, so it meets both 403s.
    if (error.status === 403) return forbiddenMessage(error);
    if (error.status === 401) {
      const detail = rescueAttemptsDetail(error);
      return detail
        ? `La clave de rescate no es correcta. ${remainingAttemptsLine(
            detail.attempts_remaining,
          )}`
        : "La clave de rescate no es correcta.";
    }
    if (error.status === 429) {
      return "Hiciste demasiados intentos con la clave de rescate. Espera antes de volver a intentarlo.";
    }
    if (error.status === 422) {
      return `La contraseña nueva debe tener al menos ${LOCAL_PASSWORD_MIN_LENGTH} caracteres.`;
    }
    if (error.status === 404) {
      return "Todavía no hay un perfil local en esta instalación.";
    }
  }
  return "No se pudo usar la clave de rescate. Vuelve a intentarlo.";
}

/** The `detail` string of an error body, when it carries one. FastAPI sends a
 * list of schema errors for a malformed body, and that shape has no single
 * sentence to match. */
function apiErrorDetail(body: unknown): string {
  if (typeof body === "object" && body !== null && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
  }
  return "";
}

/** The field an error belongs under (S6). `/local-profile/rescue` answers 401
 * for a bad key and 422 only for a new password under eight characters
 * (`server/api/routers/auth.py`), but a malformed request body answers 422 too
 * — with a schema detail — and that one is the key's fault, not the
 * password's. The contract is the detail, never the bare status. */
function rescueErrorField(error: unknown): "key" | "password" {
  if (!(error instanceof ApiError) || error.status !== 422) return "key";
  return /password must be at least/i.test(apiErrorDetail(error.body))
    ? "password"
    : "key";
}

/** Turn a failed start-over into the line the analyst reads (S2/S3). The
 * confirmation button is disabled unless the word is exact, so a 422 here
 * means the screen and the server disagree; the 404 is "there is nothing to
 * start over". */
function resetErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return forbiddenMessage(error);
    if (error.status === 422) return "Escribe ELIMINAR para confirmar.";
    if (error.status === 404) {
      return "Todavía no hay un perfil local en esta instalación.";
    }
  }
  return "No se pudo eliminar la cuenta. Vuelve a intentarlo.";
}

/**
 * Delete the local account and its data so first-run can create a new profile
 * (S2/S3/S5). Wired to ``POST /api/auth/local-profile/reset``: the server
 * removes the profile row and every child row, so clearing the cache drops the
 * now-dead ``me`` entry and makes the local-profile probe answer "no profile"
 * again.
 */
function useResetLocalProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { confirmation: string }) =>
      api.post<undefined>("/api/auth/local-profile/reset", data),
    onSuccess: () => {
      qc.clear();
    },
  });
}

function Loading() {
  return <div>Loading...</div>;
}

/** Stacked actions and the readable key well: geometry no `.d-*` class owns,
 * so the values stay token-valued and colourless. */
const stackStyle = { display: "grid", gap: 8 } as const;

/** The reveal row: the selectable well grows, the copy button sits beside it, and
 * the row keeps the spacing the well used to own. */
const keyRowStyle = {
  display: "flex",
  gap: 8,
  alignItems: "flex-start",
  marginBottom: 20,
} as const;

const keyWellStyle = {
  flex: 1,
  minWidth: 0,
  margin: 0,
  padding: 12,
  borderRadius: 8,
  background: "var(--d-surface-sunken)",
  border: "1px solid var(--d-border-subtle)",
  fontFamily: "var(--d-font-mono)",
  overflowWrap: "anywhere",
  whiteSpace: "pre-wrap",
  // H8 / S1: the secret is shown once, so it must be selectable by hand when
  // the clipboard is unavailable.
  userSelect: "text",
} as const;

/**
 * The door shell shared by every state of this screen (S5): the brand, one
 * centred column on `bg-base`, and the width the entry family draws. The
 * legacy 400px card is gone; the states only fill the column.
 */
function Door({ children }: { children: ReactNode }) {
  return (
    <div className="d-entry">
      <div className="d-entry-door d-entry-door--wide">
        <div className="d-entry-brand">
          <span className="d-entry-brand-dot" aria-hidden="true" />
          <span>Datara</span>
        </div>
        {children}
      </div>
    </div>
  );
}

type RescueCopyFeedback = "idle" | "copied" | "failed";

/** How long the "copiada" confirmation stays before it fades back to idle. */
const RESCUE_COPY_FEEDBACK_MS = 2500;

/**
 * The one-time rescue-key reveal (H8 / S1), shared by every flow that mints a
 * new key.
 *
 * The secret is shown once and is the only way back in when the password is
 * lost, so it must be copyable: the button awaits the Clipboard API and
 * reports the real outcome, and the well is selectable by hand
 * (`userSelect: text`, full selection on click) for when the clipboard is
 * unavailable. The caller owns what "continue" means.
 */
export function RescueKeyReveal({
  rescueKey,
  onContinue,
}: {
  rescueKey: string;
  onContinue: () => void;
}) {
  const codeRef = useRef<HTMLElement>(null);
  const [feedback, setFeedback] = useState<RescueCopyFeedback>("idle");

  // A fresh key is a fresh reveal: never inherit the previous confirmation.
  useEffect(() => {
    setFeedback("idle");
  }, [rescueKey]);

  // A success message is transient; a failure stays until the next attempt.
  useEffect(() => {
    if (feedback !== "copied") return;
    const timer = window.setTimeout(
      () => setFeedback("idle"),
      RESCUE_COPY_FEEDBACK_MS,
    );
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const copy = async () => {
    try {
      // Rejections (a denied permission, an insecure origin) land in the catch
      // so the screen never claims a copy that did not happen.
      if (!navigator.clipboard?.writeText) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(rescueKey);
      setFeedback("copied");
    } catch {
      setFeedback("failed");
    }
  };

  const selectKey = () => {
    const code = codeRef.current;
    const selection = window.getSelection();
    if (!code || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(code);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  return (
    <>
      <div style={keyRowStyle}>
        <pre style={keyWellStyle} onClick={selectKey}>
          <code ref={codeRef}>{rescueKey}</code>
        </pre>
        <button
          type="button"
          className="d-btn d-btn-secondary d-btn-lg"
          onClick={() => void copy()}
        >
          {COPY.FIRST_RUN.RESCUE.COPY_BUTTON}
        </button>
      </div>
      {feedback === "copied" && (
        <p className="d-entry-note" role="status">
          {COPY.FIRST_RUN.RESCUE.COPY_OK}
        </p>
      )}
      {feedback === "failed" && (
        <p className="d-alert d-alert-error" role="alert">
          {COPY.FIRST_RUN.RESCUE.COPY_FAILED}
        </p>
      )}
      <button
        type="button"
        className="d-btn d-btn-primary d-btn-lg d-btn-block"
        onClick={onContinue}
      >
        Continuar
      </button>
    </>
  );
}

/**
 * First-run identity (F1 / T2c). In local mode there is no login and no lock by
 * default (L10), so a visitor with no session either creates the profile the
 * first time or is let straight in every later time.
 *
 * It is routed outside `HostedOnly` (that wrapper would bounce it to `/login`)
 * and outside `/app` (AppShell's own guard would bounce it too), but still
 * inside the F3b data-folder gate, which keeps running first.
 */
export default function FirstRunScreen() {
  const navigate = useNavigate();
  const me = useMe();
  const status = useLocalProfileStatus();
  const profile = useLocalProfile();
  const open = useLocalProfileOpen();
  const rescue = useLocalProfileRescue();
  const reset = useResetLocalProfile();
  const [name, setName] = useState("");
  // The locked branch (T4/D4): the password form, its rescue path, and the new
  // key the rescue reveals once. The key lives only in this state, never in a
  // store, and the screen waits for the analyst to keep it before leaving.
  const [password, setPassword] = useState("");
  const [showRescue, setShowRescue] = useState(false);
  const [rescueKeyInput, setRescueKeyInput] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRescueKey, setNewRescueKey] = useState<string | null>(null);
  // The start-over flow (S1/S2): the warning panel and the typed word. Nothing
  // is removed until the word matches, and a deliberate start-over is latched
  // so the D3 redirect cannot snatch the analyst back to /login (S5).
  const [showReset, setShowReset] = useState(false);
  const [resetConfirm, setResetConfirm] = useState("");
  // The auto-open must fire once per mount, even if the mutation re-renders
  // the screen or StrictMode double-invokes the effect.
  const autoOpened = useRef(false);

  const goToApp = () => navigate("/app", { replace: true });

  // Already signed in: straight into the app, no form and no auto-open. While a
  // fresh rescue key is on screen this must WAIT: the rescue already opened a
  // session, and navigating would hide the key before the analyst can keep it.
  useEffect(() => {
    if (me.data && newRescueKey === null) goToApp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data, newRescueKey]);

  // An existing profile opens itself (L10): no click and no confirmation. A
  // LOCKED profile never auto-opens (T4/D4): it must ask for the password, so
  // the effect stands down and the locked branch below renders the form.
  useEffect(() => {
    if (me.isLoading || me.data) return;
    if (!status.isSuccess || !status.data?.exists) return;
    if (status.data.locked) return;
    if (autoOpened.current) return;
    autoOpened.current = true;
    profile.mutate({}, { onSuccess: goToApp });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.isLoading, me.data, status.isSuccess, status.data]);

  // Local mode always offers the local profile (D3/S5 reversed by the maintainer
  // on 15/12/2026): the email login is no longer a route here, so the old
  // redirect to it bounced back and parked this screen on a spinner forever.
  // When the database also carries email accounts, the form says so instead of
  // pretending they are not there.
  // The one-time rescue key (T4/D4) outranks every other state: the rescue
  // already opened a session, but the key must be readable before we leave.
  if (newRescueKey !== null) {
    return (
      <Door>
        <div className="d-seal">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <circle cx="8" cy="15" r="4" />
            <path d="M11 12 20 3M17 3h3v3" />
          </svg>
        </div>
        <p className="d-entry-eyebrow">Clave de rescate</p>
        <h1 className="d-entry-title">Guarda tu clave nueva</h1>
        <p className="d-entry-lede">
          Guarda esta clave nueva: no se vuelve a mostrar.
        </p>
        <RescueKeyReveal
          rescueKey={newRescueKey}
          onContinue={() => {
            void (async () => {
              setNewRescueKey(null);
              // The rescue answers only the rotated key; the session itself is
              // already open, so re-read who we are before AppShell gates us.
              await me.refetch();
              goToApp();
            })();
          }}
        />
      </Door>
    );
  }

  if (me.isLoading || me.data) return <Loading />;
  // Do not render an empty shell while the profile probe is in flight.
  if (status.isLoading) return <Loading />;

  // A profile already exists (S6): the screen offers to unlock it, never to
  // create another one. The locked branch asks for the password; a failed
  // automatic open retries the same open, because a second profile is the one
  // thing the server forbids (`0015_one_local_profile.sql`).
  if (status.data?.exists && status.data.locked) {
    const rescueAttempts = status.data.rescue_attempts;
    return (
      <Door>
        <div className="d-seal">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <circle cx="12" cy="8" r="3.5" />
            <path d="M5 20a7 7 0 0 1 14 0" />
          </svg>
        </div>
        <p className="d-entry-eyebrow">Perfil ya creado</p>
        <h1 className="d-entry-title">Abre tu perfil</h1>
        <p className="d-entry-lede">
          Ya hay un perfil en este equipo y tiene contraseña. No hace falta crear
          otro: se desbloquea.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            open.mutate({ password }, { onSuccess: goToApp });
          }}
        >
          <div className="d-field">
            <label className="d-field-label" htmlFor="local-open-password">
              Contraseña
            </label>
            <input
              className="d-input d-input-lg"
              id="local-open-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {open.error != null && (
              <p className="d-field-error" role="alert">
                {openErrorMessage(open.error)}
              </p>
            )}
          </div>
          <button
            type="submit"
            className="d-btn d-btn-primary d-btn-lg d-btn-block"
            disabled={open.isPending}
          >
            {open.isPending ? "Abriendo..." : "Abrir"}
          </button>
        </form>

        <div style={stackStyle}>
          {!showRescue && (
            <button
              type="button"
              className="d-btn d-btn-ghost d-btn-lg d-btn-block"
              onClick={() => setShowRescue(true)}
            >
              Usar la clave de rescate
            </button>
          )}
        </div>

        {showRescue && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              rescue.mutate(
                { rescue_key: rescueKeyInput, new_password: newPassword },
                { onSuccess: (data) => setNewRescueKey(data.rescue_key) },
              );
            }}
          >
            <hr className="d-entry-hairline" />
            {rescueAttempts && (
              <p className="d-entry-note">
                {`Van ${rescueAttempts.used} de ${rescueAttempts.max_attempts} intentos`}
              </p>
            )}
            <div className="d-field">
              <label className="d-field-label" htmlFor="local-rescue-key">
                Clave de rescate
              </label>
              <input
                className="d-input d-input-lg"
                id="local-rescue-key"
                value={rescueKeyInput}
                onChange={(event) => setRescueKeyInput(event.target.value)}
              />
              {rescue.error != null && rescueErrorField(rescue.error) === "key" && (
                <p className="d-field-error" role="alert">
                  {rescueErrorMessage(rescue.error)}
                </p>
              )}
            </div>
            <div className="d-field">
              <label className="d-field-label" htmlFor="local-rescue-password">
                Contraseña nueva
              </label>
              <input
                className="d-input d-input-lg"
                id="local-rescue-password"
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
              {rescue.error != null &&
                rescueErrorField(rescue.error) === "password" && (
                  <p className="d-field-error" role="alert">
                    {rescueErrorMessage(rescue.error)}
                  </p>
                )}
            </div>
            <button
              type="submit"
              className="d-btn d-btn-primary d-btn-lg d-btn-block"
              disabled={rescue.isPending}
            >
              {rescue.isPending ? "Guardando..." : "Usar clave de rescate"}
            </button>
          </form>
        )}

        {/* The real dead end (S6): with neither the password nor the rescue key
            there is no way in, and Datara does not invent an email recovery. */}
        <hr className="d-entry-hairline" />
        <h2 className="d-entry-title d-entry-title--sm d-entry-center">
          Si perdiste las dos, no hay entrada
        </h2>
        <p className="d-entry-lede d-entry-center">
          La contraseña abre el perfil y la clave de rescate es la única copia de
          emergencia. Datara no guarda una versión legible de ninguna de las dos,
          así que no puede generar una nueva.
        </p>
        <p className="d-entry-note">{COPY.FIRST_RUN.DEAD_END}</p>

        {/* The destructive way out (S1/S2): it never removes anything by itself
            (S2), and the note below states what it does NOT touch. */}
        {!showReset && (
          <button
            type="button"
            className="d-btn d-btn-danger d-btn-lg d-btn-block"
            onClick={() => setShowReset(true)}
          >
            {COPY.FIRST_RUN.START_OVER_BUTTON}
          </button>
        )}

        <p className="d-entry-foot">
          Empezar de cero borra el perfil y todo lo que subiste. No hay vuelta
          atrás: es una salida, no un reinicio.
        </p>

        {showReset && (
          <section role="alertdialog" aria-labelledby="local-reset-title">
            <h2 id="local-reset-title" className="d-entry-title d-entry-title--sm">
              {COPY.FIRST_RUN.RESET_TITLE}
            </h2>
            <p className="d-alert d-alert-error" role="alert">
              {COPY.FIRST_RUN.RESET_WARNING}
            </p>
            <div className="d-field">
              <label className="d-field-label" htmlFor="local-reset-confirm">
                {COPY.FIRST_RUN.RESET_CONFIRM_LABEL}
              </label>
              <input
                className="d-input d-input-lg"
                id="local-reset-confirm"
                value={resetConfirm}
                onChange={(event) => setResetConfirm(event.target.value)}
                placeholder={COPY.FIRST_RUN.RESET_CONFIRM_PLACEHOLDER}
              />
              {reset.error != null && (
                <p className="d-field-error" role="alert">
                  {resetErrorMessage(reset.error)}
                </p>
              )}
            </div>
            <div style={stackStyle}>
              <button
                type="button"
                className="d-btn d-btn-secondary d-btn-lg d-btn-block"
                onClick={() => {
                  setShowReset(false);
                  setResetConfirm("");
                }}
              >
                {COPY.FIRST_RUN.RESET_CANCEL}
              </button>
              <button
                type="button"
                className="d-btn d-btn-danger d-btn-lg d-btn-block"
                disabled={
                  resetConfirm !== COPY.FIRST_RUN.RESET_CONFIRM_WORD ||
                  reset.isPending
                }
                onClick={() =>
                  reset.mutate(
                    { confirmation: resetConfirm },
                    {
                      onSuccess: () => {
                        setShowReset(false);
                        setResetConfirm("");
                      },
                    },
                  )
                }
              >
                {reset.isPending
                  ? COPY.FIRST_RUN.RESET_PENDING
                  : COPY.FIRST_RUN.RESET_CONFIRM}
              </button>
            </div>
          </section>
        )}
      </Door>
    );
  }

  if (status.data?.exists) {
    if (profile.isError) {
      return (
        <Door>
          <div className="d-seal d-seal--error">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5M12 16.5v.5" />
            </svg>
          </div>
          <p className="d-entry-eyebrow">Perfil ya creado</p>
          <h1 className="d-entry-title">Ya hay un perfil en este equipo</h1>
          <p className="d-entry-lede">
            No se pudo abrir el perfil automáticamente. Datara no crea un segundo
            perfil en el mismo equipo: vuelve a intentarlo.
          </p>
          <p className="d-field-error" role="alert">
            {localProfileErrorMessage(profile.error)}
          </p>
          <div style={stackStyle}>
            <button
              type="button"
              className="d-btn d-btn-primary d-btn-lg d-btn-block"
              onClick={() => profile.mutate({}, { onSuccess: goToApp })}
              disabled={profile.isPending}
            >
              Vuelve a intentarlo
            </button>
          </div>
        </Door>
      );
    }
    return (
      <Door>
        <h1 className="d-entry-title">Datara</h1>
        <p className="d-entry-lede" role="status">
          Abriendo tu perfil...
        </p>
      </Door>
    );
  }

  // A 422 is the server rejecting the submitted name; anything else — a 500, or
  // a race where another surface already created the profile — is not the
  // name's fault and must not be pinned on that field.
  const nameFieldRejected =
    profile.error instanceof ApiError && profile.error.status === 422;
  const nameFieldError = profile.error != null && nameFieldRejected;
  const formLevelError = profile.error != null && !nameFieldRejected;

  return (
    <Door>
      <p className="d-entry-eyebrow">Te damos la bienvenida</p>
      <h1 className="d-entry-title">Crea tu perfil</h1>
      <p className="d-entry-lede">
        Datara analiza tus archivos <strong>en este equipo</strong>. No hay
        cuenta, no hay servidor: lo que subas se queda en tu disco.
      </p>
      {status.data?.hosted_accounts && (
        <p className="d-entry-note" role="note">
          Este equipo también tiene cuentas con correo, pero en modo local no se
          usan: el perfil local es la puerta de entrada.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          profile.mutate({ name }, { onSuccess: goToApp });
        }}
      >
        <div className="d-field">
          <label className="d-field-label" htmlFor="local-profile-name">
            Nombre
          </label>
          <input
            className="d-input d-input-lg"
            id="local-profile-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Tu nombre"
            aria-invalid={nameFieldError ? "true" : undefined}
            aria-describedby={
              nameFieldError ? "local-profile-name-error" : undefined
            }
          />
          {nameFieldError && (
            <p
              className="d-field-error"
              id="local-profile-name-error"
              role="alert"
            >
              {localProfileErrorMessage(profile.error)}
            </p>
          )}
        </div>
        {formLevelError && (
          <p className="d-alert d-alert-error" role="alert">
            {localProfileErrorMessage(profile.error)}
          </p>
        )}
        <button
          type="submit"
          className="d-btn d-btn-primary d-btn-lg d-btn-block"
          disabled={profile.isPending}
        >
          {profile.isPending ? "Creando..." : "Crear perfil"}
        </button>
      </form>

      <hr className="d-entry-hairline" />

      <ul className="d-entry-steps">
        <li aria-current="step">
          <span className="d-entry-step-num">1</span> Perfil
        </li>
        <li className="d-entry-step-sep" aria-hidden="true" />
        <li>
          <span className="d-entry-step-num">2</span> Carpeta de datos
        </li>
        <li className="d-entry-step-sep" aria-hidden="true" />
        <li>
          <span className="d-entry-step-num">3</span> Proveedor
        </li>
      </ul>
    </Door>
  );
}
