interface FinishStepProps {
  /** Uploaded file name, from the browser `File` the upload step received. */
  fileName: string | null;
  /**
   * `N filas · M columnas`, or null while the profile has not resolved: a count
   * we do not have yet is never printed.
   */
  fileMeta: string | null;
  /** The single chosen question (S9/S10); it follows whatever the user set. */
  question: string | null;
  /**
   * S18: the profile query failed. The counts row is replaced by the failure
   * line, so the summary never prints a count it could not read.
   */
  profileError?: boolean;
}

/**
 * S18: what both the rail card and the step-4 summary say when the profile
 * query failed. Exported so the two surfaces cannot drift.
 */
export const PROFILE_ERROR_COPY = 'No pudimos leer el perfil';

/**
 * Step 4 body (S11): the closing summary.
 *
 * It reads the real values threaded from the sheet — the uploaded file name,
 * the counts the profile resolved and the single question — so it can never
 * show a hardcoded example. The header (`Todo listo` and its lede) and the
 * footer's `Ir al chat` live in `WizardOverlay`.
 */
export function FinishStep({
  fileName,
  fileMeta,
  question,
  profileError = false,
}: FinishStepProps) {
  return (
    <div className="d-wizard-summary">
      <div className="d-wizard-summary-row">
        <p className="d-wizard-summary-k">Archivo</p>
        <span className="d-wizard-summary-file">{fileName}</span>
        {profileError ? (
          <span className="d-wizard-status">{PROFILE_ERROR_COPY}</span>
        ) : (
          fileMeta && <span className="d-wizard-summary-meta">{fileMeta}</span>
        )}
      </div>
      <div className="d-wizard-summary-row">
        <p className="d-wizard-summary-k">Pregunta</p>
        <p className="d-wizard-summary-q">{question}</p>
      </div>
    </div>
  );
}
