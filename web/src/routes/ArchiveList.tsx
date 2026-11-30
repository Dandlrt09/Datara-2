import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  useArchives,
  useArchiveDetail,
  useDeleteArchive,
  useRenameArchive,
  type Archive,
  type ArchiveDetail,
} from "../queries/useArchives";
import { ErrorCard } from "../components/ErrorCard";
import { StaleDataNotice } from "../components/StaleDataNotice";
import { queryUiState, type QueryUiState } from "../lib/queryState";
import { Loading } from "../components/Loading";
import { EmptyState } from "../components/EmptyState";
import { ConfirmDialog } from "../components/ConfirmDialog";
import ArchiveSnapshot from "../components/ArchiveSnapshot";
import { colors } from "../design/tokens";
import { usePreferences, formatNumber, formatTimestamp } from "../lib/preferences";
import { api } from "../lib/api";
import {
  archiveToMarkdown,
  archiveMarkdownFilename,
  downloadTextFile,
} from "../lib/archiveMarkdown";

/** Extract a human-readable message from an ApiError-shaped failure, mirroring
 * the file-rename precedent. Falls back to a neutral Spanish message. */
function actionErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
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
  }
  return fallback;
}

const chipStyle = {
  padding: "2px 6px",
  fontSize: "0.75em",
  borderRadius: 4,
  background: "#fff3cd",
  color: "#856404",
  border: "1px solid #ffeeba",
  fontFamily: "inherit",
} as const;

// Secondary, visually subdued chip for the "+N more files" indicator.
const mutedChipStyle = {
  padding: "2px 6px",
  fontSize: "0.75em",
  borderRadius: 4,
  background: "#f5f5f5",
  color: colors.textMuted,
  border: `1px solid ${colors.borderLight}`,
  fontFamily: "inherit",
} as const;

const actionButtonStyle = {
  padding: 0,
  border: "none",
  background: "none",
  color: colors.accent,
  fontSize: 13,
  cursor: "pointer",
} as const;

const dangerActionStyle = {
  ...actionButtonStyle,
  color: colors.danger,
} as const;

const detailToggleStyle = {
  padding: "4px 10px",
  fontSize: 12,
  borderRadius: 6,
  border: `1px solid ${colors.borderLight}`,
  background: "#fff",
  color: colors.textMuted,
  cursor: "pointer",
} as const;

const listErrorTitle = "No se pudieron cargar los análisis";
const detailErrorTitle = "No se pudo cargar el detalle";
const exportErrorCopy = "No se pudo exportar el análisis";

