import { useEffect, useRef, useState } from "react";
import { COPY } from "../routes/setup/copy";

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
