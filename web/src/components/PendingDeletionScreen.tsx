import { useNavigate } from "react-router-dom";
import { useCancelAccountDeletion, useLogout } from "../queries/useAuth";
import { useAppConfig } from "../queries/useAppConfig";
import { formatTimestamp, usePreferences } from "../lib/preferences";

/** Copy for the blocked screen's heading. Exported so the screen and its tests
 * share one string (S7). */
export const PENDING_DELETION_HEADING = "Tu cuenta se eliminará";

/** The wall's body copy, verbatim from board 11 (T7b.6). Exported so the
 * screen and its tests share one string. */
export const PENDING_DELETION_BODY =
  "Mientras esté programado el borrado no puedes usar la app. Puedes cancelarlo para volver a usar tu cuenta, o cerrar sesión: el borrado seguirá programado.";

/** The cancel failure line, verbatim from board 11 (T7b.6). */
export const PENDING_DELETION_CANCEL_ERROR =
  "No se pudo cancelar el borrado. Vuelve a intentarlo.";

/** The wall's closing note (D6): the block runs before the shell's data hooks,
 * so no session, file or model call is opened while it is up. That guarantee is
 * pinned by `LogoutLanding.test.tsx` ("shows the wall and opens no session,
 * file or SSE hook"), not just asserted here.
 *
 * The board's dwell on the build-time mechanics -- "Así está hoy: se entra,
 * pero no se pasa de esta pantalla." -- is an internal note, not user copy, so
 * it lives here instead of on screen. */
export const PENDING_DELETION_FOOT =
  "El bloqueo aparece antes de cargar la app: no se abren sesiones, archivos ni conexión con el modelo.";

export interface PendingDeletionScreenProps {
  /** Scheduled purge deadline, exactly as `GET /api/auth/me` returns it. */
  deadline: string;
}

/**
 * Blocking screen shown while the account is scheduled for deletion (S6/S7).
 *
 * The account cannot be used during the grace period: the only two paths are
 * cancelling the deletion (which returns to the normal app) or signing out
 * (which leaves the schedule untouched, S8). Mounted by `AppShell` *before*
 * the shell's data hooks, so a pending account opens no session/file queries
 * or SSE stream (D6). The deadline is rendered with the user's date-format
 * preference (D7).
 *
 * T7b.6 repaints it as board 11's full-screen wall on the Dark Cockpit tokens.
 * The placement, the endpoints and the two exits do not move.
 */
export function PendingDeletionScreen({ deadline }: PendingDeletionScreenProps) {
  const navigate = useNavigate();
  const config = useAppConfig();
  const { dateFormat } = usePreferences();
  const cancel = useCancelAccountDeletion();
  const logout = useLogout();
  const busy = cancel.isPending || logout.isPending;

  const handleLogout = async () => {
    await logout.mutateAsync();
    // Local mode has no email login (F1/T4): signing out returns to the local
    // landing, which asks for the password because a profile with a scheduled
    // deletion is always locked. An unreadable or still-loading mode falls
    // back to the login, like the other mode-aware landings.
    const landing = config.data?.mode === "local" ? "/first-run" : "/login";
    navigate(landing, { replace: true });
  };

  return (
    <main className="d-wall">
      <div className="d-wall-panel">
        <div className="d-wall-seal" aria-hidden="true">
          <svg
            viewBox="0 0 20 20"
            width={21}
            height={21}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            focusable="false"
          >
            <path d="M4 6h12M8 6V4h4v2M6 6l.7 11h6.6L14 6" />
          </svg>
        </div>

        <h1 className="d-wall-title">{PENDING_DELETION_HEADING}</h1>

        <p className="d-wall-deadline">
          <span className="d-wall-deadline-label">Eliminación programada:</span>{" "}
          <span>{formatTimestamp(deadline, dateFormat)}</span>
        </p>

        <p className="d-wall-body">{PENDING_DELETION_BODY}</p>

        <div className="d-wall-actions">
          <button
            type="button"
            className="d-btn d-btn-primary d-wall-btn"
            onClick={() => cancel.mutate()}
            disabled={busy}
          >
            {cancel.isPending ? "Cancelando…" : "Cancelar el borrado"}
          </button>
          <button
            type="button"
            className="d-btn d-btn-secondary d-wall-btn"
            onClick={handleLogout}
            disabled={busy}
          >
            Cerrar sesión
          </button>
        </div>

        {cancel.error && (
          <p role="alert" className="d-wall-error">
            {PENDING_DELETION_CANCEL_ERROR}
          </p>
        )}

        <p className="d-wall-foot">{PENDING_DELETION_FOOT}</p>
      </div>
    </main>
  );
}
