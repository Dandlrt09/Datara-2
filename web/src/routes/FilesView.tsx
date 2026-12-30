import { useCallback, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import { useSessions, useCreateSession } from "../queries/useSessions";
import { useSettings } from "../queries/useSettings";
import { useFiles, useFileGroups, useUploadFile, useDeleteFile, useProfile, useFileSheets, useRenameFile } from "../queries/useFiles";
import type { FileGroup, UploadedFile } from "../queries/useFiles";
import { ErrorCard, QueryError } from "../components/ErrorCard";
// F7 (S3/T10): the shared state pieces for this screen.
import { queryUiState } from "../lib/queryState";
import { Loading } from "../components/Loading";
import { EmptyState } from "../components/EmptyState";
import { StaleDataNotice } from "../components/StaleDataNotice";
import { SheetPicker } from "../components/SheetPicker";
import { ActionMenu } from "../components/ActionMenu";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ProfileTable } from "../components/ProfileTable";
import { FilePrivacySelect } from "../components/PrivacySelect";
import { SelectFrame } from "../components/SelectFrame";
import { UPLOAD_ACCEPT_MAP } from "../lib/uploadFormats";
import { hasDesktopSaveShell, saveDownload } from "../lib/downloadSurface";
import { usePreferences, formatNumber } from "../lib/preferences";

/** Bytes → the per-file cap as the operator set it, in the unit that reads best.
 *
 * The cap is configurable per environment (`DATARA_MAX_UPLOAD_BYTES`), so it is
 * never assumed to be 100 MB: it is whatever the server answered with. */
function formatLimitBytes(bytes: number, numberFormat: "es" | "intl"): string {
  if (bytes < 1024 * 1024) {
    return formatNumber(bytes / 1024, numberFormat, 1) + " KB";
  }
  const mb = bytes / (1024 * 1024);
  return formatNumber(mb, numberFormat, Number.isInteger(mb) ? 0 : 1) + " MB";
}

/**
 * Extract a human-readable message from an ApiError-shaped failure.
 * Falls back through: body.detail (string) -> body.detail.message ->
 * error.message -> a generic Spanish rename message.
 */
