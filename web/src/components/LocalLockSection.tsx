import { useRef, useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import {
  LOCAL_PASSWORD_MIN_LENGTH,
  useLocalProfileLock,
  useLocalProfileRotateRescue,
  useLocalProfileStatus,
  type RescueAttemptDetail,
} from "../queries/useAuth";
import { RescueKeyReveal } from "./RescueKeyReveal";
import { palette, radius, text } from "../design/tokens";

/* Dark Cockpit (T7b.2 / S3). The lock section is no longer a page of text: it
 * reports the state, reaches the change-password flow and can mint a fresh
 * rescue key for the legitimate owner. The copies here are the subset of the
 * profile shell's own token-valued styles the section grew up with. */

const cardStyle = {
  background: palette.surface,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
  padding: 24,
  marginBottom: 16,
} as const;

const sectionTitleStyle = {
  margin: "0 0 8px",
  ...text.h2,
  color: palette.ink,
} as const;

const rowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
} as const;

const rowLabelStyle = {
  color: palette.ink,
  display: "block",
} as const;

const rowSublabelStyle = {
  color: palette.inkDim,
  fontSize: "0.85em",
} as const;

const secondaryButtonStyle = {
  padding: "6px 12px",
  fontSize: 13,
  borderRadius: 6,
  border: `1px solid ${palette.borderSubtle}`,
  background: palette.surfaceRaised,
  color: palette.ink,
  cursor: "pointer",
  flexShrink: 0,
} as const;

const ghostButtonStyle = {
  ...secondaryButtonStyle,
  background: "none",
  borderColor: "transparent",
  color: palette.inkDim,
} as const;

const tagStyle = {
  flexShrink: 0,
  fontSize: 11,
  lineHeight: "16px",
  padding: "1px 8px",
  borderRadius: radius.pill,
  color: palette.inkDim,
  background: palette.surfaceRaised,
  border: `1px solid ${palette.borderSubtle}`,
} as const;

const helpStyle = {
  display: "block",
  margin: "2px 0 0",
  fontSize: 12,
  lineHeight: "18px",
  color: palette.inkDim,
} as const;

const inputStyle = {
  width: "100%",
  padding: 8,
  boxSizing: "border-box",
  background: palette.surfaceSunken,
  color: palette.ink,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
} as const;

const noticeStyle = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  background: palette.infoSurface,
  border: `1px solid ${palette.infoSurface}`,
  borderLeft: `2px solid ${palette.info}`,
  borderRadius: radius.card,
  padding: "12px 14px",
  margin: "16px 0 0",
} as const;

const noticeTitleStyle = {
  margin: "0 0 2px",
  ...text.bodySm,
  fontWeight: 500,
  color: palette.ink,
} as const;

const noticeDetailStyle = {
  margin: 0,
  ...text.bodySm,
  color: palette.inkDim,
} as const;

const warnStyle = {
  margin: "0 0 12px",
  fontSize: 13,
  lineHeight: "20px",
  color: palette.warning,
} as const;

const actionRowStyle = { display: "flex", alignItems: "center", gap: 12 } as const;

/** What is left after a refused rotation (S3), as a sentence. The number is the
 * server's `attempts_remaining`; nothing is counted on this side. */
function remainingAttemptsLine(remaining: number): string {
  if (remaining <= 0) return "No te quedan intentos.";
  if (remaining === 1) return "Te queda 1 intento.";
  return `Te quedan ${remaining} intentos.`;
}

/** The counter a refused rotation carries (S3). A wrong password answers 401
 * with the `detail` as an object instead of a sentence, so the inline line can
 * say the server's message and what is left; anything else has no counter. */
function rotationAttemptsDetail(error: unknown): RescueAttemptDetail | null {
  if (!(error instanceof ApiError)) return null;
  const detail = (error.body as { detail?: unknown } | undefined)?.detail;
  if (typeof detail !== "object" || detail === null) return null;
  const counter = detail as Partial<RescueAttemptDetail>;
  if (
    typeof counter.message !== "string" ||
    typeof counter.attempts_remaining !== "number"
  ) {
    return null;
  }
  return counter as RescueAttemptDetail;
}

/** Turn a failed rotation into the line the analyst reads (S3).
 *
 * A wrong password (401) carries the server's own message plus how many
 * attempts are left; the brake (429) means the window is full and the analyst
 * must wait, with no promise that it lifts by itself; the 404 is a session
 * that is not the local profile. The counter is never derived here. */
function rotationErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      const detail = rotationAttemptsDetail(error);
      if (detail) {
        return `${detail.message} ${remainingAttemptsLine(
          detail.attempts_remaining,
        )}`;
      }
      return "La contraseña actual no es correcta.";
    }
    if (error.status === 429) {
      return "Hiciste demasiados intentos. Espera antes de volver a intentarlo.";
    }
    if (error.status === 403) {
      return "Datara no está en modo local. Abre la app en modo local y vuelve a intentarlo.";
    }
    if (error.status === 404) {
      return "Todavía no hay un perfil local en esta instalación.";
    }
  }
  return "No se pudo generar la clave nueva. Vuelve a intentarlo.";
}

/**
 * The inline rotation form (S2 / S3). It owns its own request so the parent
 * reveal state stays a single string; the hook is only mounted while the form
 * is open, so the locked section itself does not depend on the rotation route.
 */
function RotateRescueForm({
  onRevealed,
}: {
  onRevealed: (rescueKey: string) => void;
}) {
  const rotate = useLocalProfileRotateRescue();
  const [password, setPassword] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    // A stray Enter on an empty field must not spend one of the five shared
    // server attempts. An all-whitespace value is the same stray keystroke, so
    // the request never leaves the page and the analyst stays on the field;
    // the line under the input says why nothing happened.
    if (password.trim().length === 0) {
      setValidationError(
        "Escribe tu contraseña actual. No puede quedar vacía ni con solo espacios.",
      );
      passwordRef.current?.focus();
      return;
    }
    setValidationError(null);
    rotate.mutate(
      { password },
      { onSuccess: (data) => onRevealed(data.rescue_key) },
    );
  };

  return (
    <form onSubmit={handleSubmit} style={{ marginTop: 16 }}>
      <p style={warnStyle}>
        Al generar una clave nueva, la clave actual deja de funcionar: la nueva
        es la única llave de emergencia. Guárdala en cuanto aparezca.
      </p>
      <div style={{ marginBottom: 12 }}>
        <label
          htmlFor="local-rotate-password"
          style={{ display: "block", marginBottom: 4 }}
        >
          Contraseña actual
        </label>
        <input
          id="local-rotate-password"
          type="password"
          ref={passwordRef}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (validationError !== null) setValidationError(null);
          }}
          style={inputStyle}
        />
        <p style={helpStyle}>
          Es la contraseña que abres cada vez que entras a Datara.
        </p>
        {validationError !== null && (
          <p
            role="alert"
            style={{ color: palette.errorText, margin: "4px 0 0", fontSize: 12 }}
          >
            {validationError}
          </p>
        )}
      </div>
      {rotate.error != null && (
        <p role="alert" style={{ color: palette.errorText, margin: "0 0 12px" }}>
          {rotationErrorMessage(rotate.error)}
        </p>
      )}
      <button
        type="submit"
        disabled={rotate.isPending}
        style={{ ...secondaryButtonStyle, padding: "8px 14px" }}
      >
        {rotate.isPending ? "Generando..." : "Generar clave nueva"}
      </button>
    </form>
  );
}

/**
 * The mandatory local lock (F1 / T4, D4; S3).
 *
 * There is deliberately NO "turn the lock off" path: D4 grants the one-time
 * rescue key as the way back, not a removal. A locked profile shows its state,
 * reaches the existing change-password dialog and can mint a fresh rescue key
 * with the current password (S2). An unlocked profile -- the legacy state the
 * mandatory lock left behind -- still gets the activation form.
 *
 * The rescue key lives only in this component's state, never in a store: the
 * backend keeps only its hash, so this is the single chance to copy it.
 */
