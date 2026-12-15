import { useState, type CSSProperties } from "react";
import { useUsage, type UsageMonth } from "../queries/useUsage";
import {
  formatCost,
  formatNumber,
  usePreferences,
  type CurrencySymbol,
  type NumberFormat,
} from "../lib/preferences";
import { queryUiState } from "../lib/queryState";
import { Loading } from "./Loading";
import { EmptyState } from "./EmptyState";
import { ErrorCard } from "./ErrorCard";
import { StaleDataNotice } from "./StaleDataNotice";
import { SelectFrame } from "./SelectFrame";
import { palette, radius, text } from "../design/tokens";

/* Dark Cockpit (T7b.5). The board `08-consumo.html` draws board B5 inside the
 * stage: the twelve-month cost series with a `<select>` and clickable bars, the
 * five totals of the chosen month with a comparison line each, and the legend
 * that explains the bars. Every number comes from `GET /api/usage`, whose only
 * fields are `month`, `tokens_in`, `tokens_out`, `cost_usd`, `cost_known`,
 * `analyses` and `archives`; nothing here widens that shape.
 *
 * The API caps the series at twelve entries (current UTC month plus the earlier
 * months that carry data) and returns them newest first, so the card says the
 * series is capped instead of pretending there is more to fetch. A month whose
 * cost the server could not price (`cost_known` false) keeps a fixed, hatched
 * bar and reads "costo no disponible": never a partial sum, never a zero.
 *
 * T7b.5 follow-up (found in the live test, on a fresh install with one month of
 * data): the chart only exists when it has a shape to draw. One month is not a
 * series, so the card shows the month detail alone — no bar stretched over the
 * whole width, no selector with a single option, no legend explaining nothing.
 * Columns size to the number of returned months (`--d-usage-cols` feeds
 * `repeat(N, …)` in `global.css`), so a short series never stretches. */

const cardStyle = {
  background: palette.surface,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
  padding: 24,
  marginBottom: 16,
} as const;

const stageHeadStyle = {
  marginBottom: 18,
} as const;

const titleStyle = {
  margin: 0,
  ...text.h2,
  color: palette.ink,
} as const;

const hintStyle = {
  margin: "4px 0 0",
  ...text.bodySm,
  color: palette.inkDim,
} as const;

const detailTitleStyle = {
  margin: "0 0 8px",
  ...text.h3,
  color: palette.ink,
} as const;

/** Tallest bar in px. The board's tallest bar is 110 inside a 136px row. */
const BAR_MAX_HEIGHT = 100;
/** The unpriced bar: a fixed sliver, never a share of the series. */
const UNKNOWN_BAR_HEIGHT = 24;
/** A known month at or near zero keeps a hittable sliver; its value is the 0
 * the detail states, not a height invented here. */
const MIN_BAR_HEIGHT = 2;

const NO_COMPARISON = "sin comparación";
/** Said once, when the series carries no earlier month to compare against. */
const NO_PREVIOUS_MONTH = "No hay un mes anterior para comparar.";
const COST_UNAVAILABLE = "costo no disponible";
const AVERAGE_UNAVAILABLE = "promedio no disponible";

/** Spanish month names, index 0 = January. Kept as a plain table (no `Intl`)
 * so the label is deterministic in tests and never depends on the ICU build. */
const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;

/** The board's axis labels: three letters, lowercase. */
const MONTH_SHORT = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
] as const;

/** The 0-based month of a `YYYY-MM`, or null when the value cannot be read. */
function monthIndex(month: string): number | null {
  const [, rawMonth] = month.split("-");
  const index = Number(rawMonth) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= MONTH_NAMES.length) {
    return null;
  }
  return index;
}

/** Turn the server's `YYYY-MM` into a readable "Octubre 2026".
 *
 * An unparseable value falls back to the raw string, so a malformed month can
 * never render "undefined NaN". */
function formatMonthLabel(month: string): string {
  const index = monthIndex(month);
  if (index === null) return month;
  return `${MONTH_NAMES[index]} ${month.split("-")[0]}`;
}

/** The bar's own label: the board's three letters, or the raw value. */
function formatMonthShort(month: string): string {
  const index = monthIndex(month);
  return index === null ? month : MONTH_SHORT[index];
}

/** A month is priced only when the server says so and carries the amount. */
function hasKnownCost(month: UsageMonth): boolean {
  return month.cost_known && month.cost_usd !== null;
}

/** Bar height for one month: the priced ones share the series' scale, the
 * unpriced one keeps the fixed sliver. */
