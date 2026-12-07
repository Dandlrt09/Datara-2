import { useCallback, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import { useSessions, useCreateSession } from "../queries/useSessions";
import { useSettings } from "../queries/useSettings";
import { useFiles, useFilesGlobal, useUploadFile, useDeleteFile, useProfile, useFileSheets, useRenameFile } from "../queries/useFiles";
import type { UploadedFile } from "../queries/useFiles";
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

/** Row shape rendered by the table. `FileListItem` already satisfies it; the
 * per-session endpoint returns `FileResponse` (no `session_title` and no
 * `chat_session_id`), so the session view fills both from the selected
 * session. `chat_session_id` scopes the per-row privacy selector. */
type FileRowModel = UploadedFile & {
  session_title: string | null;
  chat_session_id?: string | null;
};

/** The two mutually exclusive list sources. */
type FilesViewFilter = "session" | "all";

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

export default function FilesView() {
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  // Default to the selected session: the user complaint is that the list
  // ignored the session picker. "Todas las sesiones" restores the cross-
  // session management the page already offered.
  const [viewFilter, setViewFilter] = useState<FilesViewFilter>("session");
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
  const globalFiles = useFilesGlobal();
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
        // Select the new session by default
        setSelectedSessionId(newSession.id);
      },
    });
  }, [createSession]);

  // Default to most recent session once sessions load
  const sessionList = sessions.data ?? [];
  const effectiveSessionId = selectedSessionId ?? sessionList[0]?.id ?? null;

  const hasSessions = sessionList.length > 0;

  // Both sources are queried unconditionally so "Todas las sesiones" renders
  // instantly from cache and the AppShell wizard trigger (which shares the
  // global query) is untouched. The session hook disables itself when there is
  // no session to scope to.
  const sessionFiles = useFiles(effectiveSessionId);

  // D6: one active list drives error, loading, pagination and the empty state.
  const activeList = viewFilter === "session" ? sessionFiles : globalFiles;

  const selectedSessionTitle =
    sessionList.find((s) => s.id === effectiveSessionId)?.title ?? null;

  // D5: the session endpoint omits `session_title`; fill it from the selected
  // session so the Session column stays populated in both views.
  // The cross-session list has no data until its first page resolves (and none
  // while it loads or fails), and `rows.length` is read below: keep it an array
  // so a view switch before the first page cannot throw.
  const rows: FileRowModel[] =
    viewFilter === "session"
      ? (sessionFiles.data ?? []).map((f) => ({
          ...f,
          chat_session_id: effectiveSessionId,
          session_title: selectedSessionTitle,
        }))
      : (globalFiles.data ?? []);

  // F7 (T10): resolve the active list's real observer state, so a paused
  // (offline) query is never mistaken for an empty list. T7 (D2): `hasData`
  // gates the "stale" state, and the cached RESULT is what counts -- an empty
  // result that already resolved is still data on screen (D11 says "even an
  // empty result"), so it keeps the empty state with the marker instead of
  // reading as a failed read.
  const activeState = queryUiState({
    isPending: activeList.isPending,
    isError: !!activeList.error,
    isFetching: activeList.isFetching,
    fetchStatus: activeList.fetchStatus,
    hasData: activeList.data !== undefined,
  });
  // T7 (D2): a failed revalidation keeps the cached rows on screen with the
  // "sin actualizar" marker; only a failed FIRST read is an error card.
  const showsData = activeState === "ready" || activeState === "stale";

  const onDrop = useCallback(
    async (accepted: File[]) => {
      if (!accepted.length || !effectiveSessionId) return;
      if (uploadFileMut.isPending) return; // one upload at a time
      const file = accepted[0];
      if (!file) return;
      const controller = new AbortController();
      uploadAbortRef.current = controller;
      setUploadedSheets(null);
      try {
        const result = await uploadFileMut.mutateAsync({
          sessionId: effectiveSessionId,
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
    [effectiveSessionId, uploadFileMut]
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

      {/* Toolbar: the session picker and the view filter. */}
      <div className="d-toolbar">
        <div className="d-field">
          <label htmlFor="files-session">Subir a la sesión:</label>
          <SelectFrame>
            <select
              id="files-session"
              className="d-select"
              aria-label="Subir a la sesión"
              value={effectiveSessionId ?? ""}
              onChange={(e) => setSelectedSessionId(e.target.value || null)}
              disabled={!hasSessions}
            >
              {!hasSessions && <option value="">No hay sesiones disponibles</option>}
              {sessionList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </SelectFrame>
        </div>

        {/* View filter: explicit and visible, so the two list modes are obvious. */}
        <fieldset className="d-radios">
          <legend>Ver archivos:</legend>
          <label className="d-radio">
            <input
              type="radio"
              name="files-view"
              value="session"
              checked={viewFilter === "session"}
              onChange={() => setViewFilter("session")}
            />
            Solo esta sesión
          </label>
          <label className="d-radio">
            <input
              type="radio"
              name="files-view"
              value="all"
              checked={viewFilter === "all"}
              onChange={() => setViewFilter("all")}
            />
            Todas las sesiones
          </label>
        </fieldset>
      </div>

      {/* Upload zone */}
      <div {...getRootProps()} className={dropzoneClass}>
        <input {...getInputProps()} disabled={!hasSessions} />
        <DropzoneIcon />
        {!hasSessions ? (
          <div>
            <button
              type="button"
              onClick={handleCreateSession}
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

      {/* T7 (D2): the cached rows stay on screen with the marker while the
          failed revalidation is retried. */}
      {activeState === "stale" && (
        <StaleDataNotice onRetry={() => activeList.refetch()} />
      )}

      {/* Active view file list (session or all) */}
      <QueryError
        error={activeState === "error" ? activeList.error : null}
        onRetry={() => activeList.refetch()}
      >
        {/* F7 (S3/T10): loading, offline and empty states on the shared pieces;
            the empty state must only render once the query resolved. */}
        {activeState === "paused" && (
          <ErrorCard
            variant="warning"
            title="Sin conexión"
            message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
            actionLabel="Reintentar"
            onRetry={() => activeList.refetch()}
          />
        )}
        {activeState === "loading" && <Loading label="Cargando archivos…" />}
        {showsData && rows.length === 0 && (
          viewFilter === "session"
            ? effectiveSessionId !== null && (
                <EmptyState
                  title="No hay archivos en esta sesión."
                  message="Sube un archivo para empezar a analizarlo."
                />
              )
            : (
                <EmptyState
                  title="Todavía no hay archivos."
                  message="Sube un archivo para empezar a analizarlo."
                />
              )
        )}
        {rows.length > 0 && (
          <div className="d-files-table-scroll">
            <table className="d-files-table">
              <colgroup>
                <col className="d-files-col-nombre" />
                <col className="d-files-col-formato" />
                <col className="d-files-col-filas" />
                <col className="d-files-col-tamano" />
                <col className="d-files-col-sesion" />
                <col className="d-files-col-acciones" />
              </colgroup>
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Formato</th>
                  <th>Filas</th>
                  <th>Tamaño</th>
                  <th>Sesión</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((f, index) => (
                  <FileRow
                    key={f.id}
                    file={f}
                    // The last rendered row opens its menu upward: the table's
                    // scroll container clips the block axis, so a downward
                    // menu is cut off on the last row. Derived from the
                    // rendered list, so it stays right after "Cargar más".
                    menuPlacement={index === rows.length - 1 ? "up" : "down"}
                    onDelete={() => setFileToDelete({ id: f.id, filename: f.filename })}
                    deletePending={deleteFileMut.isPending}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryError>

      {/* Older-pages affordance: only rendered while the ACTIVE view has
          another page, so each view keeps its own cursor walk. */}
      {activeList.hasMore && (
        <div className="d-paginate">
          <button
            type="button"
            onClick={() => activeList.loadMore()}
            disabled={activeList.isLoadingMore}
            className="d-btn d-btn-secondary"
          >
            {activeList.isLoadingMore ? "Cargando…" : "Cargar más"}
          </button>
        </div>
      )}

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

function FileRow({
  file,
  menuPlacement,
  onDelete,
  deletePending,
}: {
  file: { id: number; filename: string; format: string; row_count?: number | null; size_bytes: number; session_title: string | null; chat_session_id?: string | null; has_profile?: boolean };
  /** Where the row menu opens; the last row opens up so the scroll container
   * does not clip it. */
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
      <td>{file.session_title ?? <span className="d-files-dash">—</span>}</td>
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
      </td>
    </tr>
  );
}
