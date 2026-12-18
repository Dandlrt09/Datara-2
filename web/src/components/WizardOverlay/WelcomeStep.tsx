/**
 * Step 1 body (S5). The header (`Empieza con tus datos` and its lede) and the
 * footer live in `WizardOverlay`; this component only renders the step's plan,
 * the design's "what will happen" list.
 */
export function WelcomeStep() {
  return (
    <ol className="d-wizard-plan" aria-label="Qué va a pasar">
      <li>
        <span className="n">1</span>
        <span>
          <b>Sube tu archivo</b> · CSV, XLSX, JSON o TSV
        </span>
      </li>
      <li>
        <span className="n">2</span>
        <span>
          <b>Pregunta lo que quieras</b> · en el chat, conversando
        </span>
      </li>
      <li>
        <span className="n">3</span>
        <span>
          <b>Guarda el análisis</b> · queda en Historial
        </span>
      </li>
    </ol>
  );
}
