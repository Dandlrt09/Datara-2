import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import { renderWithProviders } from './test-utils';

// The component fetches the profile through useProfile; the harness lets each
// test decide what the hook returns without touching react-query or the network.
// `calls` records every fileId handed to the hook so tests can prove the id is
// propagated rather than silently dropped to null.
const profileHarness = vi.hoisted(() => ({
  current: undefined as unknown,
  calls: [] as Array<number | null>,
}));

vi.mock('../queries/useFiles', () => ({
  useProfile: (fileId: number | null) => {
    profileHarness.calls.push(fileId);
    return profileHarness.current;
  },
}));

import { QuestionStep } from '../components/WizardOverlay/QuestionStep';

const revenueProductProfile = {
  file_id: 1,
  schema: {
    columns: [
      { name: 'revenue', dtype: 'float64' },
      { name: 'product', dtype: 'object' },
    ],
  },
  stats: {
    revenue: { mean: 1200.5, unique_count: 900 },
    product: { unique_count: 5 },
  },
  sample: [],
};

function renderStep(
  selectedQuestion: string | null = null,
  handlers: {
    onSelect?: (question: string) => void;
    onQuestionChange?: (value: string) => void;
  } = {},
) {
  const onSelect = handlers.onSelect ?? vi.fn();
  const onQuestionChange = handlers.onQuestionChange ?? vi.fn();
  const rendered = renderWithProviders(
    <QuestionStep
      fileId={1}
      selectedQuestion={selectedQuestion}
      onSelect={onSelect}
      onQuestionChange={onQuestionChange}
    />,
  );
  return { ...rendered, onSelect, onQuestionChange };
}

/** The suggestion list, scoped: the echo repeats the question, so a bare
 * `getByText` would find two nodes once something is chosen. */
function suggestions(): HTMLElement {
  return screen.getByRole('group', { name: 'Preguntas sugeridas' });
}

function suggestionButton(question: string): HTMLButtonElement {
  return within(suggestions()).getByText(question).closest('button') as HTMLButtonElement;
}

/** The free-text input, found the way a person does: through its label (S8). */
function ownInput(): HTMLInputElement {
  return screen.getByLabelText('O escribe la tuya') as HTMLInputElement;
}

function echoQuestion(): string | null {
  return document.querySelector('.d-wizard-echo-q')?.textContent ?? null;
}