function barHeight(month: UsageMonth, maxKnownCost: number): number {
  if (!hasKnownCost(month)) return UNKNOWN_BAR_HEIGHT;
  if (maxKnownCost <= 0) return MIN_BAR_HEIGHT;
  return Math.max(
    MIN_BAR_HEIGHT,
    Math.round(((month.cost_usd ?? 0) / maxKnownCost) * BAR_MAX_HEIGHT),
  );
}

interface Delta {
  /** The rendered sentence, or `sin comparación`. */
  text: string;
  /** The rounded percentage, or null when there is nothing to compare. */
  pct: number | null;
}

/**
 * Compare one metric against the previous month, at render.
 *
 * A missing side, a zero base (there is no ratio to state) or a non-finite
 * result all read `sin comparación`: never "∞%", never a made-up 100%. The
 * percentage is rounded once so the sentence and its colour cannot disagree.
 */
function deltaOf(
  current: number,
  previous: number | null,
  previousLabel: string,
  numberFormat: NumberFormat,
): Delta {
  if (previous === null || !Number.isFinite(previous) || previous === 0) {
    return { text: NO_COMPARISON, pct: null };
  }
  const pct = ((current - previous) / previous) * 100;
  if (!Number.isFinite(pct)) return { text: NO_COMPARISON, pct: null };
  const rounded = Number(pct.toFixed(0));
  if (rounded === 0) return { text: `0% contra ${previousLabel}`, pct: 0 };
  const sign = rounded > 0 ? "+" : "";
  return {
    text: `${sign}${formatNumber(rounded, numberFormat, 0)}% contra ${previousLabel}`,
    pct: rounded,
  };
}

/** Board rule: below the previous month is success, above it is warning, and a
 * comparison that does not exist stays dim. */
function deltaColor(pct: number | null): string {
  if (pct === null || pct === 0) return palette.inkDim;
  return pct < 0 ? palette.success : palette.warning;
}

interface Metric {
  key: string;
  label: string;
  value: string;
  /** The unpriced cost reads dim instead of pretending to be a number. */
  muted?: boolean;
  /** Null when the series carries no earlier month: the card states that once
   * instead of printing the same sentence on every cell. */
  delta: Delta | null;
  /** The extra line under the delta (the average cost per analysis). */
  extra?: string;
}

/**
 * The chosen month's detail: the five real fields, each with its comparison
 * against the previous month of the series. The previous entry is the next one
 * in the newest-first array (the closest earlier month the API carries), and
 * its label names it, so a gap in the series is visible instead of implied.
 */
