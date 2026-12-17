import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import {
  LOCAL_PASSWORD_MIN_LENGTH,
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

/** Turn a failed rescue into the line the analyst reads (T4/D4). The 422 is the
 * new password being shorter than the backend allows. */
function rescueErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // The rescue POST is a state-changing call too, so it meets both 403s.
    if (error.status === 403) return forbiddenMessage(error);
    if (error.status === 401) return "La clave de rescate no es correcta.";
    if (error.status === 422) {
      return `La contraseña nueva debe tener al menos ${LOCAL_PASSWORD_MIN_LENGTH} caracteres.`;
    }
    if (error.status === 404) {
      return "Todavía no hay un perfil local en esta instalación.";
    }
  }
  return "No se pudo usar la clave de rescate. Vuelve a intentarlo.";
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
      <div style={{ maxWidth: 400, margin: "80px auto", padding: 24 }}>
        <h1>Guarda tu clave nueva</h1>
        <p role="alert" style={{ color: "#b26a00" }}>
          Guarda esta clave nueva: no se vuelve a mostrar.
        </p>
        <pre
          style={{
            fontFamily: "monospace",
            background: "#f5f5f5",
            padding: 12,
            borderRadius: 6,
            overflowWrap: "anywhere",
            whiteSpace: "pre-wrap",
          }}
        >
          <code>{newRescueKey}</code>
        </pre>
        <button
          type="button"
          onClick={() => {
            void (async () => {
              setNewRescueKey(null);
              // The rescue answers only the rotated key; the session itself is
              // already open, so re-read who we are before AppShell gates us.
              await me.refetch();
              goToApp();
            })();
          }}
          style={{ width: "100%", padding: 10 }}
        >
          Continuar
        </button>
      </div>
    );
  }

  if (me.isLoading || me.data) return <Loading />;
  // Do not render an empty shell while the profile probe is in flight.
  if (status.isLoading) return <Loading />;

  // Locked profile (T4/D4): ask for the password instead of opening it, and
  // offer the rescue key as the way back in. There is no other path: losing
  // both the password and the key means starting over (stated below).
  if (status.data?.exists && status.data.locked) {
    return (
      <div style={{ maxWidth: 400, margin: "80px auto", padding: 24 }}>
        <h1>Abre tu perfil</h1>
        <p>Este perfil está protegido con una contraseña.</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            open.mutate({ password }, { onSuccess: goToApp });
          }}
        >
          <div style={{ marginBottom: 16 }}>
            <label
              htmlFor="local-open-password"
              style={{ display: "block", marginBottom: 4 }}
            >
              Contraseña
            </label>
            <input
              id="local-open-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              style={{ width: "100%", padding: 8 }}
            />
          </div>
          {open.error != null && (
            <p role="alert" style={{ color: "red" }}>
              {openErrorMessage(open.error)}
            </p>
          )}
          <button
            type="submit"
            disabled={open.isPending}
            style={{ width: "100%", padding: 10 }}
          >
            {open.isPending ? "Abriendo..." : "Abrir"}
          </button>
        </form>

        {!showRescue && (
          <button
            type="button"
            onClick={() => setShowRescue(true)}
            style={{ marginTop: 12, background: "none", border: "none", padding: 0, color: "#0066cc", cursor: "pointer" }}
          >
            Usar la clave de rescate
          </button>
        )}

        {showRescue && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              rescue.mutate(
                { rescue_key: rescueKeyInput, new_password: newPassword },
                { onSuccess: (data) => setNewRescueKey(data.rescue_key) },
              );
            }}
            style={{ marginTop: 16, borderTop: "1px solid #e0e0e0", paddingTop: 16 }}
          >
            <div style={{ marginBottom: 12 }}>
              <label
                htmlFor="local-rescue-key"
                style={{ display: "block", marginBottom: 4 }}
              >
                Clave de rescate
              </label>
              <input
                id="local-rescue-key"
                value={rescueKeyInput}
                onChange={(event) => setRescueKeyInput(event.target.value)}
                style={{ width: "100%", padding: 8 }}
              />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label
                htmlFor="local-rescue-password"
                style={{ display: "block", marginBottom: 4 }}
              >
                Contraseña nueva
              </label>
              <input
                id="local-rescue-password"
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                style={{ width: "100%", padding: 8 }}
              />
            </div>
            {rescue.error != null && (
              <p role="alert" style={{ color: "red" }}>
                {rescueErrorMessage(rescue.error)}
              </p>
            )}
            <button
              type="submit"
              disabled={rescue.isPending}
              style={{ width: "100%", padding: 10 }}
            >
              {rescue.isPending ? "Guardando..." : "Usar clave de rescate"}
            </button>
          </form>
        )}

        <p style={{ color: "#888", fontSize: "0.9em", marginTop: 20 }}>
          {COPY.FIRST_RUN.DEAD_END}
        </p>

        {/* The real way out (S1): the copy above now names this button instead
            of promising "empezar de cero" with no way to do it. It stays on
            the locked branch, and it never removes anything by itself (S2). */}
        {!showReset && (
          <button
            type="button"
            onClick={() => setShowReset(true)}
            style={{ marginTop: 12, background: "none", border: "none", padding: 0, color: "#0066cc", cursor: "pointer" }}
          >
            {COPY.FIRST_RUN.START_OVER_BUTTON}
          </button>
        )}

        {showReset && (
          <section
            role="alertdialog"
            aria-labelledby="local-reset-title"
            style={{ marginTop: 16, borderTop: "1px solid #e0e0e0", paddingTop: 16 }}
          >
            <h2 id="local-reset-title">{COPY.FIRST_RUN.RESET_TITLE}</h2>
            <p role="alert" style={{ color: "#b26a00" }}>
              {COPY.FIRST_RUN.RESET_WARNING}
            </p>
            <div style={{ marginTop: 12, marginBottom: 16 }}>
              <label
                htmlFor="local-reset-confirm"
                style={{ display: "block", marginBottom: 4 }}
              >
                {COPY.FIRST_RUN.RESET_CONFIRM_LABEL}
              </label>
              <input
                id="local-reset-confirm"
                value={resetConfirm}
                onChange={(event) => setResetConfirm(event.target.value)}
                placeholder={COPY.FIRST_RUN.RESET_CONFIRM_PLACEHOLDER}
                style={{ width: "100%", padding: 8 }}
              />
            </div>
            {reset.error != null && (
              <p role="alert" style={{ color: "red" }}>
                {resetErrorMessage(reset.error)}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                setShowReset(false);
                setResetConfirm("");
              }}
              style={{ padding: 10, marginRight: 8 }}
            >
              {COPY.FIRST_RUN.RESET_CANCEL}
            </button>
            <button
              type="button"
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
              style={{ padding: 10 }}
            >
              {reset.isPending
                ? COPY.FIRST_RUN.RESET_PENDING
                : COPY.FIRST_RUN.RESET_CONFIRM}
            </button>
          </section>
        )}
      </div>
    );
  }

  if (status.data?.exists) {
    if (profile.isError) {
      return (
        <div style={{ maxWidth: 400, margin: "80px auto", padding: 24 }}>
          <h1>Crea tu perfil</h1>
          <p role="alert" style={{ color: "red" }}>
            {localProfileErrorMessage(profile.error)}
          </p>
          <button
            type="button"
            onClick={() => profile.mutate({}, { onSuccess: goToApp })}
            disabled={profile.isPending}
            style={{ padding: 10 }}
          >
            Vuelve a intentarlo
          </button>
        </div>
      );
    }
    return (
      <div style={{ maxWidth: 400, margin: "80px auto", padding: 24 }}>
        <h1>Datara</h1>
        <p role="status">Abriendo tu perfil...</p>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 400, margin: "80px auto", padding: 24 }}>
      <h1>Crea tu perfil</h1>
      <p>Así es como Datara te va a llamar en este equipo.</p>
      {status.data?.hosted_accounts && (
        <p role="note" style={{ color: "#9AA0AA", fontSize: "0.9em" }}>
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
        <div style={{ marginBottom: 16 }}>
          <label
            htmlFor="local-profile-name"
            style={{ display: "block", marginBottom: 4 }}
          >
            Nombre
          </label>
          <input
            id="local-profile-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Tu nombre"
            style={{ width: "100%", padding: 8 }}
          />
        </div>
        {profile.error != null && (
          <p role="alert" style={{ color: "red" }}>
            {localProfileErrorMessage(profile.error)}
          </p>
        )}
        <button
          type="submit"
          disabled={profile.isPending}
          style={{ width: "100%", padding: 10 }}
        >
          {profile.isPending ? "Creando..." : "Crear perfil"}
        </button>
      </form>
    </div>
  );
}
