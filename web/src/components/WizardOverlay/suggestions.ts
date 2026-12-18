import type { ProfileSummary } from '../../queries/useFiles';

/** A suggested question shown in the wizard Question step. */
export interface Suggestion {
  /** The question that gets written into the chat when this one is picked. */
  question: string;
  /**
   * Quieter second line (S7b) naming what the suggestion uses. Present only
   * when it can be derived from the profile this suggestion already reads (a
   * column name, a cardinality); a suggestion with nothing real to name
   * carries no hint at all, rather than an invented one.
   */
  hint?: string;
}

/** Generic questions shown when no profile is available or it has no usable
 * columns. Kept free of dataset-specific nouns, so they carry no hint. */
export const FALLBACK_SUGGESTIONS: Suggestion[] = [
  { question: 'Resume este archivo' },
  { question: '¿Cuántas filas y columnas tiene este archivo?' },
  { question: '¿Qué columnas tiene este archivo?' },
];

type ColumnKind = 'numeric' | 'datetime' | 'categorical' | 'other';

interface ProfileColumn {
  name: string;
  kind: ColumnKind;
  uniqueCount: number | null;
  hasMean: boolean;
}

const CATEGORICAL_DTYPES = new Set(['object', 'string', 'category', 'bool']);

function readStat(stats: Record<string, unknown>, column: string): Record<string, unknown> | null {
  const raw = stats?.[column];
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
}

function readUniqueCount(stats: Record<string, unknown>, column: string): number | null {
  const value = readStat(stats, column)?.unique_count;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readHasMean(stats: Record<string, unknown>, column: string): boolean {
  const value = readStat(stats, column)?.mean;
  return typeof value === 'number' && Number.isFinite(value);
}

function classify(dtype: string, uniqueCount: number | null): ColumnKind {
  const normalized = (dtype || '').toLowerCase();
  // Numeric wins first, but booleans are never numeric even though pandas dtype
  // names can nest them under integer-backed types.
  if ((normalized.includes('int') || normalized.includes('float')) && !normalized.includes('bool')) {
    return 'numeric';
  }
  if (normalized.includes('datetime') || normalized.includes('date')) {
    return 'datetime';
  }
  if (
    CATEGORICAL_DTYPES.has(normalized) &&
    uniqueCount !== null &&
    uniqueCount >= 2 &&
    uniqueCount <= 100
  ) {
    return 'categorical';
  }
  return 'other';
}

function toColumns(profile: ProfileSummary): ProfileColumn[] {
  const columns = profile?.schema?.columns ?? [];
  const stats = profile?.stats ?? {};
  return columns.map((column) => ({
    name: column.name,
    kind: classify(column.dtype, readUniqueCount(stats, column.name)),
    uniqueCount: readUniqueCount(stats, column.name),
    hasMean: readHasMean(stats, column.name),
  }));
}

/** First numeric column, preferring one that exposes a non-null mean. */
function pickNumeric(columns: ProfileColumn[]): ProfileColumn | null {
  const numeric = columns.filter((c) => c.kind === 'numeric');
  if (numeric.length === 0) return null;
  return numeric.find((c) => c.hasMean) ?? numeric[0];
}

/** First datetime column. */
function pickDatetime(columns: ProfileColumn[]): ProfileColumn | null {
  return columns.find((c) => c.kind === 'datetime') ?? null;
}

/** Categorical column with the lowest cardinality in [2, 100]. */
function pickCategorical(columns: ProfileColumn[]): ProfileColumn | null {
  const categorical = columns.filter((c) => c.kind === 'categorical');
  if (categorical.length === 0) return null;
  return categorical.reduce((best, current) =>
    (current.uniqueCount ?? Number.POSITIVE_INFINITY) < (best.uniqueCount ?? Number.POSITIVE_INFINITY)
      ? current
      : best,
  );
}

/**
 * Derive exactly three suggested questions from a dataset profile.
 *
 * Pure, synchronous and deterministic: the same profile always yields the same
 * three unique questions, in the same order, and in neutral Spanish (S16). The
 * copy names the columns the profile actually has; the optional hint (S7b) is
 * derived from those same columns or from a cardinality the stats report, never
 * invented. Falls back to generic copy when the profile is null, empty, or has
 * no usable columns. No LLM or network access.
 */
export function buildSuggestions(profile: ProfileSummary | null): Suggestion[] {
  if (!profile) return FALLBACK_SUGGESTIONS.map((suggestion) => ({ ...suggestion }));

  const columns = toColumns(profile);
  const numeric = pickNumeric(columns);
  const datetime = pickDatetime(columns);
  const categorical = pickCategorical(columns);

  const candidates: Suggestion[] = [];
  // Priority ladder (D4): most specific pairing first, generic pad last.
  if (numeric && datetime) {
    candidates.push({
      question: `¿Cómo evoluciona ${numeric.name} a lo largo de ${datetime.name}?`,
      hint: `Serie de ${numeric.name} por ${datetime.name}`,
    });
  }
  if (numeric && categorical) {
    candidates.push({
      question: `¿Qué ${categorical.name} tiene más ${numeric.name}?`,
      hint: `Agrupado por la columna ${categorical.name}`,
    });
  }
  if (numeric && numeric.hasMean) {
    candidates.push({
      question: `¿Cuál es el promedio de ${numeric.name}?`,
      hint: `Promedio de la columna ${numeric.name}`,
    });
  }
  if (categorical) {
    const suggestion: Suggestion = {
      question: `¿Cuántos registros hay por ${categorical.name}?`,
    };
    // The count is the one the profile reports, so the hint is real data.
    if (categorical.uniqueCount !== null) {
      suggestion.hint = `${categorical.uniqueCount} valores distintos en ${categorical.name}`;
    }
    candidates.push(suggestion);
  }

  const result: Suggestion[] = [];
  const seen = new Set<string>();
  const push = (suggestion: Suggestion): void => {
    if (seen.has(suggestion.question)) return;
    seen.add(suggestion.question);
    result.push(suggestion);
  };

  for (const candidate of candidates) {
    if (result.length >= 3) break;
    push(candidate);
  }
  for (const fallback of FALLBACK_SUGGESTIONS) {
    if (result.length >= 3) break;
    push({ ...fallback });
  }
  // Defensive guarantee: a column literally named after a fallback could
  // otherwise leave fewer than three. `pad` always advances, so this ends.
  for (let pad = 1; result.length < 3; pad += 1) {
    const fallback = FALLBACK_SUGGESTIONS[(pad - 1) % FALLBACK_SUGGESTIONS.length];
    push({ question: `${fallback.question} (${pad})` });
  }
  return result.slice(0, 3);
}
