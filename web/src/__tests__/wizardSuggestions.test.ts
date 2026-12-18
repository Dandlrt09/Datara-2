import { describe, it, expect } from 'vitest';
import {
  buildSuggestions,
  FALLBACK_SUGGESTIONS,
} from '../components/WizardOverlay/suggestions';
import type { ProfileSummary } from '../queries/useFiles';

interface ColumnSpec {
  name: string;
  dtype: string;
  uniqueCount?: number;
  mean?: number;
}

function makeProfile(columns: ColumnSpec[], fileId = 1): ProfileSummary {
  const stats: Record<string, unknown> = {};
  for (const column of columns) {
    const entry: Record<string, unknown> = {};
    if (column.uniqueCount !== undefined) entry.unique_count = column.uniqueCount;
    if (column.mean !== undefined) entry.mean = column.mean;
    stats[column.name] = entry;
  }
  return {
    file_id: fileId,
    schema: { columns: columns.map(({ name, dtype }) => ({ name, dtype })) },
    stats,
    sample: [],
  };
}

/** Just the question strings, in order: most assertions only care about those. */
function questions(profile: ProfileSummary | null): string[] {
  return buildSuggestions(profile).map((suggestion) => suggestion.question);
}

describe('buildSuggestions', () => {
  it('returns the generic fallbacks when the profile is null', () => {
    expect(buildSuggestions(null)).toEqual(FALLBACK_SUGGESTIONS);
  });

  it('returns the generic fallbacks when the profile has no columns', () => {
    expect(buildSuggestions(makeProfile([]))).toEqual(FALLBACK_SUGGESTIONS);
  });

  it('returns the generic fallbacks when no column has a usable dtype', () => {
    const profile = makeProfile([{ name: 'notes', dtype: 'geography' }]);
    expect(buildSuggestions(profile)).toEqual(FALLBACK_SUGGESTIONS);
  });

  it('asks the generic questions in neutral Spanish (S7/S16)', () => {
    expect(questions(null)).toEqual([
      'Resume este archivo',
      '¿Cuántas filas y columnas tiene este archivo?',
      '¿Qué columnas tiene este archivo?',
    ]);
  });

  it('never writes a hint on a generic fallback (S7b)', () => {
    // Nothing profile-derived to name, so nothing quieter to say.
    for (const suggestion of [...FALLBACK_SUGGESTIONS, ...buildSuggestions(null)]) {
      expect(suggestion.hint).toBeUndefined();
    }
  });

  it('derives a time-series question from numeric + datetime columns', () => {
    const profile = makeProfile([
      { name: 'temperature', dtype: 'float64', mean: 18.5 },
      { name: 'observed_at', dtype: 'datetime64[ns]' },
    ]);

    const suggestions = buildSuggestions(profile);

    expect(suggestions).toHaveLength(3);
    expect(suggestions[0].question).toBe(
      '¿Cómo evoluciona temperature a lo largo de observed_at?',
    );
    // S7b: the hint names the two real columns the question is built from.
    expect(suggestions[0].hint).toBe('Serie de temperature por observed_at');
    expect(questions(profile)).toContain('¿Cuál es el promedio de temperature?');
  });

  it('derives the full ladder from numeric + categorical + datetime columns', () => {
    const profile = makeProfile([
      { name: 'revenue', dtype: 'float64', mean: 1200.5 },
      { name: 'product', dtype: 'object', uniqueCount: 5 },
      { name: 'sold_at', dtype: 'date' },
    ]);

    const suggestions = buildSuggestions(profile);

    expect(questions(profile)).toEqual([
      '¿Cómo evoluciona revenue a lo largo de sold_at?',
      '¿Qué product tiene más revenue?',
      '¿Cuál es el promedio de revenue?',
    ]);
    expect(suggestions[0].hint).toBe('Serie de revenue por sold_at');
    expect(suggestions[1].hint).toBe('Agrupado por la columna product');
    expect(suggestions[2].hint).toBe('Promedio de la columna revenue');
  });

  it('derives a grouping question from a numeric + categorical pair', () => {
    const profile = makeProfile([
      { name: 'revenue', dtype: 'float64', mean: 10 },
      { name: 'product', dtype: 'object', uniqueCount: 5 },
    ]);

    expect(questions(profile)[0]).toBe('¿Qué product tiene más revenue?');
    expect(questions(profile)).toContain('¿Cuál es el promedio de revenue?');
  });

  it('derives an average question from a numeric column with a mean', () => {
    const profile = makeProfile([{ name: 'score', dtype: 'int64', mean: 7 }]);

    const suggestions = buildSuggestions(profile);

    expect(suggestions[0].question).toBe('¿Cuál es el promedio de score?');
    expect(suggestions[0].hint).toBe('Promedio de la columna score');
    expect(suggestions).toHaveLength(3);
    expect(new Set(questions(profile)).size).toBe(3);
  });

  it('falls back when a numeric column has no mean and nothing else is usable', () => {
    const profile = makeProfile([{ name: 'score', dtype: 'int64' }]);
    expect(buildSuggestions(profile)).toEqual(FALLBACK_SUGGESTIONS);
  });

  it('derives a per-group count from a single categorical column', () => {
    const profile = makeProfile([{ name: 'city', dtype: 'category', uniqueCount: 8 }]);

    const suggestions = buildSuggestions(profile);

    expect(suggestions[0].question).toBe('¿Cuántos registros hay por city?');
    // S7b: the hint quotes the real cardinality the profile reports.
    expect(suggestions[0].hint).toBe('8 valores distintos en city');
    expect(suggestions).toHaveLength(3);
    expect(new Set(questions(profile)).size).toBe(3);
  });

  it('ignores high-cardinality object columns (not plausible grouping keys)', () => {
    const profile = makeProfile([{ name: 'id', dtype: 'object', uniqueCount: 5000 }]);
    expect(buildSuggestions(profile)).toEqual(FALLBACK_SUGGESTIONS);
  });

  it('treats booleans as categorical, never numeric', () => {
    const profile = makeProfile([{ name: 'is_active', dtype: 'bool', uniqueCount: 2 }]);

    expect(questions(profile)[0]).toBe('¿Cuántos registros hay por is_active?');
  });

  it('prefers the numeric column that exposes a mean', () => {
    const profile = makeProfile([
      { name: 'count', dtype: 'int64' },
      { name: 'amount', dtype: 'float64', mean: 4.2 },
    ]);

    expect(questions(profile)[0]).toBe('¿Cuál es el promedio de amount?');
  });

  it('picks the lowest-cardinality categorical column', () => {
    const profile = makeProfile([
      { name: 'region', dtype: 'object', uniqueCount: 40 },
      { name: 'segment', dtype: 'string', uniqueCount: 3 },
    ]);

    expect(questions(profile)[0]).toBe('¿Cuántos registros hay por segment?');
  });

  it('always returns exactly three unique questions across varied profiles', () => {
    const profiles: Array<ProfileSummary> = [
      makeProfile([]),
      makeProfile([{ name: 'a', dtype: 'object', uniqueCount: 2 }]),
      makeProfile([{ name: 'a', dtype: 'float64', mean: 1 }]),
      makeProfile([
        { name: 'a', dtype: 'float64', mean: 1 },
        { name: 'b', dtype: 'object', uniqueCount: 4 },
        { name: 'c', dtype: 'datetime64[ns]' },
      ]),
    ];

    for (const profile of profiles) {
      const suggestions = buildSuggestions(profile);
      expect(suggestions).toHaveLength(3);
      expect(new Set(questions(profile)).size).toBe(3);
      for (const suggestion of suggestions) {
        expect(typeof suggestion.question).toBe('string');
        expect(suggestion.question.length).toBeGreaterThan(0);
      }
    }
  });

  it('only ever writes a hint that names a real column or a real count (S7b)', () => {
    const profile = makeProfile([
      { name: 'revenue', dtype: 'float64', mean: 1200.5 },
      { name: 'product', dtype: 'object', uniqueCount: 5 },
      { name: 'sold_at', dtype: 'date' },
    ]);

    for (const suggestion of buildSuggestions(profile)) {
      if (suggestion.hint === undefined) continue;
      const namesSomethingReal =
        suggestion.hint.includes('revenue') ||
        suggestion.hint.includes('product') ||
        suggestion.hint.includes('sold_at');
      expect(namesSomethingReal).toBe(true);
    }
  });

  it('is deterministic: the same profile yields the same questions in order', () => {
    const profile = makeProfile([
      { name: 'revenue', dtype: 'float64', mean: 1200 },
      { name: 'product', dtype: 'object', uniqueCount: 5 },
      { name: 'sold_at', dtype: 'date' },
    ]);

    expect(buildSuggestions(profile)).toEqual(buildSuggestions(profile));
  });
});