function MonthDetail({
  month,
  previous,
  numberFormat,
  currencySymbol,
}: {
  month: UsageMonth;
  previous: UsageMonth | null;
  numberFormat: NumberFormat;
  currencySymbol: CurrencySymbol;
}) {
  const previousLabel = previous
    ? formatMonthLabel(previous.month)
    : "el mes anterior";
  const costKnown = hasKnownCost(month);
  const previousCost =
    previous && hasKnownCost(previous) ? previous.cost_usd : null;
  // Without an earlier month there is no comparison to draw at all: the card
  // says it once instead of stamping "sin comparación" on all five fields.
  const canCompare = previous !== null;
  // One unpriced side makes the comparison meaningless: the delta says so
  // rather than comparing against a partial sum.
  const costDelta: Delta | null = !canCompare
    ? null
    : costKnown && month.cost_usd !== null && previousCost !== null
      ? deltaOf(month.cost_usd, previousCost, previousLabel, numberFormat)
      : { text: NO_COMPARISON, pct: null };
  // The average only exists when both sides of the division do.
  const average =
    costKnown && month.cost_usd !== null && month.analyses > 0
      ? `promedio ${formatCost(month.cost_usd / month.analyses, currencySymbol)} cada uno`
      : AVERAGE_UNAVAILABLE;

  const metrics: Metric[] = [
    {
      key: "tokens-in",
      label: "Tokens de entrada",
      value: formatNumber(month.tokens_in, numberFormat),
      delta: canCompare
        ? deltaOf(
            month.tokens_in,
            previous.tokens_in,
            previousLabel,
            numberFormat,
          )
        : null,
    },
    {
      key: "tokens-out",
      label: "Tokens de salida",
      value: formatNumber(month.tokens_out, numberFormat),
      delta: canCompare
        ? deltaOf(
            month.tokens_out,
            previous.tokens_out,
            previousLabel,
            numberFormat,
          )
        : null,
    },
    {
      key: "cost",
      label: "Costo",
      value:
        costKnown && month.cost_usd !== null
          ? formatCost(month.cost_usd, currencySymbol)
          : COST_UNAVAILABLE,
      muted: !costKnown,
      delta: costDelta,
    },
    {
      key: "analyses",
      label: "Análisis",
      value: formatNumber(month.analyses, numberFormat),
      delta: canCompare
        ? deltaOf(
            month.analyses,
            previous.analyses,
            previousLabel,
            numberFormat,
          )
        : null,
      extra: average,
    },
    {
      key: "archives",
      label: "Guardados",
      value: formatNumber(month.archives, numberFormat),
      delta: canCompare
        ? deltaOf(
            month.archives,
            previous.archives,
            previousLabel,
            numberFormat,
          )
        : null,
    },
  ];

  return (
    <div role="group" aria-label={month.month} style={{ marginTop: 20 }}>
      <h3 style={detailTitleStyle}>{formatMonthLabel(month.month)}</h3>
      {!canCompare && <p className="d-usage-compare-note">{NO_PREVIOUS_MONTH}</p>}
      <dl className="d-usage-totals">
        {metrics.map((metric) => (
          <div key={metric.key} className="d-usage-total">
            <dt className="d-usage-total-k">{metric.label}</dt>
            <dd
              className="d-usage-total-v"
              style={metric.muted ? { color: palette.inkDim } : undefined}
            >
              {metric.value}
            </dd>
            {metric.delta && (
              <p
                className="d-usage-total-d"
                style={{ color: deltaColor(metric.delta.pct) }}
              >
                {metric.delta.text}
              </p>
            )}
            {metric.extra && (
              <p className="d-usage-total-d">{metric.extra}</p>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Monthly consumption (T4, board B5 in T7b.5): the capped cost series and the
 * chosen month's detail.
 *
 * The chart only renders when the series has more than one month: with one
 * month there is no shape to read, and the detail below already says everything
 * that month holds. When it does render, the month has one state and two ways
 * in: the `<select>` lists every returned month and each bar is a real
 * `<button>` with `aria-pressed`, so picking a bar updates the selector and the
 * reverse. The cost never invents a number: when
 * the server could not price every message of a month (`cost_known` false) the
 * card says "costo no disponible" instead of showing a partial sum as if it
 * were the total (S-B5).
 */
export default function UsageCard() {
  const { data, isPending, isFetching, fetchStatus, isError, error, refetch } =
    useUsage();
  const { numberFormat, currencySymbol } = usePreferences();
  const [selected, setSelected] = useState<string | null>(null);
  const state = queryUiState({
    isPending,
    isError,
    isFetching,
    fetchStatus,
    hasData: data !== undefined,
  });
  // T7 (D2): a failed revalidation keeps the old result on screen with the
  // "sin actualizar" marker; only a failed FIRST read is an error card.
  const showsData = state === "ready" || state === "stale";

  const months = data?.months ?? [];
  // Fall back to the newest month when nothing is chosen yet, or when a
  // refetch no longer carries the chosen one.
  const chosen = months.some((m) => m.month === selected)
    ? selected
    : (months[0]?.month ?? null);
  const chosenIndex = months.findIndex((m) => m.month === chosen);
  const shown = chosenIndex >= 0 ? months[chosenIndex] : null;
  // Newest first: the entry after the chosen one is the previous month of the
  // series.
  const previous = chosenIndex >= 0 ? (months[chosenIndex + 1] ?? null) : null;
  // A series of one month is not a chart: the detail below already says
  // everything that month holds, and a lone bar stretched across the width
  // carried no information while squeezing its own label.
  const showsChart = months.length > 1;
  // The legend exists to explain the hatched, unpriced bar. With nothing
  // unpriced it explains nothing, so it does not render.
  const hasUnpricedMonth = months.some((month) => !hasKnownCost(month));
  const maxKnownCost = months.reduce(
    (max, month) =>
      hasKnownCost(month) && month.cost_usd !== null && month.cost_usd > max
        ? month.cost_usd
        : max,
    0,
  );

  return (
    <section style={cardStyle} aria-busy={state === "loading"}>
      {/* Board `.stage-head`: the title and the product's own subtitle. */}
      <div style={stageHeadStyle}>
        <h2 style={titleStyle}>Consumo</h2>
        <p style={hintStyle}>
          Lo que gastaste en tokens y en dinero. El precio se toma del modelo en
          el momento del turno y queda guardado con cada mensaje.
        </p>
      </div>

      {/* F7 (S3/D3/T10): loading, error, offline and empty are four different
          answers. Only a resolved query may render the empty copy; a paused one
          (browser offline) says so with a retry. */}
      {state === "stale" && <StaleDataNotice onRetry={() => refetch()} />}

      {state === "paused" && (
        <ErrorCard
          variant="warning"
          title="Sin conexión"
          message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
          actionLabel="Reintentar"
          onRetry={() => refetch()}
        />
      )}

      {state === "loading" && <Loading label="Cargando consumo…" />}

      {state === "error" && (
        <ErrorCard
          title="No se pudo cargar el consumo"
          error={error}
          onRetry={() => refetch()}
          actionLabel="Reintentar"
        />
      )}

      {showsData && months.length === 0 && (
        <EmptyState
          title="Todavía no hay consumo."
          message="Cuando uses Datara, aquí verás el detalle mes a mes."
        />
      )}

      {showsData && shown && (
        <>
          {/* Board `.chart-card`: the capped series, its two ways of picking a
              month and — only when there is one to explain — the legend of the
              hatched bar. With a single month the chart has nothing to say and
              does not render at all. */}
          {showsChart && (
            <div className="d-usage-chart">
              {/* The title and the month unit share one row: the title never
                  wraps and the cap sentence sits on its own line below them. */}
              <div className="d-usage-chart-head">
                <h3>Costo por mes</h3>
                <div className="d-usage-chart-pick">
                  <label htmlFor="usage-month" className="d-usage-chart-label">
                    Mes
                  </label>
                  <SelectFrame>
                    <select
                      id="usage-month"
                      className="d-select"
                      value={shown.month}
                      onChange={(event) => setSelected(event.target.value)}
                    >
                      {months.map((month) => (
                        <option key={month.month} value={month.month}>
                          {formatMonthLabel(month.month)}
                        </option>
                      ))}
                    </select>
                  </SelectFrame>
                </div>
              </div>

              <p className="d-usage-chart-hint">
                Doce meses hacia atrás: es toda la serie que existe. Elige un mes
                con el desplegable o tocando su barra.
              </p>

              <div
                className="d-usage-bars"
                role="group"
                aria-label="Costo por mes. Elige un mes tocando su barra o con el desplegable."
                style={{ "--d-usage-cols": months.length } as CSSProperties}
              >
                {months.map((month) => {
                  const known = hasKnownCost(month);
                  const costText =
                    known && month.cost_usd !== null
                      ? formatCost(month.cost_usd, currencySymbol)
                      : "Costo no disponible";
                  return (
                    <button
                      key={month.month}
                      type="button"
                      className={
                        known
                          ? "d-usage-col"
                          : "d-usage-col d-usage-col--unknown"
                      }
                      aria-pressed={month.month === shown.month}
                      aria-label={`${formatMonthLabel(month.month)}: ${costText}`}
                      onClick={() => setSelected(month.month)}
                    >
                      <span
                        aria-hidden="true"
                        className="d-usage-bar"
                        style={{ height: barHeight(month, maxKnownCost) }}
                      />
                      <span aria-hidden="true" className="d-usage-mon">
                        {formatMonthShort(month.month)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {hasUnpricedMonth && (
                <div className="d-usage-legend">
                  <span>
                    <i
                      aria-hidden="true"
                      className="d-usage-swatch d-usage-swatch--sel"
                    />
                    Mes elegido
                  </span>
                  <span>
                    <i
                      aria-hidden="true"
                      className="d-usage-swatch d-usage-swatch--known"
                    />
                    Con costo conocido
                  </span>
                  <span>
                    <i
                      aria-hidden="true"
                      className="d-usage-swatch d-usage-swatch--unknown"
                    />
                    Costo no disponible
                  </span>
                  <span className="d-usage-legend-note">
                    Cada barra es un botón: también se elige con el teclado
                  </span>
                </div>
              )}
            </div>
          )}

          <MonthDetail
            month={shown}
            previous={previous}
            numberFormat={numberFormat}
            currencySymbol={currencySymbol}
          />

          {/* Board `.notice.info`: why a month is priced as a whole or not at
              all (`server/services/sqlite_store.py::usage_months`). */}
          <div className="d-usage-notice" role="note">
            <p className="d-usage-notice-title">
              El costo de un mes es de todos o de ninguno
            </p>
            <p className="d-usage-notice-body">
              Si un solo turno del mes usó un modelo sin precio en la tabla, el
              mes entero dice «costo no disponible» y no se muestra una suma
              parcial. Los tokens de ese turno se cuentan igual.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
