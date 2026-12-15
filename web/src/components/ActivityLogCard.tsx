import { useActivity, type ActivityEvent } from "../queries/useActivity";
import {
  formatNumber,
  formatTimestamp,
  usePreferences,
} from "../lib/preferences";
import { queryUiState } from "../lib/queryState";
import { Loading } from "./Loading";
import { EmptyState } from "./EmptyState";
import { ErrorCard } from "./ErrorCard";
import { StaleDataNotice } from "./StaleDataNotice";
import { font, palette, radius, text } from "../design/tokens";

/* Dark Cockpit (T7b.4). The board `07-bitacora.html` draws board B4 inside the
 * stage: a head with the product's own subtitle, one `.totals` grid of five
 * cells and the `.moves` feed. Every number and every row comes from
 * `GET /api/activity`; nothing here widens the data shape. The API returns a
 * fixed feed of ten events, so there is no filter, no pagination and no
 * "ver más", and the three real kinds are the only labels that exist. */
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

/* Board `.totals`: one grid of five cells, separated by the hairline gridline
 * that the grid gap exposes over the gridline-coloured background. */
const totalsStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
  gap: 1,
  background: palette.gridline,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.card,
  overflow: "hidden",
  margin: "0 0 20px",
} as const;

const totalCellStyle = {
  background: palette.surface,
  padding: "12px 14px",
} as const;

const totalKeyStyle = {
  margin: "0 0 4px",
  fontSize: 11,
  lineHeight: "16px",
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  color: palette.inkDim,
} as const;

const totalValueStyle = {
  margin: 0,
  fontFamily: font.mono,
  fontSize: 16,
  lineHeight: "24px",
  fontWeight: 500,
  color: palette.ink,
} as const;

const movesHeadId = "activity-moves-title";

const movesHeadStyle = {
  margin: "0 0 10px",
  ...text.h3,
  color: palette.ink,
} as const;

const movesStyle = {
  listStyle: "none",
  margin: 0,
  padding: 0,
} as const;

const moveRowStyle = {
  display: "flex",
  alignItems: "baseline",
  gap: 10,
  padding: "10px 0",
  borderBottom: `1px solid ${palette.gridline}`,
  ...text.bodySm,
  color: palette.ink,
} as const;

const moveTagStyle = {
  flexShrink: 0,
  fontSize: 11,
  lineHeight: "16px",
  padding: "1px 8px",
  borderRadius: radius.pill,
  color: palette.inkDim,
  background: palette.surfaceRaised,
  border: `1px solid ${palette.borderSubtle}`,
} as const;

const moveTitleStyle = {
  minWidth: 0,
  overflowWrap: "anywhere",
} as const;

const moveWhenStyle = {
  marginLeft: "auto",
  flexShrink: 0,
  fontFamily: font.mono,
  fontSize: 12,
  color: palette.inkDim,
} as const;

const KIND_LABEL: Record<ActivityEvent["kind"], string> = {
  chat: "Chat creado",
  file: "Archivo subido",
  archive: "Análisis guardado",
};

/**
 * Personal activity log (T6, board B4 in T7b.4): this month's totals and the
 * latest events.
 *
 * Everything comes from `GET /api/activity`, computed live from what exists
 * today, so a deleted chat takes its history with it (S6) — the card says so.
 */
export default function ActivityLogCard() {
  const { data, isPending, isFetching, fetchStatus, isError, error, refetch } =
    useActivity();
  const { dateFormat, numberFormat } = usePreferences();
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

  const month = data?.month;
  const events = data?.events ?? [];
  const totals: [string, number][] = month
    ? [
        ["Chats iniciados", month.chats],
        ["Análisis ejecutados", month.analyses],
        ["Archivos subidos", month.files],
        ["Filas procesadas", month.rows],
        ["Análisis guardados", month.archives],
      ]
    : [];

  return (
    <section style={cardStyle} aria-busy={state === "loading"}>
      {/* Board `.stage-head`: the title and the product's own subtitle. */}
      <div style={stageHeadStyle}>
        <h2 style={titleStyle}>Bitácora</h2>
        <p style={hintStyle}>
          Tu actividad de este mes. Refleja lo que existe hoy: si borras un
          chat, también desaparece de aquí.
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

      {state === "loading" && <Loading label="Cargando actividad…" />}

      {state === "error" && (
        <ErrorCard
          title="No se pudo cargar la actividad"
          error={error}
          onRetry={() => refetch()}
          actionLabel="Reintentar"
        />
      )}

      {showsData && (
        <>
          {/* Board `.totals`: one cell per real month field, never a sixth. */}
          <dl style={totalsStyle}>
            {totals.map(([label, value]) => (
              <div key={label} style={totalCellStyle}>
                <dt style={totalKeyStyle}>{label}</dt>
                <dd style={totalValueStyle}>
                  {formatNumber(value, numberFormat)}
                </dd>
              </div>
            ))}
          </dl>

          <h3 id={movesHeadId} style={movesHeadStyle}>
            Últimos movimientos
          </h3>
          {events.length === 0 ? (
            <EmptyState title="Todavía no hay actividad." />
          ) : (
            // The h3 names the fixed feed; the endpoint caps it at ten events,
            // so it carries no filter, no pagination and no "ver más".
            <ul style={movesStyle} aria-labelledby={movesHeadId}>
              {events.map((event, index) => (
                <li
                  key={`${event.kind}-${event.at}-${index}`}
                  style={moveRowStyle}
                >
                  <span style={moveTagStyle}>{KIND_LABEL[event.kind]}</span>
                  <span style={moveTitleStyle}>{event.title}</span>
                  <span style={moveWhenStyle}>
                    {formatTimestamp(event.at, dateFormat)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
