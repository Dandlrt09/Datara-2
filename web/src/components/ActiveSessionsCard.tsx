import {
  useActiveSessions,
  useCloseOtherSessions,
  useCloseSession,
} from "../queries/useAuth";
import { describeUserAgent } from "../lib/userAgent";
import { formatTimestamp, usePreferences } from "../lib/preferences";
import { queryUiState } from "../lib/queryState";
import { Loading } from "./Loading";
import { EmptyState } from "./EmptyState";
import { ErrorCard } from "./ErrorCard";
import { StaleDataNotice } from "./StaleDataNotice";
import { palette, radius, text } from "../design/tokens";

/* Dark Cockpit (T7b.7b). The section is the sessions console: the card chrome
 * and the stage head match the sibling cards (Bitácora, Consumo, Preferencias),
 * the current row wears the board's accent pill and the two closing actions are
 * the shared `.d-btn` lanes. Nothing here changes the query, the "esta sesión"
 * rule or either closing flow. */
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

const rowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
  marginTop: 16,
} as const;

const labelStyle = {
  ...text.bodySm,
  color: palette.ink,
  display: "block",
} as const;

const sublabelStyle = {
  ...text.bodySm,
  color: palette.inkDim,
  display: "block",
} as const;

/* Board `.tag`: the current-session pill, accent family, never a new colour. */
const badgeStyle = {
  padding: "1px 8px",
  fontSize: 11,
  lineHeight: "16px",
  borderRadius: radius.pill,
  border: `1px solid ${palette.accentSubtle}`,
  background: palette.accentSubtle,
  color: palette.accentSoft,
  flexShrink: 0,
} as const;

const rowButtonStyle = {
  flexShrink: 0,
} as const;

const footStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: 12,
  marginTop: 20,
} as const;

const statusStyle = {
  ...text.bodySm,
  color: palette.inkDim,
} as const;

/**
 * List of the signed-in user's open sessions (T2.4).
 *
 * Derived from `GET /api/auth/sessions`: each row names the browser and the
 * last real activity, the current row is badged and cannot be closed (D3),
 * and the other rows can be closed one by one or all at once (D7). The list
 * refreshes itself: every close mutation invalidates `["auth", "sessions"]`.
 */
export default function ActiveSessionsCard() {
  const { data, isPending, isFetching, fetchStatus, isError, error, refetch } =
    useActiveSessions();
  const close = useCloseSession();
  const closeOthers = useCloseOtherSessions();
  const { dateFormat } = usePreferences();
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

  const sessions = data?.sessions ?? [];
  const otherSessions = sessions.filter((session) => !session.is_current);
  const hasError = close.isError || closeOthers.isError;

  return (
    <section style={cardStyle} aria-busy={state === "loading"}>
      <div style={stageHeadStyle}>
        <h2 style={titleStyle}>Sesiones activas</h2>
        <p style={hintStyle}>
          Navegadores con la sesión abierta. Cierra los que no reconozcas.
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

      {state === "loading" && <Loading label="Cargando sesiones…" />}

      {state === "error" && (
        <ErrorCard
          title="No se pudieron cargar las sesiones"
          error={error}
          onRetry={() => refetch()}
          actionLabel="Reintentar"
        />
      )}

      {showsData && sessions.length === 0 && (
        <EmptyState
          title="No hay sesiones activas."
          message="Aquí verás los navegadores donde hayas iniciado sesión."
        />
      )}

      {showsData && sessions.map((session) => {
        const label = describeUserAgent(session.user_agent);
        return (
          <div key={session.id} style={rowStyle}>
            <div>
              <span style={labelStyle}>{label}</span>
              <span style={sublabelStyle}>
                Última actividad:{" "}
                {formatTimestamp(session.last_seen_at, dateFormat)}
              </span>
            </div>
            {session.is_current ? (
              <span style={badgeStyle}>Esta sesión</span>
            ) : (
              <button
                type="button"
                aria-label={`Cerrar la sesión en ${label}`}
                onClick={() => close.mutate(session.id)}
                disabled={close.isPending}
                className="d-btn d-btn-ghost"
                style={rowButtonStyle}
              >
                Cerrar
              </button>
            )}
          </div>
        );
      })}

      {showsData && (
      <div style={footStyle}>
        {hasError && (
          <span role="status" style={statusStyle}>
            No se pudo cerrar la sesión. Prueba de nuevo.
          </span>
        )}
        <button
          type="button"
          onClick={() => closeOthers.mutate()}
          disabled={otherSessions.length === 0 || closeOthers.isPending}
          className="d-btn d-btn-secondary"
        >
          Cerrar todas las demás
        </button>
      </div>
      )}
    </section>
  );
}
