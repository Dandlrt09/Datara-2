/**
 * Step 4 body. The header (`Todo listo` and its lede) and the footer's
 * `Ir al chat` live in `WizardOverlay`. This step's summary block is the T3
 * deliverable, so for now it only keeps the reopen hint.
 */
export function FinishStep() {
  return (
    <p className="d-wizard-note">
      Puedes volver a abrir este asistente desde el chat vacío si necesitas
      orientación.
    </p>
  );
}
