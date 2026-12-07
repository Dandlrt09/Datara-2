import { useId, useRef } from "react";
import { useFocusTrap } from "./WizardOverlay/useFocusTrap";

export interface ConfirmDialogProps {
  /** Whether the dialog is visible. When false, nothing is rendered. */
  open: boolean;
  /** Dialog heading; also the accessible name. */
  title: string;
  /** Body copy naming the target and the consequence. */
  message: string;
  /** Label for the destructive confirm button. */
  confirmLabel?: string;
  /** Label for the safe cancel button. */
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Disables both actions while a request is in flight. */
  pending?: boolean;
  /** Failure copy shown inside the dialog so the user can retry with the
   * confirm button or cancel. Optional: consumers that never fail render
   * exactly as before. */
  errorMessage?: string | null;
}

/**
 * Small accessible confirmation modal.
 *
 * Built on the repo's existing `useFocusTrap` (Escape, Tab wrap, focus
 * save/restore). Default focus lands on Cancel so pressing Enter never
 * confirms a destructive action. There is no backdrop click-to-close: only
 * Escape or an explicit button closes it.
 *
 * T4 repaint: the skin moved from the hardcoded light palette (a white
 * surface, the grey body text and the red button) to the Dark Cockpit classes
 * in `global.css`. The behaviour is byte-identical: the focus trap, Escape,
 * the pending disable and the optional `errorMessage` slot are untouched. The
 * chat renders this too, and the chat's surfaces are already approved; only
 * the skin changed.
 */
export function ConfirmDialog({ open, ...props }: ConfirmDialogProps) {
  if (!open) return null;
  return <ConfirmDialogContent {...props} />;
}

function ConfirmDialogContent({
  title,
  message,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  pending = false,
  errorMessage = null,
}: Omit<ConfirmDialogProps, "open">) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // Escape and Cancel both invoke onCancel without sending a request.
  useFocusTrap(dialogRef, cancelRef, onCancel);

  return (
    <div className="d-dialog-scrim">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="d-dialog"
      >
        <h2 id={titleId} className="d-dialog-title">
          {title}
        </h2>
        <p className="d-dialog-message">{message}</p>
        {errorMessage && (
          <p role="alert" className="d-dialog-error">
            {errorMessage}
          </p>
        )}
        <div className="d-dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="d-btn d-btn-secondary"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className="d-btn d-btn-danger-solid"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
