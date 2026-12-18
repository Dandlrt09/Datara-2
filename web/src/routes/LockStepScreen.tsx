import { useState, type FormEvent } from "react";
import {
  LOCAL_PASSWORD_MIN_LENGTH,
  useDeclineLockStep,
  useLocalProfileLock,
} from "../queries/useAuth";

export interface LockStepScreenProps {
  /** Called once the step is answered (the lock is on, or the analyst chose
   * "ahora no"). The gate that renders this screen releases on it, so the app
   * continues even before the status query refetches. */
  onAnswered?: () => void;
}

/** The one-time rescue key well: geometry and the mono face that no `.d-*`
 * class owns, so the values stay token-valued and colourless (S5). */
const keyWellStyle = {
  margin: "0 0 12px",
  padding: 12,
  borderRadius: 8,
  background: "var(--d-surface-sunken)",
  border: "1px solid var(--d-border-subtle)",
  fontFamily: "var(--d-font-mono)",
  overflowWrap: "anywhere",
  whiteSpace: "pre-wrap",
} as const;

/** The shown-once warning: the board's warning family drawn as a box no `.d-*`
 * class owns, so the values stay token-valued and colourless (S5/S6). */
const warningStyle = {
  display: "flex",
  gap: 10,
  margin: "12px 0 20px",
  padding: "10px 12px",
  borderRadius: 8,
  background: "var(--d-warning-surface)",
  border: "1px solid var(--d-warning)",
  color: "var(--d-warning-text)",
  fontSize: 13,
  lineHeight: "20px",
} as const;

/**
 * The optional lock step on the onboarding path (F1 / T3, S3, D1).
 *
 * The block is real but was undiscoverable in Perfil, so this screen puts it on
 * the path: after the local profile is created and before the API-key setup, it
 * explains what the lock protects and offers it. The lock itself stays optional
 * (D4): the analyst who does not want it must say "ahora no" explicitly, and
 * that answer is persisted so the step does not come back.
 *
 * Turning the lock on answers the step by returning the one-time rescue key,
 * exactly like the Perfil section does: the raw key is shown once and kept
 * nowhere in the app. The screen waits for "Continuar" so the key cannot be
 * hidden before the analyst can keep it.
 *
 * This is the system's interstitial (`.d-wall*`, S5): the mandatory step that
 * cannot be skipped is exactly what that wall was drawn for. The wings that
 * board 08 gives the locked-profile rescue flow (`FirstRunScreen`) do not belong
 * here: this profile is not locked yet, so the only failure it can show is the
 * client-side mismatch between the password and its confirmation.
 */
export default function LockStepScreen({ onAnswered }: LockStepScreenProps) {
  const lock = useLocalProfileLock();
  const decline = useDeclineLockStep();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [rescueKey, setRescueKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // The key is revealed once: replace the form and keep it on screen until the
  // analyst has copied it. Nothing here persists it.
  if (rescueKey !== null) {
    return (
      <main className="d-wall">
        <div className="d-wall-panel">
          <div className="d-wall-seal" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width={20}
              height={20}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
            >
              <circle cx="8" cy="15" r="4" />
              <path d="M11 12 20 3M17 3h3v3" />
            </svg>
          </div>
          <p className="d-entry-eyebrow">Paso 3 de 3</p>
          <h1 className="d-wall-title">Guarda tu clave de rescate</h1>
          <p className="d-wall-body">
            Esta clave se muestra una sola vez. Si olvidas la contraseña, es la
            única forma de volver a entrar.
          </p>
          <pre style={keyWellStyle}>
            <code>{rescueKey}</code>
          </pre>
          <p role="alert" style={warningStyle}>
            Guárdala en un lugar seguro. No se vuelve a mostrar. Guárdala fuera
            de este equipo: en un gestor de contraseñas o en papel. En el mismo
            disco no te salva de nada.
          </p>
          <div className="d-wall-actions">
            <button
              type="button"
              className="d-btn d-btn-secondary d-wall-btn"
              onClick={() => {
                if (navigator.clipboard) {
                  void navigator.clipboard.writeText(rescueKey);
                }
                setCopied(true);
              }}
            >
              {copied ? "Copiada" : "Copiar"}
            </button>
            <button
              type="button"
              className="d-btn d-btn-primary d-wall-btn"
              onClick={() => onAnswered?.()}
            >
              Continuar
            </button>
          </div>
        </div>
      </main>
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

  const handleDecline = () => {
    setError(null);
    decline.mutate(undefined, {
      onSuccess: () => onAnswered?.(),
      onError: () =>
        setError("No se pudo guardar tu elección. Vuelve a intentarlo."),
    });
  };

  return (
    <main className="d-wall">
      <div className="d-wall-panel">
        <div className="d-wall-seal" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width={20}
            height={20}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
          >
            <rect x="4" y="10" width="16" height="10" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
        </div>
        <p className="d-entry-eyebrow">Paso 3 de 3</p>
        <h1 className="d-wall-title">Protege tu perfil</h1>
        <p className="d-wall-body">
          Si activas el bloqueo, Datara te va a pedir una contraseña cada vez que
          abras la app en este equipo. Sirve para que nadie más entre a tu perfil
          sin permiso.
        </p>
        <p className="d-wall-body">
          El bloqueo es opcional. Si no lo quieres ahora, elige «Ahora no».
        </p>
        <form onSubmit={handleSubmit}>
          <div className="d-field">
            <label className="d-field-label" htmlFor="lock-step-password">
              Contraseña
            </label>
            <input
              className="d-input d-input-lg"
              id="lock-step-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="d-field">
            <label className="d-field-label" htmlFor="lock-step-confirm">
              Repite la contraseña
            </label>
            <input
              className="d-input d-input-lg"
              id="lock-step-confirm"
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </div>
          <div className="d-wall-actions">
            <button
              type="submit"
              className="d-btn d-btn-primary d-wall-btn"
              disabled={lock.isPending}
            >
              {lock.isPending ? "Activando..." : "Activar el bloqueo"}
            </button>
            <button
              type="button"
              className="d-btn d-btn-ghost d-wall-btn"
              onClick={handleDecline}
              disabled={decline.isPending}
            >
              {decline.isPending ? "Guardando..." : "Ahora no"}
            </button>
          </div>
          {error && (
            <p role="alert" className="d-wall-error">
              {error}
            </p>
          )}
        </form>
        <p className="d-wall-foot">
          La contraseña no sale de este equipo. Si la olvidas, la clave de
          rescate es la única entrada.
        </p>
      </div>
    </main>
  );
}
