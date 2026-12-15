import { useCallback, useId, useRef, useState, type FormEvent } from "react";
import { useFocusTrap } from "./WizardOverlay/useFocusTrap";
import { useRequestAccountDeletion } from "../queries/useAuth";
import { ApiError } from "../lib/api";
import { palette, text } from "../design/tokens";

/** Word the user has to type to confirm (S2). Exported so the dialog and its
 * tests share one copy. */
export const DELETE_CONFIRMATION_WORD = "ELIMINAR";

/** Notice the login screen shows after a deletion request (S5). Exported so the
 * screen that renders it and the tests that assert it share one copy. */
export const DELETION_SCHEDULED_NOTICE =
  "Tu cuenta se eliminará en 7 días. Inicia sesión para cancelar el borrado.";

/** Map a failed request to the copy the user reads inside the dialog (S2/S9). */
function deleteAccountErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "La contraseña no es correcta.";
    if (error.status === 422) {
      return `Escribe ${DELETE_CONFIRMATION_WORD} para confirmar.`;
    }
  }
  return "No se pudo programar el borrado. Vuelve a intentarlo.";
}

export interface DeleteAccountDialogProps {
  /** Whether the dialog is visible. When false, nothing is rendered. */
  open: boolean;
  /** Called after the request succeeds; the parent closes and redirects. */
  onSuccess: () => void;
  /** Called when the user cancels or presses Escape. */
  onCancel: () => void;
}

const labelStyle = {
  display: "block",
  marginBottom: 6,
  ...text.bodySm,
  color: palette.inkDim,
} as const;

const warningStyle = {
  margin: "0 0 16px",
  ...text.bodySm,
  color: palette.errorText,
} as const;

/**
 * Accessible modal that schedules the account deletion after the grace period.
 *
 * Two independent gates (S2): the confirmation word and the current password.
 * The server checks the password first, so a wrong password is always a 401
 * regardless of the word (S9). Default focus lands on Cancel so Enter never
 * submits by accident, and both actions lock while the request is in flight.
 *
 * T7b.6 repaints it on the shared `.d-dialog*` / `.d-input` / `.d-btn*` Dark
 * Cockpit classes (the same chrome `ConfirmDialog` uses) and states the real
 * waiting copy: once scheduled the profile stops opening, so the deletion is
 * cancelled from the screen shown at start, never from this profile.
 */
export function DeleteAccountDialog({ open, ...props }: DeleteAccountDialogProps) {
  if (!open) return null;
  return <DeleteAccountDialogContent {...props} />;
}

function DeleteAccountDialogContent({
  onSuccess,
  onCancel,
}: Omit<DeleteAccountDialogProps, "open">) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const confirmId = useId();
  const passwordId = useId();
  const [confirmation, setConfirmation] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const requestDeletion = useRequestAccountDeletion();
  const pending = requestDeletion.isPending;

  const handleEscape = useCallback(() => {
    if (!pending) onCancel();
  }, [pending, onCancel]);

  useFocusTrap(dialogRef, cancelRef, handleEscape);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setError(null);
    requestDeletion.mutate(
      { confirmation, current_password: password },
      {
        onSuccess: () => onSuccess(),
        onError: (err) => setError(deleteAccountErrorMessage(err)),
      },
    );
  };

  return (
    <div className="d-dialog-scrim">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="d-dialog"
        style={{ maxWidth: 460 }}
      >
        <h2 id={titleId} className="d-dialog-title">
          Eliminar cuenta
        </h2>
        <p className="d-dialog-message">
          Se borra en 7 días. Puedes cancelarlo antes de esa fecha. Una vez
          programado, el perfil deja de abrirse: la cancelación se hace desde la
          pantalla que aparece al iniciar.
        </p>
        <p style={warningStyle}>
          Se borrarán tus conversaciones, archivos y la configuración del modelo,
          incluida la API key guardada.
        </p>
        <form onSubmit={handleSubmit}>
          <label htmlFor={confirmId} style={labelStyle}>
            Escribe {DELETE_CONFIRMATION_WORD} para confirmar
          </label>
          <input
            id={confirmId}
            className="d-input"
            type="text"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            disabled={pending}
          />
          <label
            htmlFor={passwordId}
            style={{ ...labelStyle, marginTop: 12 }}
          >
            Contraseña actual
          </label>
          <input
            id={passwordId}
            className="d-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={pending}
          />
          {error && (
            <p role="alert" className="d-dialog-error" style={{ marginTop: 8 }}>
              {error}
            </p>
          )}
          <div className="d-dialog-actions" style={{ marginTop: 24 }}>
            <button
              ref={cancelRef}
              type="button"
              onClick={onCancel}
              disabled={pending}
              className="d-btn d-btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={pending}
              className="d-btn d-btn-danger-solid"
            >
              {pending ? "Eliminando…" : "Eliminar mi cuenta"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