export function LocalLockSection({
  onChangePassword,
  onCancel,
}: {
  /** Opens the existing `ChangePasswordDialog` (S3). */
  onChangePassword: () => void;
  /** Leaves the section; only the unlocked activation form uses it. */
  onCancel: () => void;
}) {
  const status = useLocalProfileStatus();
  const lock = useLocalProfileLock();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [rescueKey, setRescueKey] = useState<string | null>(null);
  const [showRotate, setShowRotate] = useState(false);

  // The key is revealed once: replace the section and keep it on screen until
  // the analyst has copied it (nothing here persists it).
  if (rescueKey !== null) {
    return (
      <section style={cardStyle}>
        <h2 style={sectionTitleStyle}>Guarda tu clave de rescate</h2>
        <p style={{ ...rowSublabelStyle, marginTop: 0 }}>
          Esta clave se muestra una sola vez. Si olvidas la contraseña, es la
          única forma de volver a entrar.
        </p>
        <p role="alert" style={warnStyle}>
          Guárdala en un lugar seguro. No se vuelve a mostrar.
        </p>
        <RescueKeyReveal
          rescueKey={rescueKey}
          onContinue={() => {
            setRescueKey(null);
            setShowRotate(false);
          }}
        />
      </section>
    );
  }

  if (status.isLoading) return null;

  if (status.data?.locked) {
    return (
      <section style={cardStyle}>
        <h2 style={sectionTitleStyle}>Bloqueo del perfil</h2>
        <div style={rowStyle}>
          <div>
            <span style={rowLabelStyle}>Estado</span>
            <span style={rowSublabelStyle}>
              Tu perfil está bloqueado con una contraseña.
            </span>
          </div>
          <span style={tagStyle}>Bloqueado</span>
        </div>

        <p style={{ ...helpStyle, marginTop: 12 }}>
          Datara te la pide cada vez que abres el perfil en este equipo. Y no
          hay un interruptor para apagarlo: mientras exista la contraseña,
          sigue pidiéndola.
        </p>

        <div style={{ ...actionRowStyle, marginTop: 16, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={onChangePassword}
            style={{ ...secondaryButtonStyle, padding: "8px 14px" }}
          >
            Cambiar contraseña
          </button>
          {!showRotate && (
            <button
              type="button"
              onClick={() => setShowRotate(true)}
              style={{ ...secondaryButtonStyle, padding: "8px 14px" }}
            >
              Generar una clave nueva
            </button>
          )}
        </div>

        {showRotate && <RotateRescueForm onRevealed={setRescueKey} />}
      </section>
    );
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password.length < LOCAL_PASSWORD_MIN_LENGTH) {
      setError(
        `La contraseña debe tener al menos ${LOCAL_PASSWORD_MIN_LENGTH} caracteres.`,
      );
      return;
    }
    if (password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    lock.mutate(
      { password },
      {
        onSuccess: (data) => setRescueKey(data.rescue_key),
        onError: () =>
          setError("No se pudo activar el bloqueo. Vuelve a intentarlo."),
      },
    );
  };

  return (
    <section style={cardStyle}>
      <h2 style={sectionTitleStyle}>Bloqueo del perfil</h2>
      <p style={{ ...rowSublabelStyle, marginTop: 0 }}>
        Protege tu perfil con una contraseña. Cada vez que abras Datara en este
        equipo, te la vamos a pedir.
      </p>

      <div style={{ ...rowStyle, marginTop: 20 }}>
        <div>
          <span style={rowLabelStyle}>Estado</span>
          <span style={rowSublabelStyle}>
            Cualquiera que abra Datara en este equipo entra directo a tu perfil.
          </span>
        </div>
        <span style={tagStyle}>Sin bloqueo</span>
      </div>

      <form onSubmit={handleSubmit} style={{ marginTop: 16 }}>
        <div style={{ marginBottom: 12 }}>
          <label
            htmlFor="local-lock-password"
            style={{ display: "block", marginBottom: 4 }}
          >
            Contraseña
          </label>
          <input
            id="local-lock-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            style={inputStyle}
          />
          <p style={helpStyle}>
            Al menos {LOCAL_PASSWORD_MIN_LENGTH} caracteres. Mezclar mayúsculas,
            números y algún símbolo la vuelve más difícil de adivinar.
          </p>
        </div>
        <div style={{ marginBottom: 12 }}>
          <label
            htmlFor="local-lock-confirm"
            style={{ display: "block", marginBottom: 4 }}
          >
            Repite la contraseña
          </label>
          <input
            id="local-lock-confirm"
            type="password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            style={inputStyle}
          />
          <p style={helpStyle}>Si las dos no coinciden, no se guarda nada.</p>
        </div>
        {error && (
          <p role="alert" style={{ color: palette.errorText, margin: "0 0 12px" }}>
            {error}
          </p>
        )}
        <div style={actionRowStyle}>
          <button
            type="submit"
            disabled={lock.isPending}
            style={{ ...secondaryButtonStyle, padding: "8px 14px" }}
          >
            {lock.isPending ? "Activando..." : "Activar bloqueo"}
          </button>
          <button type="button" onClick={onCancel} style={ghostButtonStyle}>
            Ahora no
          </button>
        </div>
      </form>

      <div role="note" style={noticeStyle}>
        <p style={noticeTitleStyle}>
          El bloqueo no tiene un interruptor para apagarlo
        </p>
        <p style={noticeDetailStyle}>
          La contraseña y el bloqueo son el mismo dato: mientras exista la
          contraseña, Datara la pide al abrir. No hay un camino para
          desactivarlo sin más.
        </p>
      </div>
    </section>
  );
}