function renameErrorMessage(error: unknown): string {
  const fallback = "No se pudo renombrar el archivo";
  if (!error || typeof error !== "object") return fallback;

  const body = (error as { body?: unknown }).body;
  if (body && typeof body === "object") {
    const detail = (body as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (detail && typeof detail === "object") {
      const message = (detail as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message;
    }
  }

  const message = (error as { message?: unknown }).message;
  if (typeof message === "string" && message.trim()) return message;
  return fallback;
}

/** Decorative monochrome format icon (T4). `xlsx` = sheet grid, `json` =
 * braces, anything else (`csv`/`tsv`) = plain grid. The format text beside it
 * stays and carries the meaning; the icon is `aria-hidden`. */
function FormatIcon({ format }: { format: string }) {
  const common = {
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (format === "xlsx") {
    return (
      <svg {...common}>
        <rect x="2.5" y="4.5" width="11" height="9" rx="1.5" />
        <path d="M2.5 7.5h11M2.5 10.5h11M6.7 4.5v9M9.8 4.5v9" />
        <path d="M4.5 4.5V2.6h4" />
      </svg>
    );
  }
  if (format === "json") {
    return (
      <svg {...common}>
        <path d="M6.4 2.8c-1.6 0-2 .9-2 2.1 0 1-.3 1.4-1.4 1.4 1.1 0 1.4.4 1.4 1.4 0 1.2.4 2.1 2 2.1" />
        <path d="M9.6 2.8c1.6 0 2 .9 2 2.1 0 1 .3 1.4 1.4 1.4-1.1 0-1.4.4-1.4 1.4 0 1.2-.4 2.1-2 2.1" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
      <path d="M2.5 6.2h11M2.5 9.8h11M6.7 2.5v11M9.8 2.5v11" />
    </svg>
  );
}

/** Upload mark: an arrow rising out of a folder, monochrome stroke. */
function DropzoneIcon() {
  return (
    <svg
      className="d-dropzone-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8a2 2 0 0 1 2-2h3.5l1.8 2H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      <path d="M12 16v-5.5M9.5 13 12 10.5 14.5 13" />
    </svg>
  );
}

/** Disclosure chevron for a group header; rotates -90° when collapsed (CSS). */
function GroupChevron() {
  return (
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
  );
}

export default function FilesView() {
  // Upload destination (the `Subir a:` select inside the dropzone). Defaults to
  // the most recent session; null until the user picks another one.
  const [selectedUploadSessionId, setSelectedUploadSessionId] = useState<string | null>(null);
  // Which groups are open. `null` means "not touched yet": the most recent
  // group is expanded by default and the rest stay collapsed.
  const [expandedState, setExpandedState] = useState<Set<string> | null>(null);
  // Session filter (the `Ver sesión:` dropdown): the chosen session id, or
  // `""` for `Todas`. It never changes the upload destination.
  const [sessionFilter, setSessionFilter] = useState("");
  // Set right after a multi-sheet upload so the picker can be shown before
  // the user leaves the page; cleared once a sheet is chosen.
  const [uploadedSheets, setUploadedSheets] = useState<{
    fileId: number;
    sheets: string[];
    sheetName: string | null;
  } | null>(null);

  // File awaiting confirmation before the irreversible delete.
  const [fileToDelete, setFileToDelete] = useState<{ id: number; filename: string } | null>(null);

  const sessions = useSessions();
  const groupsQuery = useFileGroups();
  const uploadFileMut = useUploadFile();
  const deleteFileMut = useDeleteFile();
  const createSession = useCreateSession();

  // AbortController for the in-flight upload (Cancel button).
  const uploadAbortRef = useRef<AbortController | null>(null);

  // Handle session creation success - select the new session
  const handleCreateSession = useCallback(() => {
    createSession.mutate(undefined, {
      onSuccess: (newSession) => {
        // The session list will refresh via cache invalidation
        setSelectedUploadSessionId(newSession.id);
      },
    });
  }, [createSession]);

  const sessionList = sessions.data ?? [];
  const hasSessions = sessionList.length > 0;

  // The upload destination defaults to the most recent session (`useSessions`
  // is ordered `updated_at DESC`), independent of what the filter is showing.
  const uploadSessionId = selectedUploadSessionId ?? sessionList[0]?.id ?? null;

  const groups = groupsQuery.data ?? [];
  // `Todas` (`""`) shows every group; a chosen session shows only its own.
  const visibleGroups = sessionFilter
    ? groups.filter((g) => g.session_id === sessionFilter)
    : groups;

  // F7 (T10): resolve the group read's real observer state, so a paused
  // (offline) query is never mistaken for an empty list. T7 (D2): `hasData`
  // gates the "stale" state, and the cached RESULT is what counts.
  const groupsState = queryUiState({
    isPending: groupsQuery.isPending,
    isError: !!groupsQuery.error,
    isFetching: groupsQuery.isFetching,
    fetchStatus: groupsQuery.fetchStatus,
    hasData: groupsQuery.data !== undefined,
  });
  const showsGroups = groupsState === "ready" || groupsState === "stale";

  // The most recent group starts expanded; every other group starts collapsed.
  const defaultExpanded = new Set(
    groups.length > 0 ? [groups[0].session_id] : [],
  );
  // A chosen session is always shown open; `Todas` keeps the default (only
  // the most recent expanded) or the user's own toggles.
  const expanded = sessionFilter
    ? new Set([sessionFilter])
    : expandedState ?? defaultExpanded;

  const toggleGroup = (sessionId: string) => {
    setExpandedState((prev) => {
      const next = new Set(prev ?? expanded);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  };

  const collapseAll = () => setExpandedState(new Set());

  const anyVisibleExpanded = visibleGroups.some((g) =>
    expanded.has(g.session_id),
  );
  // `Ocultar todo` exists only when there is more than one group on screen: a
  // single group has nothing to collapse.
  const showCollapseAll = visibleGroups.length > 1;

  const onDrop = useCallback(
    async (accepted: File[]) => {
      if (!accepted.length || !uploadSessionId) return;
      if (uploadFileMut.isPending) return; // one upload at a time
      const file = accepted[0];
      if (!file) return;
      const controller = new AbortController();
      uploadAbortRef.current = controller;
      setUploadedSheets(null);
      try {
        const result = await uploadFileMut.mutateAsync({
          sessionId: uploadSessionId,
          file,
          signal: controller.signal,
        });
        if (result?.sheets && result.sheets.length > 1) {
          setUploadedSheets({
            fileId: result.id,
            sheets: result.sheets,
            sheetName: result.sheet_name ?? null,
          });
        }
      } catch {
        // The upload error banner below renders the failure.
      }
    },
    [uploadSessionId, uploadFileMut]
  );

  const handleCancelUpload = useCallback(() => {
    uploadAbortRef.current?.abort();
  }, []);

  // The DELETE request only fires after the user confirms in the dialog.
  const handleCancelDelete = useCallback(() => {
    setFileToDelete(null);
  }, []);

  const handleConfirmDelete = useCallback(() => {
    if (!fileToDelete) return;
    deleteFileMut.mutate(fileToDelete.id);
    setFileToDelete(null);
  }, [deleteFileMut, fileToDelete]);

  const uploadError = uploadFileMut.error as Error | null;
  const uploadAborted = uploadFileMut.isError && uploadError?.name === "AbortError";

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: UPLOAD_ACCEPT_MAP,
    maxFiles: 1,
  });

  const dropzoneClass = [
    "d-dropzone",
    hasSessions ? "" : "d-dropzone-off",
    hasSessions && isDragActive ? "d-dropzone-drag" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="d-files">
      <h1 className="d-page-title">Archivos</h1>

      {/* Single tool row: the session dropdown (`Todas` + one option per
          session) and the collapse-all control. The old radios and the
          destination select are gone; the destination moved into the dropzone
          below. With no sessions there is nothing to filter or collapse, so
          the row is not rendered. */}
      {hasSessions && (
        <div className="d-tool-row">
          <label className="d-tool-label" htmlFor="files-session-filter">
            Ver sesión:
          </label>
          <SelectFrame>
            <select
              id="files-session-filter"
              className="d-select"
              value={sessionFilter}
              onChange={(e) => {
                setSessionFilter(e.target.value);
                // `Todas` returns to the default view: every group, only the
                // most recent expanded, never the previous filter's state.
                setExpandedState(null);
              }}
            >
              <option value="">Todas</option>
              {sessionList.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.title}
                </option>
              ))}
            </select>
          </SelectFrame>
          {showCollapseAll && (
            <button
              type="button"
              className="d-btn d-btn-secondary d-tool-hide"
              onClick={collapseAll}
              disabled={!anyVisibleExpanded}
            >
              Ocultar todo
            </button>
          )}
        </div>
      )}

      {/* Upload zone, with the destination inline (`Subir a:`). */}
      <div {...getRootProps()} className={dropzoneClass}>
        <input {...getInputProps()} disabled={!hasSessions} />
        <DropzoneIcon />
        {!hasSessions ? (
          <div>
            <button
              type="button"
              // The dropzone root opens the file dialog on any click that
              // bubbles to it; this call to action lives inside the dropzone,
              // so it stops its own. Today the hidden input is disabled in this
              // state and the click would be a no-op, but the guard keeps the
              // two from colliding the day the input is enabled here.
              onClick={(event) => {
                event.stopPropagation();
                handleCreateSession();
              }}
              disabled={createSession.isPending}
              className="d-btn d-btn-primary d-dropzone-cta"
            >
              {createSession.isPending ? "Creando chat…" : "Crear un chat"}
            </button>
            {createSession.isError && (
              <p role="alert" className="d-alert d-alert-error">
                No se pudo crear el chat: {(createSession.error as Error)?.message || "Error desconocido"}
              </p>
            )}
            <p className="d-dropzone-note">Crea un chat para subir archivos</p>
          </div>
        ) : isDragActive ? (
          <p>Suelta el archivo aquí…</p>
        ) : (
          <p>Arrastra y suelta un archivo CSV, XLSX, JSON o TSV, o haz clic para elegirlo</p>
        )}
        {hasSessions && (
          <div
            className="d-drop-dest"
            // The dropzone root opens the file dialog on ANY click that
            // bubbles to it. The destination lives inside the dropzone (an
            // approved placement), so its clicks stop here: a click elsewhere
            // in the dropzone has no `.d-drop-dest` in its path and still
            // reaches the root.
            onClick={(event) => event.stopPropagation()}
          >
            <label className="d-tool-label" htmlFor="files-upload-dest">
              Subir a:
            </label>
            <SelectFrame>
              <select
                id="files-upload-dest"
                className="d-select"
                aria-label="Subir a"
                value={uploadSessionId ?? ""}
                onChange={(e) => setSelectedUploadSessionId(e.target.value || null)}
              >
                {sessionList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </SelectFrame>
          </div>
        )}
      </div>

      {/* In-flight upload status with cancel */}
      {uploadFileMut.isPending && (
        <div role="status" className="d-strip">
          <span>Subiendo el archivo…</span>
          <button
            type="button"
            onClick={handleCancelUpload}
            className="d-btn d-btn-secondary d-btn-sm"
          >
            Cancelar
          </button>
        </div>
      )}

      {/* Upload mutation error */}
      {uploadFileMut.isError && (
        <p
          role="alert"
          className={`d-alert ${uploadAborted ? "d-alert-muted" : "d-alert-error"}`}
        >
          {uploadAborted
            ? "Se canceló la subida."
            : `No se pudo subir el archivo: ${uploadError?.message ?? "Error desconocido"}`}
        </p>
      )}

      {/* Multi-sheet workbook: warn and let the user pick a sheet right
          after upload, so the first sheet never silently wins. */}
      {uploadedSheets && (
        <SheetPicker
          fileId={uploadedSheets.fileId}
          sheets={uploadedSheets.sheets}
          currentSheet={uploadedSheets.sheetName}
          onSelected={() => setUploadedSheets(null)}
        />
      )}

      {/* T7 (D2): the cached group headers stay on screen with the marker
          while the failed revalidation is retried. */}
      {groupsState === "stale" && (
        <StaleDataNotice onRetry={() => groupsQuery.refetch()} />
      )}

      <QueryError
        error={groupsState === "error" ? groupsQuery.error : null}
        onRetry={() => groupsQuery.refetch()}
      >
        {/* F7 (S3/T10): loading, offline and empty states on the shared pieces;
            the empty state must only render once the query resolved. */}
        {groupsState === "paused" && (
          <ErrorCard
            variant="warning"
            title="Sin conexión"
            message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
            actionLabel="Reintentar"
            onRetry={() => groupsQuery.refetch()}
          />
        )}
        {groupsState === "loading" && <Loading label="Cargando archivos…" />}
        {showsGroups && hasSessions && groups.length === 0 && (
          <EmptyState
            title="Todavía no hay archivos."
            message="Sube un archivo para empezar a analizarlo."
          />
        )}
        {showsGroups && visibleGroups.length > 0 && (
          <div className="d-files-table-scroll">
            {/* The Session column is retired in the grouped view: the header
                says the session once, so its 159px widen `Nombre`
                (369/108/96/122/457 = 1152px). */}
            <table className="d-files-table">
              <colgroup>
                <col className="d-files-col-nombre-wide" />
                <col className="d-files-col-formato" />
                <col className="d-files-col-filas" />
                <col className="d-files-col-tamano" />
                <col className="d-files-col-acciones" />
              </colgroup>
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Formato</th>
                  <th>Filas</th>
                  <th>Tamaño</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              {visibleGroups.map((group) => (
                <FileGroupSection
                  key={group.session_id}
                  group={group}
                  expanded={expanded.has(group.session_id)}
                  onToggle={() => toggleGroup(group.session_id)}
                  onDelete={(f) => setFileToDelete(f)}
                  deletePending={deleteFileMut.isPending}
                />
              ))}
            </table>
          </div>
        )}
      </QueryError>

      {/* Delete mutation error */}
      {deleteFileMut.isError && (
        <p role="alert" className="d-alert d-alert-error">
          No se pudo eliminar el archivo: {(deleteFileMut.error as Error)?.message ?? "Error desconocido"}
        </p>
      )}

      <ConfirmDialog
        open={fileToDelete !== null}
        title="Eliminar archivo"
        message={
          fileToDelete
            ? `¿Eliminar "${fileToDelete.filename}"? Esta acción no se puede deshacer.`
            : ""
        }
        confirmLabel="Eliminar archivo"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />
    </div>
  );
}

/** One collapsible session group: a header `<button>` (with `aria-expanded`
 * and `aria-controls`) over its own paginated file list.
 *
 * The files come from `useFiles(session_id, expanded)`, so each group walks
 * its own cursor, `Cargar más` only advances that group, and a COLLAPSED group
 * issues no request at all (S10: mounting costs one request per expanded
 * group, not one per session). The header count is the exact `file_count` from
 * `GET /api/files/groups`, so a collapsed header is honest without loading a
 * single file; the `puede haber más` note is this group's real `hasMore` and
 * only appears once the group is expanded. */
function FileGroupSection({
  group,
  expanded,
  onToggle,
  onDelete,
  deletePending,
}: {
  group: FileGroup;
  expanded: boolean;
  onToggle: () => void;
  onDelete: (file: { id: number; filename: string }) => void;
  deletePending: boolean;
}) {
  const files = useFiles(group.session_id, expanded);
  const rows = files.data ?? [];
  const regionId = `files-group-${group.session_id}`;
  const countLabel =
    group.file_count === 1 ? "1 archivo" : `${group.file_count} archivos`;
  // "puede haber más" is a property of the LOADED page, so it only makes
  // sense inside an expanded group; a collapsed group has not loaded anything.
  const moreLabel = expanded && files.hasMore ? ", puede haber más" : "";

  return (
    <>
      <tbody>
        <tr className="d-files-group-row">
          <td colSpan={5}>
            <button
              type="button"
              className="d-files-group-head"
              aria-expanded={expanded}
              aria-controls={regionId}
              // The count and the "puede haber más" note travel inside the
              // accessible name, so focusing the header announces both.
              aria-label={`${group.session_title}, ${countLabel}${moreLabel}`}
              onClick={onToggle}
            >
              <GroupChevron />
              {group.session_title}
              <span className="d-files-group-count">{countLabel}</span>
              {expanded && files.hasMore && (
                <span className="d-files-group-note">· puede haber más</span>
              )}
            </button>
          </td>
        </tr>
      </tbody>
      <tbody id={regionId} hidden={!expanded}>
        {expanded && files.isLoading && (
          <tr>
            <td colSpan={5} className="d-files-group-status">
              Cargando los archivos de la sesión…
            </td>
          </tr>
        )}
        {expanded && files.error && !files.data && (
          <tr>
            <td colSpan={5} className="d-files-group-status">
              No se pudieron cargar los archivos.
              <button
                type="button"
                className="d-btn d-btn-secondary d-btn-sm"
                onClick={() => files.refetch()}
              >
                Reintentar
              </button>
            </td>
          </tr>
        )}
        {expanded &&
          rows.map((f, index) => (
            <FileRow
              key={f.id}
              file={{ ...f, chat_session_id: group.session_id }}
              // Per rendered group list: the last row of the group opens its
              // menu upward, so the next group's header cannot paint over it.
              menuPlacement={index === rows.length - 1 ? "up" : "down"}
              onDelete={() => onDelete({ id: f.id, filename: f.filename })}
              deletePending={deletePending}
            />
          ))}
        {expanded && files.hasMore && (
          <tr>
            <td colSpan={5}>
              <div className="d-paginate">
                <button
                  type="button"
                  className="d-btn d-btn-secondary"
                  onClick={() => files.loadMore()}
                  disabled={files.isLoadingMore}
                >
                  {files.isLoadingMore ? "Cargando…" : "Cargar más"}
                </button>
              </div>
            </td>
          </tr>
        )}
      </tbody>
    </>
  );
}

function FileRow({
  file,
  menuPlacement,
  onDelete,
  deletePending,
}: {
  file: UploadedFile & { chat_session_id?: string | null };
  /** Where the row menu opens; the last row of its group opens up so the
   * scroll container does not clip it. */
  menuPlacement: "up" | "down";
  onDelete: () => void;
  deletePending: boolean;
}) {
  const { numberFormat } = usePreferences();
  // The size bar measures against the cap the server resolved, so the row reads
  // the shared settings query (same cached read for every row).
  const { data: settings } = useSettings();
  const { data: profile } = useProfile(file.id);
  const isXlsx = file.format === "xlsx";
  // Lazy per-row sheet list: only fetched when the user opens the picker,
  // so an already-uploaded workbook (possibly pre-F3) can be switched too.
  const [showSheets, setShowSheets] = useState(false);
  // The profile panel is opened from the row menu now, so it needs its own
  // toggle instead of the `<details>` disclosure it used to have.
  const [showProfile, setShowProfile] = useState(false);
  const sheetsQuery = useFileSheets(isXlsx ? file.id : null, showSheets);
  const hasMultipleSheets = (sheetsQuery.data?.sheets.length ?? 0) > 1;

  // Size cell. The number stays the primary, always-true reading; the bar is a
  // decorative second channel. A cap that was absent or non-positive is NOT
  // read as 100 MB -- the cell and the track say the limit is unknown instead.
  const limitBytes =
    typeof settings?.max_upload_bytes === "number" && settings.max_upload_bytes > 0
      ? settings.max_upload_bytes
      : null;
  const sizeText = formatNumber(file.size_bytes / 1024, numberFormat, 1) + " KB";
  const limitText =
    limitBytes === null ? null : formatLimitBytes(limitBytes, numberFormat);
  // Over the cap stays at 100%: the track IS the limit, and the number above
  // already reports the real size.
  const fillShare =
    limitBytes === null ? 0 : Math.min(file.size_bytes / limitBytes, 1) * 100;
  const fillWidth = fillShare < 1 ? fillShare.toFixed(2) : fillShare.toFixed(1);
  const sizeTitle =
    limitText === null
      ? `${sizeText} — límite no disponible`
      : `${sizeText} de ${limitText} — límite por archivo`;

  // Inline rename editor, mirroring the session-rename precedent (ChatView).
  const renameFile = useRenameFile();
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  // H18: where the download landed, or that it did not. A plain tab never sets
  // it: there the anchor navigates, exactly as it shipped before.
  const [downloadMessage, setDownloadMessage] = useState<
    { kind: "saved"; path: string } | { kind: "failed" } | null
  >(null);

  const startRename = () => {
    setRenameValue(file.filename);
    renameFile.reset();
    setIsRenaming(true);
  };

  const cancelRename = () => {
    setIsRenaming(false);
    setRenameValue("");
    renameFile.reset();
  };

  const submitRename = () => {
    const filename = renameValue.trim();
    if (!filename) return;
    renameFile.mutate(
      { fileId: file.id, filename },
      { onSuccess: () => cancelRename() },
    );
  };

  /** Download this file (H18).
   *
   * Inside the desktop window a plain anchor to the endpoint navigates to a
   * `Content-Disposition: attachment` response, and the shell downloads
   * nothing: the bytes have to be fetched and handed to the save dialog. A
   * plain tab keeps the anchor's own navigation, so this path is only taken
   * when the shell can write bytes. */
  async function handleDownload() {
    setDownloadMessage(null);
    try {
      const result = await saveDownload(
        file.filename,
        async () => {
          const response = await fetch(`/api/files/${file.id}/download`, {
            credentials: "same-origin",
          });
          if (!response.ok) {
            throw new Error(`download_failed_${response.status}`);
          }
          return await response.blob();
        },
        () => {
          window.location.assign(`/api/files/${file.id}/download`);
        },
      );
      if (result.status === "saved") {
        setDownloadMessage({ kind: "saved", path: result.path });
      } else if (result.status === "failed") {
        setDownloadMessage({ kind: "failed" });
      }
    } catch {
      setDownloadMessage({ kind: "failed" });
    }
  }

  return (
    <tr>
      <td>
        {isRenaming ? (
          <form
            className="d-rename"
            onSubmit={(e) => {
              e.preventDefault();
              submitRename();
            }}
          >
            <input
              className="d-input d-rename-input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") cancelRename();
              }}
              autoFocus
              maxLength={255}
              aria-label="Nuevo nombre del archivo"
            />
            <button
              type="submit"
              className="d-btn d-btn-secondary d-btn-sm"
              disabled={!renameValue.trim() || renameFile.isPending}
            >
              Guardar
            </button>
            <button
              type="button"
              onClick={cancelRename}
              className="d-btn d-btn-ghost d-btn-sm"
            >
              Cancelar
            </button>
          </form>
        ) : (
          <>
            <span className="d-files-name">{file.filename}</span>
            {file.has_profile === false && (
              <span
                className="d-files-chip"
                title="Este archivo no tiene perfil y todavía no está listo para el chat"
              >
                Sin perfil
              </span>
            )}
          </>
        )}
        {renameFile.isError && (
          <p role="alert" className="d-alert d-alert-error">
            {renameErrorMessage(renameFile.error)}
          </p>
        )}
      </td>
      <td>
        <span className="d-files-format">
          <FormatIcon format={file.format} />
          {file.format}
        </span>
      </td>
      <td className="d-files-num">
        {file.row_count == null ? (
          <span className="d-files-dash">—</span>
        ) : (
          formatNumber(file.row_count, numberFormat)
        )}
      </td>
      <td className="d-files-num d-files-size-cell" title={sizeTitle}>
        <span className="d-files-size-num">{sizeText}</span>
        {limitText === null ? (
          <span className="d-sr-only">, límite desconocido</span>
        ) : (
          <span className="d-files-size-limit">de {limitText}</span>
        )}
        <span
          className={
            "d-files-size-bar" +
            (limitText === null ? " d-files-size-bar-unknown" : "")
          }
          aria-hidden="true"
        >
          {limitText !== null && (
            <i className="d-files-size-fill" style={{ width: `${fillWidth}%` }} />
          )}
        </span>
      </td>
      <td>
        <div className="d-actions">
          <FilePrivacySelect
            fileId={file.id}
            sessionId={file.chat_session_id ?? null}
            filename={file.filename}
            variant="cockpit"
            meter
          />
          <a
            className="d-actions-link d-lane-download"
            href={`/api/files/${file.id}/download`}
            download={file.filename}
            onClick={(event) => {
              // A plain tab keeps the anchor: same-origin cookie, attachment
              // response. Only the desktop shell needs the bytes in hand.
              if (!hasDesktopSaveShell()) return;
              event.preventDefault();
              void handleDownload();
            }}
          >
            Descargar
          </a>
          <button
            type="button"
            className="d-btn d-btn-danger d-lane-delete"
            onClick={onDelete}
            disabled={deletePending}
          >
            Eliminar
          </button>
          {/* The three secondary actions moved out of the row into the real
              menu-button; the same item toggles its inline panel. */}
          <ActionMenu
            label={`Más opciones de ${file.filename}`}
            title={`Más opciones de ${file.filename}`}
            placement={menuPlacement}
            triggerClassName="d-icon-btn d-icon-btn-row"
            items={[
              {
                label: showSheets ? "Ocultar hojas" : "Hojas",
                onSelect: () => setShowSheets((v) => !v),
                disabled: !isXlsx,
              },
              // Always present so the menu keeps the same height on every row;
              // disabled when the file has no profile yet (the `Sin perfil`
              // chip the row already shows).
              {
                label: showProfile ? "Ocultar perfil" : "Perfil",
                onSelect: () => setShowProfile((v) => !v),
                disabled: !profile,
              },
              { label: "Renombrar", onSelect: startRename },
            ]}
          >
            ⋮
          </ActionMenu>
          {showProfile && profile && (
            <div className="d-actions-panel">
              <ProfileTable profile={profile} />
            </div>
          )}
          {showSheets && (
            <div className="d-actions-panel d-sheets">
              {sheetsQuery.isLoading && !sheetsQuery.data && (
                <span className="d-sheets-note">Leyendo las hojas…</span>
              )}
              {sheetsQuery.isError && !sheetsQuery.data && (
                <span className="d-sheets-error">No se pudieron leer las hojas</span>
              )}
              {sheetsQuery.data && !hasMultipleSheets && (
                <span className="d-sheets-note">Solo hay una hoja</span>
              )}
              {showSheets && hasMultipleSheets && sheetsQuery.data && (
                <SheetPicker
                  fileId={file.id}
                  sheets={sheetsQuery.data.sheets}
                  currentSheet={sheetsQuery.data.default_sheet}
                />
              )}
            </div>
          )}
        </div>
        {downloadMessage !== null &&
          (downloadMessage.kind === "saved" ? (
            <p className="d-status" role="status">
              {`Guardado en ${downloadMessage.path}`}
            </p>
          ) : (
            <p className="d-alert d-alert-error" role="alert">
              No se pudo guardar el archivo. Prueba de nuevo.
            </p>
          ))}
      </td>
    </tr>
  );
}
