import { useCallback, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import { useSessions, useCreateSession } from "../queries/useSessions";
import { useFiles, useFilesGlobal, useUploadFile, useDeleteFile, useProfile, useFileSheets, useRenameFile } from "../queries/useFiles";
import type { UploadedFile } from "../queries/useFiles";
import { ErrorCard, QueryError } from "../components/ErrorCard";
// F7 (S3/T10): the shared state pieces for this screen.
import { queryUiState } from "../lib/queryState";
import { Loading } from "../components/Loading";
import { EmptyState } from "../components/EmptyState";
import { StaleDataNotice } from "../components/StaleDataNotice";
import { SheetPicker } from "../components/SheetPicker";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ProfileTable } from "../components/ProfileTable";
import { FilePrivacySelect } from "../components/PrivacySelect";
import { UPLOAD_ACCEPT_MAP } from "../lib/uploadFormats";
import { usePreferences, formatNumber } from "../lib/preferences";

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

  return (
    <div>
      <h1>Archivos</h1>

      {/* Session picker */}
      <div style={{ marginBottom: 16 }}>
        <label style={{ marginRight: 8 }}>Subir a la sesión:</label>
        <select
          aria-label="Subir a la sesión"
          value={effectiveSessionId ?? ""}
          onChange={(e) => setSelectedSessionId(e.target.value || null)}
          disabled={!hasSessions}
          style={{ padding: "6px 12px", minWidth: 200 }}
        >
          {!hasSessions && <option value="">No hay sesiones disponibles</option>}
          {sessionList.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      </div>

      {/* View filter: explicit and visible, so the two list modes are obvious. */}
      <fieldset style={{ marginBottom: 16, border: "none", padding: 0 }}>
        <legend style={{ marginBottom: 4 }}>Ver archivos:</legend>
        <label style={{ marginRight: 16 }}>
          <input
            type="radio"
            name="files-view"
            value="session"
            checked={viewFilter === "session"}
            onChange={() => setViewFilter("session")}
          />{" "}
          Solo esta sesión
        </label>
        <label>
          <input
            type="radio"
            name="files-view"
            value="all"
            checked={viewFilter === "all"}
            onChange={() => setViewFilter("all")}
          />{" "}
          Todas las sesiones
        </label>
      </fieldset>

      {/* Upload zone */}
      <div
        {...getRootProps()}
        style={{
          border: "2px dashed #ccc",
          borderRadius: 8,
          padding: 32,
          textAlign: "center",
          cursor: hasSessions ? "pointer" : "not-allowed",
          background: isDragActive ? "#e3f2fd" : "transparent",
          marginBottom: 24,
          opacity: hasSessions ? 1 : 0.5,
        }}
      >
        <input {...getInputProps()} disabled={!hasSessions} />
        {!hasSessions ? (
          <div>
            <button
              onClick={handleCreateSession}
              disabled={createSession.isPending}
              style={{
                padding: "12px 24px",
                fontSize: "1em",
                backgroundColor: "#007bff",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: createSession.isPending ? "not-allowed" : "pointer",
                marginBottom: "12px",
              }}
            >
              {createSession.isPending ? "Creando chat…" : "Crear un chat"}
            </button>
            {createSession.isError && (
              <p role="alert" style={{ color: "red", marginTop: "8px" }}>
                No se pudo crear el chat: {(createSession.error as Error)?.message || "Error desconocido"}
              </p>
            )}
            <p style={{ fontSize: "0.9em", color: "#666", marginTop: "8px" }}>
              Crea un chat para subir archivos
            </p>
          </div>
        ) : isDragActive ? (
          <p>Suelta el archivo aquí…</p>
        ) : (
          <p>Arrastra y suelta un archivo CSV, XLSX, JSON o TSV, o haz clic para elegirlo</p>
        )}
      </div>

      {/* In-flight upload status with cancel */}
      {uploadFileMut.isPending && (
        <div role="status" style={{ marginBottom: 16 }}>
          <span style={{ marginRight: 8 }}>Subiendo el archivo…</span>
          <button onClick={handleCancelUpload}>Cancelar</button>
        </div>
      )}

      {/* Upload mutation error */}
      {uploadFileMut.isError && (
        <p
          role="alert"
          style={{ color: uploadAborted ? "#555" : "red", marginBottom: 16 }}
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
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ borderBottom: "2px solid #ccc", padding: 8, textAlign: "left" }}>Nombre</th>
                <th style={{ borderBottom: "2px solid #ccc", padding: 8, textAlign: "left" }}>Formato</th>
                <th style={{ borderBottom: "2px solid #ccc", padding: 8, textAlign: "left" }}>Filas</th>
                <th style={{ borderBottom: "2px solid #ccc", padding: 8, textAlign: "left" }}>Tamaño</th>
                <th style={{ borderBottom: "2px solid #ccc", padding: 8, textAlign: "left" }}>Sesión</th>
                <th style={{ borderBottom: "2px solid #ccc", padding: 8, textAlign: "left" }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <FileRow
                  key={f.id}
                  file={f}
                  onDelete={() => setFileToDelete({ id: f.id, filename: f.filename })}
                  deletePending={deleteFileMut.isPending}
                />
              ))}
            </tbody>
          </table>
        )}
      </QueryError>

      {/* Older-pages affordance: only rendered while the ACTIVE view has
          another page, so each view keeps its own cursor walk. */}
      {activeList.hasMore && (
        <div style={{ marginTop: 12 }}>
          <button
            onClick={() => activeList.loadMore()}
            disabled={activeList.isLoadingMore}
            style={{
              padding: "8px 16px",
              cursor: activeList.isLoadingMore ? "not-allowed" : "pointer",
            }}
          >
            {activeList.isLoadingMore ? "Cargando…" : "Cargar más"}
          </button>
        </div>
      )}

      {/* Delete mutation error */}
      {deleteFileMut.isError && (
        <p role="alert" style={{ color: "red", marginTop: 16 }}>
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
  onDelete,
  deletePending,
}: {
  file: { id: number; filename: string; format: string; row_count?: number | null; size_bytes: number; session_title: string | null; chat_session_id?: string | null; has_profile?: boolean };
  onDelete: () => void;
  deletePending: boolean;
}) {
  const { numberFormat } = usePreferences();
  const { data: profile } = useProfile(file.id);
  const isXlsx = file.format === "xlsx";
  // Lazy per-row sheet list: only fetched when the user opens the picker,
  // so an already-uploaded workbook (possibly pre-F3) can be switched too.
  const [showSheets, setShowSheets] = useState(false);
  const sheetsQuery = useFileSheets(isXlsx ? file.id : null, showSheets);
  const hasMultipleSheets = (sheetsQuery.data?.sheets.length ?? 0) > 1;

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
      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>
        {isRenaming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitRename();
            }}
            style={{ display: "flex", gap: 4, alignItems: "center" }}
          >
            <input
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") cancelRename();
              }}
              autoFocus
              maxLength={255}
              aria-label="Nuevo nombre del archivo"
              style={{ flex: 1, minWidth: 0, padding: "2px 6px", fontSize: "inherit" }}
            />
            <button type="submit" disabled={!renameValue.trim() || renameFile.isPending}>
              Guardar
            </button>
            <button type="button" onClick={cancelRename}>
              Cancelar
            </button>
          </form>
        ) : (
          <>
            {file.filename}
            {file.has_profile === false && (
              <span
                title="Este archivo no tiene perfil y todavía no está listo para el chat"
                style={{
                  marginLeft: 8,
                  padding: "2px 6px",
                  fontSize: "0.75em",
                  borderRadius: 4,
                  background: "#fff3cd",
                  color: "#856404",
                  border: "1px solid #ffeeba",
                }}
              >
                Sin perfil
              </span>
            )}
          </>
        )}
        {renameFile.isError && (
          <p role="alert" style={{ color: "red", margin: "4px 0 0" }}>
            {renameErrorMessage(renameFile.error)}
          </p>
        )}
      </td>
      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>{file.format}</td>
      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>{file.row_count == null ? "—" : formatNumber(file.row_count, numberFormat)}</td>
      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>{formatNumber(file.size_bytes / 1024, numberFormat, 1) + " KB"}</td>
      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>{file.session_title ?? "—"}</td>
      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>
        {isXlsx && (
          <button
            onClick={() => setShowSheets((v) => !v)}
            style={{ marginRight: 8 }}
          >
            {showSheets ? "Ocultar hojas" : "Hojas"}
          </button>
        )}
        {profile && (
          <details>
            <summary>Perfil</summary>
            <ProfileTable profile={profile} />
          </details>
        )}
        {showSheets && sheetsQuery.isLoading && !sheetsQuery.data && (
          <span style={{ marginRight: 8, color: "#777" }}>Leyendo las hojas…</span>
        )}
        {showSheets && sheetsQuery.isError && !sheetsQuery.data && (
          <span style={{ marginRight: 8, color: "red" }}>No se pudieron leer las hojas</span>
        )}
        {showSheets && sheetsQuery.data && !hasMultipleSheets && (
          <span style={{ marginRight: 8, color: "#777" }}>Solo hay una hoja</span>
        )}
        {showSheets && hasMultipleSheets && sheetsQuery.data && (
          <SheetPicker
            fileId={file.id}
            sheets={sheetsQuery.data.sheets}
            currentSheet={sheetsQuery.data.default_sheet}
          />
        )}
        <span style={{ marginRight: 8, whiteSpace: "nowrap" }}>
          <FilePrivacySelect
            fileId={file.id}
            sessionId={file.chat_session_id ?? null}
            filename={file.filename}
          />
        </span>
        <a
          href={`/api/files/${file.id}/download`}
          download={file.filename}
          style={{ marginLeft: 8 }}
        >
          Descargar
        </a>
        <button
          onClick={startRename}
          style={{ marginLeft: 8 }}
        >
          Renombrar
        </button>
        <button
          onClick={onDelete}
          disabled={deletePending}
          style={{ marginLeft: 8, color: "red", cursor: deletePending ? "not-allowed" : "pointer" }}
        >
          Eliminar
        </button>
      </td>
    </tr>
  );
}