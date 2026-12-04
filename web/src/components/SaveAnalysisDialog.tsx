import { useCallback, useId, useRef, useState, type CSSProperties } from "react";
import { useFocusTrap } from "./WizardOverlay/useFocusTrap";
import { elevation, palette, radius, space, text } from "../design/tokens";
import { duration, easing } from "../design/motion";
import { useReducedMotion } from "../lib/useReducedMotion";

export interface SaveAnalysisDialogProps {
  /** Whether the dialog is visible. When false, nothing is rendered. */
  open: boolean;
  /** Initial value of the name input; the dialog owns the value afterwards. */
  defaultName: string;
  /** Called with the trimmed name when the user confirms. */
  onConfirm: (name: string) => void;
  /** Called when the user cancels or presses Escape. */
  onCancel: () => void;
  /** Disables both actions while a request is in flight. */
  pending?: boolean;
  /** Error copy shown inside the dialog so the user can retry or adjust. */
  error?: string | null;
}

/** Flat scrim behind the dialog. Dark Cockpit forbids glass on forms. */
const SCRIM_FILL = "rgba(0, 0, 0, 0.5)";

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: SCRIM_FILL,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: space.gutterLg,
  zIndex: 1000,
};

const panelStyle: CSSProperties = {
  position: "relative",
  width: "90%",
  maxWidth: 420,
  background: palette.surface,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.lg,
  boxShadow: elevation.lg,
  padding: space.gutterLg,
};

const titleStyle: CSSProperties = {
  margin: `0 0 ${space.lg}px`,
  color: palette.ink,
  ...text.h2,
};

const fieldLabelStyle: CSSProperties = {
  display: "block",
  marginBottom: 6,
  color: palette.inkDim,
  ...text.bodySm,
};

const errorStyle: CSSProperties = {
  margin: `${space.sm}px 0 0`,
  color: palette.errorText,
  fontSize: 12,
  lineHeight: "18px",
};

const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: space.sm,
  marginTop: space.gutterLg,
};

/**
 * Small accessible dialog that names an análisis before saving it.
 *
 * Built on the repo's `useFocusTrap` (Escape, Tab wrap, focus save/restore)
 * and painted with Dark Cockpit tokens (`web/src/design/tokens.ts`) like the
 * privacy panel: a solid `surface` modal, 1px `border-subtle`, radius 12 and
 * `shadow-lg`. Default focus lands on the text input so typing starts
 * immediately. There is no backdrop click-to-close: only Escape or an explicit
 * button closes it.
 */
export function SaveAnalysisDialog({ open, ...props }: SaveAnalysisDialogProps) {
  if (!open) return null;
  return <SaveAnalysisDialogContent {...props} />;
}

function SaveAnalysisDialogContent({
  defaultName,
  onConfirm,
  onCancel,
  pending = false,
  error = null,
}: Omit<SaveAnalysisDialogProps, "open">) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();
  const [name, setName] = useState(defaultName);
  const reducedMotion = useReducedMotion();

  // Escape and Cancel both invoke onCancel without sending a request, except
  // while pending: D2 disables both actions, so Escape must not close either.
  // Stable callback so the focus-trap effect does not re-run every render.
  const handleEscape = useCallback(() => {
    if (!pending) onCancel();
  }, [pending, onCancel]);

  useFocusTrap(dialogRef, inputRef, handleEscape);

  const trimmed = name.trim();
  // The server trims and rejects an empty name (422); guard here so the
  // button never fires a doomed request.
  const confirmDisabled = pending || trimmed.length === 0;

  return (
    <div
      style={{
        ...overlayStyle,
        animation: reducedMotion
          ? undefined
          : `d-fade-in ${duration.base}ms ${easing.standard} both`,
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{
          ...panelStyle,
          animation: reducedMotion
            ? undefined
            : `d-rise ${duration.slow}ms ${easing.decelerate} both`,
        }}
      >
        <h2 id={titleId} style={titleStyle}>
          Guardar análisis
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (confirmDisabled) return;
            onConfirm(trimmed);
          }}
        >
          <label htmlFor={inputId} style={fieldLabelStyle}>
            Nombre del análisis
          </label>
          <input
            id={inputId}
            ref={inputRef}
            className="d-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
            disabled={pending}
          />
          {error && (
            <p role="alert" style={errorStyle}>
              {error}
            </p>
          )}
          <div style={footerStyle}>
            <button
              type="button"
              className="d-btn d-btn-secondary"
              onClick={onCancel}
              disabled={pending}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="d-btn d-btn-primary"
              disabled={confirmDisabled}
            >
              {pending ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
