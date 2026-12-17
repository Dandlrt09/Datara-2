import { useId, useMemo } from 'react';
import { useProfile } from '../../queries/useFiles';
import { buildSuggestions } from './suggestions';

interface QuestionStepProps {
  fileId: number | null;
  /** The single chosen question (S9); null until one is picked or typed. */
  selectedQuestion: string | null;
  /** Called with the picked suggestion; the parent owns the single value. */
  onSelect: (question: string) => void;
  /** Called with the raw field value on every keystroke (S9). */
  onQuestionChange: (value: string) => void;
}

/**
 * Step 3 body (S7–S10): the profile-derived suggestions, the free-text field
 * and the echo.
 *
 * The header, the footer's `Continuar` and the single-value state live in
 * `WizardOverlay`; this component only renders the choices, reports a pick and
 * reports typing. Both write the same value, so `aria-pressed` and the echo are
 * two readings of one source and can never disagree (S9).
 */
export function QuestionStep({
  fileId,
  selectedQuestion,
  onSelect,
  onQuestionChange,
}: QuestionStepProps) {
  const { data: profile } = useProfile(fileId);
  // Deterministic, LLM-free derivation from the already-uploaded profile. While
  // the profile is loading (or absent) this returns the generic fallbacks, so
  // the step never flashes dataset-specific copy that does not match.
  const suggestions = useMemo(() => buildSuggestions(profile ?? null), [profile]);
  // Real `<label for>` and `aria-describedby` need stable ids; `useId` keeps
  // them unique without hardcoding one that a second mount would duplicate.
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  // The field carries only a question the user wrote. When the current value is
  // one of the suggestions, the pick is told by `aria-pressed` and by the echo,
  // so mirroring it here would print the same sentence twice on screen and hide
  // the placeholder that invites writing your own.
  const typedValue = suggestions.some(
    (suggestion) => suggestion.question === selectedQuestion,
  )
    ? ''
    : (selectedQuestion ?? '');

  return (
    <>
      <div className="d-wizard-suggests" role="group" aria-label="Preguntas sugeridas">
        {suggestions.map((suggestion) => {
          const selected = selectedQuestion === suggestion.question;
          return (
            <button
              key={suggestion.question}
              type="button"
              className="d-wizard-sug"
              aria-pressed={selected}
              onClick={() => onSelect(suggestion.question)}
            >
              <span className="d-wizard-sug-mark" aria-hidden="true" />
              <span className="d-wizard-sug-text">
                <span className="d-wizard-sug-q">{suggestion.question}</span>
                {suggestion.hint && (
                  <span className="d-wizard-sug-meta">{suggestion.hint}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* S8: the free-text field. It reads and writes the one value (S9), so
          typing unpresses the suggestions without a second hidden source. */}
      <div className="d-wizard-own">
        <label className="d-wizard-own-label" htmlFor={inputId}>
          O escribe la tuya
        </label>
        <div className="d-wizard-own-field">
          <svg className="d-wizard-own-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 20h4l10-10-4-4L4 16Z" />
            <path d="M13.5 6.5l4 4" />
          </svg>
          <input
            id={inputId}
            className="d-wizard-own-input"
            type="text"
            placeholder="Ej.: ¿qué depósito tuvo más movimiento en marzo?"
            aria-describedby={hintId}
            value={typedValue}
            onChange={(event) => onQuestionChange(event.target.value)}
          />
        </div>
        <p className="d-wizard-own-hint" id={hintId}>
          Si escribes, se desmarca la sugerencia elegida.
        </p>
      </div>

      {/* S10: rendered only once there is a question, so the block never claims
          one that does not exist. */}
      {selectedQuestion && (
        <div className="d-wizard-echo">
          <p className="d-wizard-eyebrow">Se escribirá en tu chat</p>
          <p className="d-wizard-echo-q">{selectedQuestion}</p>
        </div>
      )}
    </>
  );
}