export default function ArchiveList() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [archiveToDelete, setArchiveToDelete] = useState<Archive | null>(null);

  const deleteArchive = useDeleteArchive();

  const order = newestFirst ? "newest" : "oldest";
  const {
    data,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    isPending: listPending,
    isFetching: listFetching,
    fetchStatus: listFetchStatus,
  } = useArchives({ q: debouncedSearch, order });
  // F7 (T10): resolve the real observer state of the list and the single
  // detail read, so a paused (offline) query never reads as empty. T7 (D2):
  // `hasData` gates the "stale" state, a failed revalidation over cached data.
  const listState = queryUiState({
    isPending: listPending,
    isError: !!error,
    isFetching: listFetching,
    fetchStatus: listFetchStatus,
    hasData: data !== undefined,
  });
  // T7 (D2): a failed revalidation keeps the cached rows on screen with the
  // "sin actualizar" marker; only a failed FIRST read is an error card.
  const listShowsData = listState === "ready" || listState === "stale";

  // Debounce the search so each keystroke does not fire a server query. The
  // trimmed value feeds the query key and the order toggle resets to page 1.
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [search]);

  const archives = useMemo(() => data?.pages.flat() ?? [], [data]);

  // Exactly ONE detail fetch for the whole list. `null` disables the query
  // until a card is expanded, which kills the previous per-row N+1.
  const {
    data: detail,
    error: detailError,
    refetch: refetchDetail,
    isPending: detailPending,
    isFetching: detailFetching,
    fetchStatus: detailFetchStatus,
  } = useArchiveDetail(expandedId);
  const detailState = queryUiState({
    isPending: detailPending,
    isError: !!detailError,
    isFetching: detailFetching,
    fetchStatus: detailFetchStatus,
    hasData: detail !== undefined,
  });

  const hasArchives = archives.length > 0;
  const hasQuery = debouncedSearch.length > 0;

  const handleReopen = (archive: Archive) => {
    if (archive.chat_session) {
      navigate(`/app/chat/${archive.chat_session}`);
    } else {
      setExpandedId((current) => (current === archive.id ? null : archive.id));
    }
  };

  const handleConfirmDelete = () => {
    if (!archiveToDelete) return;
    deleteArchive.mutate(archiveToDelete.id, {
      onSettled: () => setArchiveToDelete(null),
    });
  };

  return (
    <div>
      <h1 style={{ margin: "0 0 16px", color: colors.textPrimary }}>Análisis</h1>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar análisis…"
          aria-label="Buscar análisis"
          style={{
            flex: 1,
            maxWidth: 420,
            padding: "8px 12px",
            fontSize: 14,
            borderRadius: 8,
            border: `1px solid ${colors.borderLight}`,
            background: "#fff",
            color: colors.textPrimary,
          }}
        />
        <button
          type="button"
          onClick={() => setNewestFirst((v) => !v)}
          style={{
            padding: "8px 12px",
            fontSize: 13,
            borderRadius: 8,
            border: `1px solid ${colors.borderLight}`,
            background: "#fff",
            color: colors.textMuted,
            cursor: "pointer",
          }}
        >
          {newestFirst ? "Más recientes" : "Más antiguos"}
        </button>
      </div>

      {listState === "error" && (
        <ErrorCard
          title={listErrorTitle}
          error={error}
          onRetry={refetch}
          actionLabel="Reintentar"
        />
      )}

      {/* T7 (D2): cached rows stay with the marker; the failed read is retried
          without replacing what the analyst already had. */}
      {listState === "stale" && <StaleDataNotice onRetry={refetch} />}

      {listState === "paused" && (
        <ErrorCard
          variant="warning"
          title="Sin conexión"
          message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
          actionLabel="Reintentar"
          onRetry={refetch}
        />
      )}

      {listState === "loading" && <Loading label="Cargando análisis…" />}

      {deleteArchive.isError && (
        <p role="alert" style={{ color: colors.dangerText, marginBottom: 12 }}>
          {actionErrorMessage(deleteArchive.error, "No se pudo borrar el análisis")}
        </p>
      )}

      {listShowsData && archives.length === 0 && !hasQuery && (
        <EmptyState title="Sube un archivo y pide un análisis">
          <p style={{ marginTop: 12 }}>
            <Link to="/app/chat">Ir al chat</Link>
          </p>
        </EmptyState>
      )}

      {listShowsData && archives.length === 0 && hasQuery && (
        <EmptyState title="No se encontraron análisis" />
      )}

      {hasArchives && (
        <div>
          {archives.map((a) => {
            const isExpanded = expandedId === a.id;
            return (
              <ArchiveCard
                key={a.id}
                archive={a}
                expanded={isExpanded}
                detail={isExpanded ? detail : undefined}
                detailState={isExpanded ? detailState : "idle"}
                detailError={isExpanded ? (detailError as Error | null) : null}
                onToggleDetail={() => setExpandedId(isExpanded ? null : a.id)}
                onRetryDetail={refetchDetail}
                onReopen={() => handleReopen(a)}
                onRequestDelete={() => setArchiveToDelete(a)}
              />
            );
          })}
        </div>
      )}

      {hasArchives && hasNextPage && (
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage}
            style={{
              ...detailToggleStyle,
              cursor: isFetchingNextPage ? "not-allowed" : "pointer",
            }}
          >
            {isFetchingNextPage ? "Cargando…" : "Cargar más"}
          </button>
        </div>
      )}

      {hasArchives && (
        <p
          style={{
            marginTop: 16,
            fontSize: 13,
            lineHeight: 1.4,
            color: colors.textMuted,
          }}
        >
          Un análisis guarda la conversación, el código y los resultados. Puedes
          reabrirlo y seguir donde lo dejaste.
        </p>
      )}

      <ConfirmDialog
        open={archiveToDelete !== null}
        title="Borrar análisis"
        message={
          archiveToDelete
            ? `Se borrará «${archiveToDelete.name}». Esta acción no se puede deshacer.`
            : ""
        }
        confirmLabel="Borrar"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDelete}
        onCancel={() => setArchiveToDelete(null)}
        pending={deleteArchive.isPending}
      />
    </div>
  );
}

