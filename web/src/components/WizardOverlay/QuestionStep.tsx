import { useMemo } from 'react';
import { useProfile } from '../../queries/useFiles';
import { buildSuggestions } from './suggestions';

interface QuestionStepProps {
  fileId: number | null;
  /** The single chosen question (S9); null until one is selected. */
  selectedQuestion: string | null;
  /** Called with the picked suggestion; the parent owns the single value. */
  onSelect: (question: string) => void;
}

/**
 * Step 3 body (S7): the profile-derived suggestions. The header, the footer's
 * `Continuar` and the single-value state live in `WizardOverlay`; this
 * component only renders the choices and reports a pick.
 */
export function QuestionStep({ fileId, selectedQuestion, onSelect }: QuestionStepProps) {
  const { data: profile } = useProfile(fileId);
  // Deterministic, LLM-free derivation from the already-uploaded profile. While
  // the profile is loading (or absent) this returns the generic fallbacks, so
  // the step never flashes dataset-specific copy that does not match.
  const suggestions = useMemo(() => buildSuggestions(profile ?? null), [profile]);

  return (
    <div className="d-wizard-suggests" role="group" aria-label="Preguntas sugeridas">
      {suggestions.map((question) => {
        const selected = selectedQuestion === question;
        return (
          <button
            key={question}
            type="button"
            className="d-wizard-sug"
            aria-pressed={selected}
            onClick={() => onSelect(question)}
          >
            <span className="d-wizard-sug-mark" aria-hidden="true" />
            <span className="d-wizard-sug-text">{question}</span>
          </button>
        );
      })}
    </div>
  );
}
