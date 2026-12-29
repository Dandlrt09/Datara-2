import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../../lib/api";
import { pickDesktopFolder } from "../../lib/desktopBridge";
import { useDesktopVerb } from "../../lib/desktopShell";
import { queryUiState } from "../../lib/queryState";
import {
  canRequestRestart,
  setRestartPending,
  useBoundedRestart,
} from "../../lib/restartPending";
import { ErrorCard, QueryError } from "../../components/ErrorCard";
import { StaleDataNotice } from "../../components/StaleDataNotice";
import {
  useDataFolder,
  useMoveDataFolder,
  type DataFolderMoveResult,
} from "../../queries/useDataFolder";
import { COPY } from "../setup/copy";
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  CARD,
  FIELD,
  FIELD_LABEL,
  HINT,
  INPUT,
  MONO,
  SECTION_TITLE,
  STATUS_ERROR,
  STATUS_SUCCESS,
  WELL,
} from "./theme";

/** The server's own message for a refused move (S8), so the screen never
 * invents a sentence for a cause the endpoint already named. A response
 * without a message falls back to a plain retry line. */
function moveErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: { message?: string } } | undefined)
      ?.detail;
    if (typeof detail?.message === "string" && detail.message.length > 0) {
      return detail.message;
    }
  }
  return "No se pudo mover la carpeta de datos. Inténtalo de nuevo.";
}

/**
 * The Ajustes section for the data folder (S1): it shows the folder in use,
 * lets the analyst choose another one, and says in plain words what the move
 * does before it does it (S2/S3).
 *
 * The move takes effect on the NEXT boot -- the running process keeps the
 * store it opened at boot -- so a success shows the new folder and a pending
 * restart instead of claiming the app already switched (S7). A refusal shows
 * the server's own Spanish message and leaves the displayed folder untouched.
 *
 * S9: with no folder decided there is nothing to move, and that decision
 * belongs to the first-run gate, so the section does not render at all.
 */
