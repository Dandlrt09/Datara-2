import { useCallback, useId, useRef, type ReactNode } from "react";
import { useFocusTrap } from "./WizardOverlay/useFocusTrap";

export interface ArtifactDialogProps {
  /** Visible title; the artifact's own name, never an invented label (S10). */
  title: string;
  /** Closes the dialog. Focus returns to the `Expandir` trigger that opened it. */
  onClose: () => void;
  /** The real artifact (table or chart) at the full width of the content area. */
  children: ReactNode;
}

/**
 * Full-width artifact dialog (W3C ARIA dialog/modal pattern).
 *
 * The table or chart leaves the 760px chat column and takes the content width
 * over a plain translucent black scrim — never a blurred glass surface, which
 * the design system forbids on data. The panel enters with the slow duration
 * and the decelerate easing, animating only `transform` and `opacity` (the
 * `d-rise` utility); `prefers-reduced-motion` collapses it through the global
 * override.
 *
 * Focus moves into the panel on open; Escape and `Cerrar` both close it and
 * return focus to the trigger that opened it. The focus trap is the repo's
 * existing `useFocusTrap` (Escape, Tab wrap, focus save/restore).
 */
export function ArtifactDialog({ title, onClose, children }: ArtifactDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // `useFocusTrap` re-attaches (and re-focuses) whenever its callback identity
  // changes, so keep the escape handler stable across renders.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const handleClose = useCallback(() => onCloseRef.current(), []);

  useFocusTrap(dialogRef, closeRef, handleClose);

  return (
    <div className="d-artifact-overlay">
      <div className="d-artifact-scrim" aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="d-artifact-dialog d-rise"
      >
        <div className="d-artifact-head">
          <h2 id={titleId} className="d-artifact-title">
            {title}
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="d-btn d-btn-secondary d-btn-sm"
            onClick={handleClose}
          >
            Cerrar
          </button>
        </div>
        <div className="d-artifact-body">{children}</div>
      </div>
    </div>
  );
}
