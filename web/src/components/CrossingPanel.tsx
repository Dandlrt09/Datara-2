/* F5 (S5): the crossing panel of the chat screen.
 *
 * The analyst picks two of the session's files, asks Datara to propose the
 * keys and the join kind, confirms (or adjusts) the recipe, and reads how the
 * merge ended. One crossing stays active per session; the server owns the
 * recipe and its imbalance, this panel only shows them.
 *
 * All data comes from `useCrossings` hooks; the panel is a thin, presentational
 * consumer so its behavior is testable through the DOM.
 */
import { useState } from "react";
import { queryUiState } from "../lib/queryState";
import { ErrorCard } from "./ErrorCard";
import { Loading } from "./Loading";
import { SelectFrame } from "./SelectFrame";
import { formatNumber, usePreferences } from "../lib/preferences";
import { palette } from "../design/tokens";
import {
  useConfirmCrossing,
  useCrossing,
  useCrossingFiles,
  useCrossingProfile,
  useDeleteCrossing,
  useProposeCrossing,
  type JoinKind,
} from "../queries/useCrossings";

/** Join kinds in product language; the values are the wire values. */
const JOIN_KINDS: { value: JoinKind; label: string }[] = [
  { value: "inner", label: "Solo las coincidencias" },
  { value: "left", label: "Todas las filas de la izquierda" },
  { value: "right", label: "Todas las filas de la derecha" },
  { value: "outer", label: "Todas las filas de ambos" },
];

/** One refusal copy for every failed crossing request (S5-6). */
const REQUEST_ERROR = "No se pudo guardar el cruce. Prueba de nuevo.";

const NOT_FOUND =
  "El modelo no encontró una columna para cruzar. Elige las columnas a mano.";
const UNAVAILABLE =
  "No se pudo consultar al modelo. Prueba de nuevo o elige las columnas a mano.";

/** S7: the short in-panel guide, one entry per step. Exact product copy
 * (neutral Spanish, tuteo). */
const GUIDE_STEPS = [
  "Elige el archivo izquierdo y el archivo derecho: son los dos que quieres cruzar.",
  "Pulsa «Proponer cruce» y Datara propone por qué columna cruzarlos. Puedes cambiar la columna cuando quieras.",
  "Elige el tipo de cruce: «Solo las coincidencias» deja únicamente las filas que existen en los dos archivos, y «Todas las filas…» conserva las de uno o de los dos lados.",
  "Pulsa «Confirmar cruce»: Datara te dice cuántas filas quedaron en el resultado y cuántas afuera de cada lado. Desde ahí puedes preguntar sobre el cruce.",
];

const GUIDE_NOTE =
  "Siempre hay un cruce activo por sesión: puedes cambiarlo o quitarlo cuando quieras.";

/** Dim field label shared by the picker's selects (board 06 `.row label`). */
const LABEL_STYLE = { color: palette.inkDim, fontSize: 13 };

/** The off state's two reasons. The next action differs by what is missing:
 * "adjunta otro" reads wrong when there is no file yet. */
const OFF_HINT_ONE =
  "Necesitas al menos dos archivos en esta sesión para cruzar. Adjunta otro y se habilita.";
const OFF_HINT_ZERO =
  "Necesitas al menos dos archivos en esta sesión para cruzar. Adjunta el primero y se habilita.";

/* F7 (S3/D3): the two reads behind this panel say what they are doing. A slow
 * load is not "no crossing", and a failed one is not "no crossing" either. */
const LOADING_FILES = "Cargando archivos del cruce…";
const LOADING_CROSSING = "Cargando cruce…";
const QUERY_ERROR_TITLE = "No se pudo cargar el cruce";

/** Column names of a profile payload, defensively read. */
function columnNames(profile: { schema?: { columns?: { name: string }[] } } | undefined) {
  return (profile?.schema?.columns ?? []).map((column) => column.name);
}