export default function DataFolderSection() {
  const status = useDataFolder();
  const move = useMoveDataFolder();
  const canPickFolder = useDesktopVerb("pick_folder");
  const canRestart = useDesktopVerb("restart");
  const { state: restartState, requestRestart } = useBoundedRestart();
  const [typed, setTyped] = useState("");
  const [moved, setMoved] = useState<DataFolderMoveResult | null>(null);
  const [pickFailed, setPickFailed] = useState(false);

  // The observer's honest state: a failed FIRST read is an error card (there
  // is nothing to show), a failed REVALIDATION keeps the folder on screen
  // behind the stale marker, and a browser offline gives the paused card.
  const state = queryUiState({
    isPending: status.isPending,
    isError: status.isError,
    isFetching: status.isFetching,
    fetchStatus: status.fetchStatus,
    hasData: status.data !== undefined,
  });

  // A successful move leaves this boot waiting for a restart, exactly like the
  // first-run decision: the desktop close guard reads this flag to propose the
  // restart-consistent action. A process restart resets it, which is the moment
  // the new folder was applied.
  useEffect(() => {
    setRestartPending(moved !== null);
  }, [moved]);

  const sectionStyle = { ...CARD, marginTop: 24 };
  const heading = <h2 style={SECTION_TITLE}>Carpeta de datos</h2>;

  // The read failed: the control must not vanish with no reason. The retry
  // refetches the status, on the same card the other surfaces show.
  if (state === "error") {
    return (
      <section style={sectionStyle}>
        {heading}
        <QueryError error={status.error} onRetry={() => void status.refetch()}>
          <></>
        </QueryError>
      </section>
    );
  }

  if (state === "paused") {
    return (
      <section style={sectionStyle}>
        {heading}
        <ErrorCard
          variant="warning"
          title="Sin conexión"
          message="No se pudo consultar la carpeta de datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
          actionLabel="Reintentar"
          onRetry={() => void status.refetch()}
        />
      </section>
    );
  }

  // S9: with no folder decided there is nothing to move, and that decision
  // belongs to the first-run gate. The section does not render at all.
  if (!status.data?.decided) return null;

  const currentPath = status.data.path;

  const onPickFolder = async () => {
    setPickFailed(false);
    const result = await pickDesktopFolder();
    // The picked path lands in the field and the analyst still confirms the
    // move: a copy that rewrites the pointer is not a stray-dialog decision.
    if (result.status === "picked") setTyped(result.path);
    else if (result.status === "failed") setPickFailed(true);
  };

  const onMove = async (event: FormEvent) => {
    event.preventDefault();
    const target = typed.trim();
    if (!target) return;
    try {
      const result = await move.mutateAsync(target);
      setMoved(result);
    } catch {
      // Rendered from move.error below.
    }
  };

  return (
    <section style={sectionStyle}>
      {heading}
      {state === "stale" && (
        <StaleDataNotice onRetry={() => void status.refetch()} />
      )}
      <p style={{ ...HINT, marginBottom: 12 }}>
        Datara guarda aquí la base de datos y los archivos que subes.
      </p>

      <div style={WELL}>
        <span style={{ ...HINT, display: "block", margin: 0 }}>
          En uso ahora
        </span>
        <span style={MONO} lang="en">
          {currentPath}
        </span>
      </div>

      {moved ? (
        <div style={{ marginTop: 16 }}>
          <p role="status" style={STATUS_SUCCESS}>
            Copiamos los datos a <strong lang="en">{moved.path}</strong>. El
            cambio se aplica a partir del próximo arranque: cierra y vuelve a
            abrir Datara. Hasta entonces, la app sigue usando la carpeta
            anterior: <strong lang="en">{moved.previous_path}</strong>.
          </p>
          {canRestart && (
            <button
              type="button"
              style={BUTTON_PRIMARY}
              disabled={!canRequestRestart(restartState)}
              onClick={requestRestart}
            >
              {restartState === "restarting"
                ? COPY.RESTART.PENDING
                : COPY.RESTART.BUTTON}
            </button>
          )}
          {restartState === "refused" && (
            <p style={STATUS_ERROR} role="alert">
              {COPY.RESTART.FAILED}
            </p>
          )}
          {restartState === "unconfirmed" && (
            <p style={STATUS_ERROR} role="alert">
              {COPY.RESTART.UNCONFIRMED}
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={onMove} style={{ marginTop: 16 }}>
          {/* S2/S3 in plain words: what travels, and that the current folder is
              not deleted -- it stays as the backup. */}
          <p style={HINT}>
            Al mover, Datara copia la base de datos (datara.db), su clave
            (.secret_key) y la carpeta uploads/ a la carpeta nueva. La carpeta
            actual no se borra ni se modifica: queda como respaldo.
          </p>
          <p style={HINT}>
            El cambio se aplica a partir del próximo arranque: cierra y vuelve a
            abrir Datara. En esta sesión la app sigue usando la carpeta actual.
          </p>
          <div style={FIELD}>
            <label style={FIELD_LABEL} htmlFor="data-folder-move-path">
              Carpeta nueva
            </label>
            <input
              id="data-folder-move-path"
              style={INPUT}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder={status.data.default_path}
            />
          </div>
          {canPickFolder && (
            <button
              type="button"
              style={BUTTON_SECONDARY}
              onClick={() => void onPickFolder()}
            >
              Elegir carpeta…
            </button>
          )}
          {pickFailed && (
            <p style={STATUS_ERROR} role="alert">
              No se pudo abrir el diálogo de carpetas del sistema. Escribe o
              pega la ruta a mano.
            </p>
          )}
          <button
            type="submit"
            style={{ ...BUTTON_PRIMARY, marginTop: 12 }}
            disabled={move.isPending}
          >
            Mover los datos
          </button>
          {move.error != null && (
            <p style={STATUS_ERROR} role="alert">
              {moveErrorMessage(move.error)}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