function ArchiveCard({
  archive,
  expanded,
  detail,
  detailState,
  detailError,
  onToggleDetail,
  onRetryDetail,
  onReopen,
  onRequestDelete,
}: {
  archive: Archive;
  expanded: boolean;
  detail?: ArchiveDetail;
  detailState: QueryUiState;
  detailError: Error | null;
  onToggleDetail: () => void;
  onRetryDetail: () => void;
  onReopen: () => void;
  onRequestDelete: () => void;
}) {
  const [primaryFile, ...extraFiles] = archive.files ?? [];
  // T7 (D2): a failed detail revalidation keeps the cached snapshot with the
  // "sin actualizar" marker; only a failed FIRST read is an error card.
  const detailShowsData = detailState === "ready" || detailState === "stale";
  const { numberFormat, dateFormat } = usePreferences();

  const renameArchive = useRenameArchive();
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  const summaryParts: string[] = [];
  if (archive.row_count != null) {
    summaryParts.push(`${formatNumber(archive.row_count, numberFormat)} filas`);
  }
  if (archive.column_count != null) {
    summaryParts.push(`${formatNumber(archive.column_count, numberFormat)} columnas`);
  }
  const summary = summaryParts.join(" · ");

  const startRename = () => {
    setRenameValue(archive.name);
    setRenameError(null);
    renameArchive.reset();
    setIsRenaming(true);
  };

  const cancelRename = () => {
    setIsRenaming(false);
    setRenameValue("");
    setRenameError(null);
    renameArchive.reset();
  };

  const submitRename = () => {
    const name = renameValue.trim();
    if (!name || renameArchive.isPending) return;
    setRenameError(null);
    renameArchive.mutate(
      { id: archive.id, name },
      {
        onSuccess: () => {
          setIsRenaming(false);
          setRenameValue("");
        },
        onError: (error) =>
          setRenameError(
            actionErrorMessage(error, "No se pudo renombrar el análisis"),
          ),
      },
    );
  };

  const handleExport = async () => {
    if (isExporting) return;
    setIsExporting(true);
    setExportError(false);
    try {
      const detailResponse = await api.get<ArchiveDetail>(
        `/api/archives/${archive.id}`,
      );
      downloadTextFile(
        archiveToMarkdown(archive.name, detailResponse.payload),
        archiveMarkdownFilename(archive.name),
      );
    } catch {
      setExportError(true);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      style={{
        border: `1px solid ${colors.borderLight}`,
        borderRadius: 8,
        padding: "16px 20px",
        marginBottom: 12,
        background: "#fff",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        <div style={{ minWidth: 0 }}>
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
                maxLength={200}
                aria-label="Nuevo nombre del análisis"
                style={{ flex: 1, minWidth: 0, padding: "2px 6px", fontSize: "inherit" }}
              />
              <button
                type="submit"
                disabled={!renameValue.trim() || renameArchive.isPending}
              >
                Guardar
              </button>
              <button type="button" onClick={cancelRename}>
                Cancelar
              </button>
            </form>
          ) : (
            <h2
              style={{
                margin: "0 0 6px",
                fontSize: 15,
                color: colors.textPrimary,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {archive.name}
            </h2>
          )}
          {renameError && (
            <p role="alert" style={{ color: colors.dangerText, margin: "4px 0" }}>
              {renameError}
            </p>
          )}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            {primaryFile && <span style={chipStyle}>{primaryFile}</span>}
            {extraFiles.length > 0 && (
              <span style={mutedChipStyle}>+{extraFiles.length}</span>
            )}
            <span style={{ fontSize: 12, color: colors.textMuted }}>
              {archive.created_at
                ? formatTimestamp(archive.created_at, dateFormat)
                : "—"}
            </span>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: 8,
            flexShrink: 0,
          }}
        >
          {summary && (
            <div style={{ fontSize: 13, color: colors.textMuted }}>
              {summary}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <button type="button" onClick={onReopen} style={actionButtonStyle}>
              Reabrir
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={isExporting}
              style={{
                ...actionButtonStyle,
                cursor: isExporting ? "not-allowed" : "pointer",
              }}
            >
              {isExporting ? "Exportando…" : "Exportar"}
            </button>
            <button type="button" onClick={startRename} style={actionButtonStyle}>
              Renombrar
            </button>
            <button
              type="button"
              onClick={onRequestDelete}
              style={dangerActionStyle}
            >
              Borrar
            </button>
          </div>
          {exportError && (
            <p role="alert" style={{ margin: 0, color: colors.dangerText, fontSize: 12 }}>
              {exportErrorCopy}
            </p>
          )}
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <button type="button" onClick={onToggleDetail} style={detailToggleStyle}>
          {expanded ? "Ocultar detalle" : "Ver detalle"}
        </button>
        {expanded && detailState === "error" && (
          <ErrorCard
            title={detailErrorTitle}
            error={detailError}
            onRetry={onRetryDetail}
            actionLabel="Reintentar"
          />
        )}
        {expanded && detailState === "paused" && (
          <ErrorCard
            variant="warning"
            title="Sin conexión"
            message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
            actionLabel="Reintentar"
            onRetry={onRetryDetail}
          />
        )}
        {expanded && detailState === "loading" && (
          <Loading label="Cargando detalle…" />
        )}
        {expanded && detailState === "stale" && (
          <StaleDataNotice onRetry={onRetryDetail} />
        )}
        {expanded && detailShowsData && detail && (
          <ArchiveSnapshot name={archive.name} payload={detail.payload} />
        )}
      </div>
    </div>
  );
}
