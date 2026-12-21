import { useCallback, useId, useRef, useState, type FormEvent } from "react";
import { useFocusTrap } from "./WizardOverlay/useFocusTrap";
import { useChangePassword } from "../queries/useAuth";
import { ApiError } from "../lib/api";

/**
 * Notice the profile screen shows once the password changed (S4). Exported so
 * the screen that renders it and the tests that assert it share one copy.
 */
export const PASSWORD_CHANGED_NOTICE =
  "Contraseña actualizada. Se cerró la sesión en los otros navegadores.";

/** Map a failed request to the copy the user reads inside the dialog (D3). */
function changePasswordErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "La contraseña actual no es correcta.";
    if (error.status === 422) {
      return "La contraseña nueva debe tener al menos 8 caracteres.";
    }
  }
  return "No se pudo cambiar la contraseña. Vuelve a intentarlo.";
}

export interface ChangePasswordDialogProps {
  /** Whether the dialog is visible. When false, nothing is rendered. */
  open: boolean;
  /** Called after the request succeeds; the parent closes the dialog. */
  onSuccess: () => void;
  /** Called when the user cancels or presses Escape. */
  onCancel: () => void;
}

/**
 * Accessible modal for changing the account password.
 *
 * Follows the repo's dialog pattern (D4): `useFocusTrap` for Escape, Tab wrap
 * and focus save/restore; default focus on Cancel so Enter never submits by
 * accident; both actions disabled while the request is in flight.
 *
 * The chrome comes from the shared `.d-dialog*` family (T7b.7c) — the same one
 * the deletion dialog uses — so this modal is not an island of the pre-cockpit
 * light shell inside an already repainted profile.
 */
export function ChangePasswordDialog({ open, ...props }: ChangePasswordDialogProps) {
  if (!open) return null;
  return <ChangePasswordDialogContent {...props} />;
}

function ChangePasswordDialogContent({
  onSuccess,
  onCancel,
}: Omit<ChangePasswordDialogProps, "open">) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const currentId = useId();
  const newId = useId();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const changePassword = useChangePassword();
  const pending = changePassword.isPending;

  // Escape and Cancel both close without sending, except while pending: the
  // actions are disabled then, so Escape must not close either.
  const handleEscape = useCallback(() => {
    if (!pending) onCancel();
  }, [pending, onCancel]);

  useFocusTrap(dialogRef, cancelRef, handleEscape);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setError(null);
    changePassword.mutate(
      { current_password: currentPassword, new_password: newPassword },
      {
        onSuccess: () => onSuccess(),
        onError: (err) => setError(changePasswordErrorMessage(err)),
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
        style={{ maxWidth: 420 }}
      >
        <h2 id={titleId} className="d-dialog-title">
          Cambiar contraseña
        </h2>
        <form onSubmit={handleSubmit}>
          <label htmlFor={currentId} className="d-dialog-label">
            Contraseña actual
          </label>
          <input
            id={currentId}
            className="d-input"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            disabled={pending}
          />
          <label
            htmlFor={newId}
            className="d-dialog-label"
            style={{ marginTop: 12 }}
          >
            Contraseña nueva
          </label>
          <input
            id={newId}
            className="d-input"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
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
              className="d-btn d-btn-primary"
            >
              {pending ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