describe('QuestionStep', () => {
  beforeEach(() => {
    profileHarness.current = { data: null, isLoading: false, isError: false };
    profileHarness.calls.length = 0;
  });

  it('requests the profile for exactly the fileId it was given', () => {
    renderWithProviders(
      <QuestionStep
        fileId={7}
        selectedQuestion={null}
        onSelect={vi.fn()}
        onQuestionChange={vi.fn()}
      />,
    );

    // Discriminating assertion: the fileId must reach useProfile unchanged.
    // Passing null (or any other id) would fail this — a null id disables the
    // query in production, so the profile would never load.
    expect(profileHarness.calls).toEqual([7]);
    expect(profileHarness.calls).not.toContain(null);
  });

  it('renders profile-derived questions that name the dataset columns (S7)', () => {
    profileHarness.current = {
      data: revenueProductProfile,
      isLoading: false,
      isError: false,
    };

    renderStep();

    expect(suggestionButton('¿Qué product tiene más revenue?')).toBeTruthy();
    expect(suggestionButton('¿Cuál es el promedio de revenue?')).toBeTruthy();
    expect(suggestionButton('¿Cuántos registros hay por product?')).toBeTruthy();
  });

  it('writes the quieter line naming the real data each suggestion uses (S7b)', () => {
    profileHarness.current = {
      data: revenueProductProfile,
      isLoading: false,
      isError: false,
    };

    renderStep();

    expect(within(suggestions()).getByText('Agrupado por la columna product')).toBeTruthy();
    expect(within(suggestions()).getByText('Promedio de la columna revenue')).toBeTruthy();
    expect(within(suggestions()).getByText('5 valores distintos en product')).toBeTruthy();
  });

  it('reports the picked question to the parent (S9)', () => {
    profileHarness.current = {
      data: revenueProductProfile,
      isLoading: false,
      isError: false,
    };
    const onSelect = vi.fn();

    renderStep(null, { onSelect });

    fireEvent.click(suggestionButton('¿Cuál es el promedio de revenue?'));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('¿Cuál es el promedio de revenue?');
  });

  it('marks exactly the chosen suggestion as pressed (S7/S9)', () => {
    profileHarness.current = {
      data: revenueProductProfile,
      isLoading: false,
      isError: false,
    };

    renderStep('¿Cuál es el promedio de revenue?');

    expect(
      suggestionButton('¿Cuál es el promedio de revenue?').getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      suggestionButton('¿Qué product tiene más revenue?').getAttribute('aria-pressed'),
    ).toBe('false');
    expect(suggestions().querySelectorAll('[aria-pressed="true"]').length).toBe(1);
  });

  it('leaves every suggestion unpressed when the value was typed, not picked (S9)', () => {
    profileHarness.current = {
      data: revenueProductProfile,
      isLoading: false,
      isError: false,
    };

    renderStep('mi propia pregunta');

    // `aria-pressed` reflects the one value: a typed question is none of the
    // suggestions, so none of them may claim to be chosen.
    expect(suggestions().querySelectorAll('[aria-pressed="true"]').length).toBe(0);
  });

  it('renders the generic fallbacks while the profile is loading (S7)', () => {
    profileHarness.current = { data: null, isLoading: true, isError: false };

    renderStep();

    expect(suggestionButton('Resume este archivo')).toBeTruthy();
    expect(
      suggestionButton('¿Cuántas filas y columnas tiene este archivo?'),
    ).toBeTruthy();
    expect(suggestionButton('¿Qué columnas tiene este archivo?')).toBeTruthy();
  });

  it('renders the generic fallbacks when no profile data is available (S7)', () => {
    renderStep();

    expect(suggestionButton('Resume este archivo')).toBeTruthy();
    expect(suggestionButton('¿Qué columnas tiene este archivo?')).toBeTruthy();
  });

  it('labels the free-text input with the visible label and describes it with the hint (S8)', () => {
    renderStep();

    const input = ownInput();

    expect(input.placeholder).toBe('Ej.: ¿qué depósito tuvo más movimiento en marzo?');
    const label = screen.getByText('O escribe la tuya');
    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe(input.id);

    // Discriminating assertion: the hint is reachable from the input itself, so
    // a screen reader reads it when focus lands on the field.
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy as string)?.textContent).toBe(
      'Si escribes, se desmarca la sugerencia elegida.',
    );
  });

  it('shows the single value in the input (S9)', () => {
    renderStep('mi propia pregunta');

    expect(ownInput().value).toBe('mi propia pregunta');
  });

  it('reports typing as the same single value (S9)', () => {
    const onQuestionChange = vi.fn();

    renderStep(null, { onQuestionChange });

    fireEvent.change(ownInput(), { target: { value: 'mi propia pregunta' } });

    expect(onQuestionChange).toHaveBeenCalledTimes(1);
    expect(onQuestionChange).toHaveBeenCalledWith('mi propia pregunta');
  });

  it('echoes the current value, typed or picked (S10)', () => {
    renderStep('mi propia pregunta');

    expect(screen.getByText('Se escribirá en tu chat')).toBeTruthy();
    expect(echoQuestion()).toBe('mi propia pregunta');
  });

  it('does not claim a question while the value is empty (S10)', () => {
    renderStep(null);

    expect(document.querySelector('.d-wizard-echo')).toBeNull();
    expect(screen.queryByText('Se escribirá en tu chat')).toBeNull();
  });
});