export default function CrossingPanel({
  sessionId,
}: {
  sessionId: string | null;
}) {
  const { numberFormat } = usePreferences();

  const filesQuery = useCrossingFiles(sessionId);
  const crossingQuery = useCrossing(sessionId);

  const [open, setOpen] = useState(false);
  // S7: the inline help is closed until the analyst asks for it.
  const [guideOpen, setGuideOpen] = useState(false);
  const [leftFileId, setLeftFileId] = useState<number | null>(null);
  const [rightFileId, setRightFileId] = useState<number | null>(null);
  const [leftKey, setLeftKey] = useState("");
  const [rightKey, setRightKey] = useState("");
  const [how, setHow] = useState<JoinKind>("inner");
  const [proposalLine, setProposalLine] = useState<string | null>(null);
  const [proposalReason, setProposalReason] = useState<string | null>(null);
  const [imbalance, setImbalance] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const leftProfile = useCrossingProfile(leftFileId);
  const rightProfile = useCrossingProfile(rightFileId);

  const propose = useProposeCrossing(sessionId);
  const confirm = useConfirmCrossing(sessionId);
  const remove = useDeleteCrossing(sessionId);

  const files = filesQuery.data ?? [];
  // One failure surface for both reads: a swallowed query error renders as an
  // empty panel, telling the analyst "there is no crossing" when the truth is
  // "the request failed" (D3). F7 (T10) adds the offline (paused) answer, which
  // must not read as "there is no crossing" either.
  //
  // A retry re-runs only the read that failed (R4-2 / R3-suggestion-1 /
  // R2-crossing-retry-both): re-running a healthy read doubles the retry
  // traffic for nothing. An offline pause stalls both reads, so its retry
  // re-runs both.
  const retryFiles = () => void filesQuery.refetch();
  const retryCrossing = () => void crossingQuery.refetch();
  const retryBoth = () => {
    retryFiles();
    retryCrossing();
  };
  const filesState = queryUiState({
    isPending: filesQuery.isPending,
    isError: filesQuery.isError,
    isFetching: filesQuery.isFetching,
    fetchStatus: filesQuery.fetchStatus,
  });
  const crossingState = queryUiState({
    isPending: crossingQuery.isPending,
    isError: crossingQuery.isError,
    isFetching: crossingQuery.isFetching,
    fetchStatus: crossingQuery.fetchStatus,
  });

  if (!sessionId) return null;

  if (filesState === "error") {
    return (
      <div className="d-crossing" data-testid="crossing-panel">
        <ErrorCard
          title={QUERY_ERROR_TITLE}
          error={filesQuery.error}
          onRetry={retryFiles}
        />
      </div>
    );
  }

  if (filesState === "paused") {
    return (
      <div className="d-crossing" data-testid="crossing-panel">
        <ErrorCard
          variant="warning"
          title="Sin conexión"
          message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
          actionLabel="Reintentar"
          onRetry={retryBoth}
        />
      </div>
    );
  }

  if (filesState === "loading") {
    return (
      <div className="d-crossing" data-testid="crossing-panel">
        <Loading label={LOADING_FILES} />
      </div>
    );
  }

  // A disabled files read has nothing to cross: render nothing.
  if (filesState === "idle") return null;

  const canCross = files.length >= 2;

  // The bar is always present once the files read resolved. The resting row is
  // one quiet control, not two boxed buttons: a small monochrome merge icon,
  // "Cruzar archivos" with a chevron that points down and rotates when open,
  // and "¿Cómo funciona?" as a ghost link.
  const bar = (
    <div className="d-crossing-bar">
      <svg
        className="d-crossing-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="6" cy="18" r="2.5" />
        <circle cx="18" cy="12" r="2.5" />
        <path d="M8.5 6.8 15.5 11M8.5 17.2 15.5 13" />
      </svg>
      <button
        type="button"
        className="d-crossing-toggle"
        aria-expanded={canCross && open}
        disabled={!canCross}
        onClick={() => setOpen((value) => !value)}
      >
        <span>Cruzar archivos</span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <button
        type="button"
        className="d-crossing-link"
        aria-expanded={guideOpen}
        onClick={() => setGuideOpen((value) => !value)}
      >
        ¿Cómo funciona?
      </button>
    </div>
  );

  // S7: the inline help is closed until the analyst asks for it, and it stays
  // reachable while the crossing control is off.
  const guide = guideOpen && (
    <div className="d-crossing-guide">
      <p className="d-crossing-guide-title">Cómo cruzar dos archivos</p>
      <ol
        style={{
          margin: 0,
          paddingLeft: 20,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        {GUIDE_STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className="d-crossing-guide-note">{GUIDE_NOTE}</p>
      <button
        type="button"
        className="d-btn d-btn-secondary"
        onClick={() => setGuideOpen(false)}
      >
        Cerrar
      </button>
    </div>
  );

  // Fewer than two files is no longer a hidden panel (the deliberate F5 null
  // the maintainer reversed): the bar stays visible and OFF, and Datara
  // explains the reason and the next action. "¿Cómo funciona?" stays usable
  // because explaining is always useful.
  if (!canCross) {
    return (
      <div className="d-crossing" data-testid="crossing-panel">
        {bar}
        <p className="d-crossing-hint">
          {files.length === 0 ? OFF_HINT_ZERO : OFF_HINT_ONE}
        </p>
        {guide}
      </div>
    );
  }

  // R4-1: a crossing-only failure must not take the whole panel down. The
  // files read is healthy, so the picker still works and the analyst can keep
  // proposing a crossing; only the active crossing is unknown, which is
  // exactly the state the baseline left them in (active = null).
  const crossingWarning = crossingState === "error" && (
    <ErrorCard
      variant="warning"
      title={QUERY_ERROR_TITLE}
      error={crossingQuery.error}
      actionLabel="Reintentar"
      onRetry={retryCrossing}
    >
      <p style={{ margin: "0 0 12px", color: palette.inkDim }}>
        Puedes seguir eligiendo archivos y proponer un cruce. El cruce activo se
        leerá cuando reintentes.
      </p>
    </ErrorCard>
  );

  if (crossingState === "paused") {
    return (
      <div className="d-crossing" data-testid="crossing-panel">
        <ErrorCard
          variant="warning"
          title="Sin conexión"
          message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
          actionLabel="Reintentar"
          onRetry={retryBoth}
        />
      </div>
    );
  }

  if (crossingState === "loading") {
    return (
      <div className="d-crossing" data-testid="crossing-panel">
        <Loading label={LOADING_CROSSING} />
      </div>
    );
  }

  const active = crossingQuery.data?.crossing ?? null;
  const leftColumns = columnNames(leftProfile.data);
  const rightColumns = columnNames(rightProfile.data);
  const filesPicked = leftFileId !== null && rightFileId !== null;
  const keysPicked = filesPicked && !!leftKey && !!rightKey;

  const handlePropose = async () => {
    if (leftFileId === null || rightFileId === null) return;
    setError(null);
    setProposalLine(null);
    setProposalReason(null);
    try {
      const response = await propose.mutateAsync({
        left_file_id: leftFileId,
        right_file_id: rightFileId,
      });
      const proposal = response.proposal;
      if (proposal) {
        setLeftKey(proposal.left_key);
        setRightKey(proposal.right_key);
        setHow(proposal.how);
        setProposalLine(
          `El modelo propone cruzar por «${proposal.left_key}» = «${proposal.right_key}».`,
        );
        // The model's why is English server prose: secondary detail only.
        setProposalReason(proposal.reason);
      } else if (response.code === "proposal_not_found") {
        // Nothing usable came out: let the analyst pick the columns by hand.
        setLeftKey("");
        setRightKey("");
        setProposalLine(NOT_FOUND);
      } else {
        // proposal_unavailable, or an unknown code: offer a retry.
        setProposalLine(UNAVAILABLE);
      }
    } catch {
      setError(REQUEST_ERROR);
    }
  };

  const handleConfirm = async () => {
    if (leftFileId === null || rightFileId === null || !leftKey || !rightKey) {
      return;
    }
    setError(null);
    setImbalance(null);
    try {
      const confirmed = await confirm.mutateAsync({
        left_file_id: leftFileId,
        right_file_id: rightFileId,
        left_key: leftKey,
        right_key: rightKey,
        how,
      });
      const d = confirmed.diagnostics;
      setImbalance(
        `${formatNumber(d.result_rows, numberFormat)} filas en el resultado · ` +
          `${formatNumber(d.matched_rows, numberFormat)} coincidencias · ` +
          `${formatNumber(d.left_only_rows, numberFormat)} quedaron afuera de «${confirmed.left_filename}» · ` +
          `${formatNumber(d.right_only_rows, numberFormat)} quedaron afuera de «${confirmed.right_filename}».`,
      );
    } catch {
      setError(REQUEST_ERROR);
    }
  };

  const handleDelete = async () => {
    setError(null);
    try {
      await remove.mutateAsync();
    } catch {
      setError(REQUEST_ERROR);
    }
  };

  return (
    <div className="d-crossing" data-testid="crossing-panel">
      {bar}

      {crossingWarning}

      {guide}

      {active && (
        <div style={{ marginTop: 8 }}>
          <p style={{ margin: 0 }}>
            {`Cruce activo: «${active.left_filename}» y «${active.right_filename}» por «${active.left_key}» = «${active.right_key}»`}
          </p>
          {/* The stored recipe carries no counts and they are never
              re-measured on load, so no numbers are shown here. */}
          <button
            type="button"
            className="d-btn d-btn-secondary"
            onClick={handleDelete}
          >
            Quitar cruce
          </button>
        </div>
      )}

      {open && (
        <div
          style={{
            marginTop: 8,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxWidth: 640,
          }}
        >
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <label htmlFor="crossing-left-file" style={LABEL_STYLE}>
              Archivo izquierdo
            </label>
            <SelectFrame>
              <select
                id="crossing-left-file"
                className="d-select"
                value={leftFileId ?? ""}
                onChange={(event) => {
                  setLeftFileId(
                    event.target.value ? Number(event.target.value) : null,
                  );
                  setLeftKey("");
                }}
              >
                <option value="">Elige un archivo</option>
                {files.map((file) => (
                  <option key={file.id} value={file.id}>
                    {file.filename}
                  </option>
                ))}
              </select>
            </SelectFrame>

            <label htmlFor="crossing-right-file" style={LABEL_STYLE}>
              Archivo derecho
            </label>
            <SelectFrame>
              <select
                id="crossing-right-file"
                className="d-select"
                value={rightFileId ?? ""}
                onChange={(event) => {
                  setRightFileId(
                    event.target.value ? Number(event.target.value) : null,
                  );
                  setRightKey("");
                }}
              >
                <option value="">Elige un archivo</option>
                {files.map((file) => (
                  <option key={file.id} value={file.id}>
                    {file.filename}
                  </option>
                ))}
              </select>
            </SelectFrame>
          </div>

          <div>
            <button
              type="button"
              className="d-btn d-btn-secondary"
              onClick={handlePropose}
              disabled={!filesPicked}
            >
              Proponer cruce
            </button>
          </div>

          {proposalLine && <p style={{ margin: 0 }}>{proposalLine}</p>}
          {proposalReason && (
            <p style={{ margin: 0, color: palette.inkDim, fontSize: 12.5 }}>
              {proposalReason}
            </p>
          )}

          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <label htmlFor="crossing-left-key" style={LABEL_STYLE}>
              Columna del archivo izquierdo
            </label>
            <SelectFrame>
              <select
                id="crossing-left-key"
                className="d-select"
                value={leftKey}
                onChange={(event) => setLeftKey(event.target.value)}
              >
                <option value="">Elige una columna</option>
                {leftColumns.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </SelectFrame>

            <label htmlFor="crossing-right-key" style={LABEL_STYLE}>
              Columna del archivo derecho
            </label>
            <SelectFrame>
              <select
                id="crossing-right-key"
                className="d-select"
                value={rightKey}
                onChange={(event) => setRightKey(event.target.value)}
              >
                <option value="">Elige una columna</option>
                {rightColumns.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </SelectFrame>
          </div>

          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <label htmlFor="crossing-how" style={LABEL_STYLE}>
              Tipo de cruce
            </label>
            <SelectFrame>
              <select
                id="crossing-how"
                className="d-select"
                value={how}
                onChange={(event) => setHow(event.target.value as JoinKind)}
              >
                {JOIN_KINDS.map((kind) => (
                  <option key={kind.value} value={kind.value}>
                    {kind.label}
                  </option>
                ))}
              </select>
            </SelectFrame>
          </div>

          <div>
            <button
              type="button"
              className="d-btn d-btn-primary"
              onClick={handleConfirm}
              disabled={!keysPicked}
            >
              Confirmar cruce
            </button>
          </div>

          {imbalance && (
            <p role="status" style={{ margin: 0 }}>
              {imbalance}
            </p>
          )}
          {error && (
            <p role="alert" style={{ margin: 0, color: palette.errorText }}>
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
