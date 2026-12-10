import { useEffect, useMemo, useState, type CSSProperties } from "react";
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
import { palette, space, radius, text, font } from "../design/tokens";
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

/** Which archives the client-side segmented filter shows. */
type ChatFilter = "all" | "chat" | "orphan";

const CHAT_FILTERS: { value: ChatFilter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "chat", label: "Con chat" },
  { value: "orphan", label: "Sin chat" },
];

/** Warning-family chip for a file name; the system has no shared `.chip`. */
const chipStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  maxWidth: 150,
  padding: "1px 6px",
  borderRadius: radius.sm,
  border: `1px solid ${palette.warning}`,
  background: palette.warningSurface,
  color: palette.warningText,
  fontFamily: font.mono,
  fontSize: 11,
  fontWeight: 500,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

// Secondary, visually subdued chip for the "+N more files" indicator.
const mutedChipStyle: CSSProperties = {
  ...chipStyle,
  border: `1px solid ${palette.borderSubtle}`,
  background: palette.surfaceRaised,
  color: palette.inkDim,
  fontFamily: "inherit",
};

const listErrorTitle = "No se pudieron cargar los análisis";
const detailErrorTitle = "No se pudo cargar el detalle";
const exportErrorCopy = "No se pudo exportar el análisis";

/** The 380px + detail workspace; panels scroll independently. */
const workspaceStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "380px 1fr",
  gap: space.xl,
  alignItems: "stretch",
  height: "calc(100vh - 140px)",
  minHeight: 480,
};

const panelBaseStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.card,
  background: palette.surface,
  overflow: "hidden",
};

const listTopStyle: CSSProperties = {
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  gap: space.sm,
  padding: space.md,
  borderBottom: `1px solid ${palette.borderSubtle}`,
};

const segmentedStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: "flex",
  gap: 2,
  padding: 2,
  background: palette.bgBase,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
};

function segmentStyle(active: boolean): CSSProperties {
  return {
    flex: 1,
    padding: "5px 8px",
    border: 0,
    borderRadius: radius.sm,
    background: active ? palette.surfaceRaised : "transparent",
    color: active ? palette.ink : palette.inkDim,
    fontFamily: "inherit",
    fontSize: 12.5,
    cursor: "pointer",
    boxShadow: active ? `inset 0 0 0 1px ${palette.borderHover}` : "none",
  };
}

const listBodyStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  padding: space.sm,
};

const listFootStyle: CSSProperties = {
  flexShrink: 0,
  padding: `${space.sm}px ${space.md}px`,
  borderTop: `1px solid ${palette.borderSubtle}`,
};

const caveatStyle: CSSProperties = {
  margin: `${space.sm}px 0 0`,
  fontSize: 12,
  color: palette.inkDim,
};

// The client-side filter can hide every loaded row: the listbox unmounts and
// both empty states stay silent, so this block explains the gap and resets it.
const filterEmptyStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: space.sm,
  padding: space.sm,
};

// Second grid cell when the list has data but nothing is selected: keeps the
// 380px/1fr workspace from leaving a bare hole on the right.
const emptyDetailStyle: CSSProperties = {
  ...panelBaseStyle,
  alignItems: "center",
  justifyContent: "center",
  padding: space.xl,
};

const emptyDetailTextStyle: CSSProperties = {
  margin: 0,
  color: palette.inkDim,
  fontSize: 13,
  textAlign: "center",
};

function rowStyle(selected: boolean, hovered: boolean): CSSProperties {
  return {
    display: "block",
    width: "100%",
    textAlign: "left",
    background: selected
      ? palette.accentSubtle
      : hovered
        ? palette.surfaceRaised
        : "none",
    border: 0,
    borderLeft: `2px solid ${selected ? palette.accent : "transparent"}`,
    borderRadius: radius.md,
    padding: "8px 10px",
    marginBottom: 2,
    cursor: "pointer",
    color: palette.ink,
    fontFamily: "inherit",
  };
}

function rowNameStyle(selected: boolean): CSSProperties {
  return {
    display: "block",
    fontSize: 14,
    fontWeight: 500,
    color: selected ? palette.accentSoft : palette.ink,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  };
}

const rowMetaStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: space.sm,
  marginTop: 3,
  fontSize: 12,
  color: palette.inkDim,
  whiteSpace: "nowrap",
};

const detailHeadStyle: CSSProperties = {
  padding: `${space.xl}px ${space.xl}px ${space.lg}px`,
  borderBottom: `1px solid ${palette.gridline}`,
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: space.xl,
};

const detailTitleStyle: CSSProperties = {
  margin: `0 0 ${space.xs}px`,
  ...text.h2,
  color: palette.ink,
};

const detailSummaryStyle: CSSProperties = {
  margin: 0,
  ...text.bodySm,
  color: palette.inkDim,
};

const detailActionsStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  flexWrap: "wrap",
  gap: space.sm,
  flexShrink: 0,
};

const inlineErrorStyle: CSSProperties = {
  margin: `${space.sm}px 0 0`,
  color: palette.errorText,
  fontSize: 13,
};

const factsStyle: CSSProperties = {
  margin: 0,
  padding: `${space.lg}px ${space.xl}px`,
  display: "grid",
  gridTemplateColumns: "repeat(4, 1fr)",
  gap: space.lg,
  borderBottom: `1px solid ${palette.gridline}`,
};

const factLabelStyle: CSSProperties = {
  margin: `0 0 ${space.xs}px`,
  ...text.eyebrow,
  textTransform: "uppercase",
  color: palette.inkDim,
};

const factValueStyle: CSSProperties = {
  margin: 0,
  ...text.numeral,
  fontSize: 15,
  color: palette.ink,
  fontFamily: font.mono,
};

const sectionStyle: CSSProperties = {
  padding: `${space.lg}px ${space.xl}px`,
};

const sectionTitleStyle: CSSProperties = {
  margin: `0 0 ${space.sm}px`,
  ...text.eyebrow,
  textTransform: "uppercase",
  color: palette.inkDim,
  fontWeight: 500,
};

const filesStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
};

const fileChipStyle: CSSProperties = {
  ...chipStyle,
  maxWidth: "none",
};

const linkStyle: CSSProperties = {
  color: palette.accentSoft,
  textDecoration: "none",
  fontSize: 13,
};

export default function ArchiveList() {
  const navigate = useNavigate();
  const { dateFormat } = usePreferences();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [chatFilter, setChatFilter] = useState<ChatFilter>("all");
  const [hoveredId, setHoveredId] = useState<number | null>(null);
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

  // The segmented control filters the already-loaded pages on the client: the
  // server has no chat filter, so the caveat under the list warns about it.
  const visibleArchives = useMemo(
    () =>
      archives.filter((archive) =>
        chatFilter === "all"
          ? true
          : chatFilter === "chat"
            ? archive.chat_session !== null
            : archive.chat_session === null,
      ),
    [archives, chatFilter],
  );

  // Auto-select the first visible archive whenever nothing valid is selected:
  // on first load, after a filter change, and after a delete drops the row.
  useEffect(() => {
    if (
      selectedId !== null &&
      visibleArchives.some((archive) => archive.id === selectedId)
    ) {
      return;
    }
    setSelectedId(
      visibleArchives.length > 0 ? visibleArchives[0].id : null,
    );
  }, [selectedId, visibleArchives]);

  const selectedArchive =
    archives.find((archive) => archive.id === selectedId) ?? null;

  // Exactly ONE detail fetch for the whole screen, keyed by the selection.
  const {
    data: detail,
    error: detailError,
    refetch: refetchDetail,
    isPending: detailPending,
    isFetching: detailFetching,
    fetchStatus: detailFetchStatus,
  } = useArchiveDetail(selectedId);
  const detailState = queryUiState({
    isPending: detailPending,
    isError: !!detailError,
    isFetching: detailFetching,
    fetchStatus: detailFetchStatus,
    hasData: detail !== undefined,
  });

  const hasQuery = debouncedSearch.length > 0;
  const showFilterCaveat = chatFilter !== "all" && hasNextPage;

  const handleReopen = (archive: Archive) => {
    if (archive.chat_session) {
      navigate(`/app/chat/${archive.chat_session}`);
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
      <h1 className="d-page-title">Historial</h1>

      {deleteArchive.isError && (
        <p
          role="alert"
          style={{ color: palette.errorText, marginBottom: space.md }}
        >
          {actionErrorMessage(deleteArchive.error, "No se pudo borrar el análisis")}
        </p>
      )}

      <div style={workspaceStyle}>
        <aside aria-label="Análisis guardados" style={panelBaseStyle}>
          <div style={listTopStyle}>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar análisis…"
              aria-label="Buscar análisis"
              className="d-input"
            />
            <div style={{ display: "flex", alignItems: "center", gap: space.sm }}>
              <div
                role="group"
                aria-label="Filtrar por chat de origen"
                style={segmentedStyle}
              >
                {CHAT_FILTERS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={chatFilter === option.value}
                    onClick={() => setChatFilter(option.value)}
                    style={segmentStyle(chatFilter === option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="d-btn d-btn-secondary d-btn-sm"
                onClick={() => setNewestFirst((value) => !value)}
              >
                {newestFirst ? "Más recientes" : "Más antiguos"}
              </button>
            </div>
          </div>

          <div style={listBodyStyle}>
            {listState === "error" && (
              <ErrorCard
                title={listErrorTitle}
                error={error}
                onRetry={refetch}
                actionLabel="Reintentar"
              />
            )}

            {/* T7 (D2): cached rows stay with the marker; the failed read is
                retried without replacing what the analyst already had. */}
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

            {visibleArchives.length > 0 && (
              <div role="listbox" aria-label="Análisis">
                {visibleArchives.map((archive) => {
                  const [primaryFile, ...extraFiles] = archive.files ?? [];
                  const selected = archive.id === selectedId;
                  return (
                    <button
                      key={archive.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => setSelectedId(archive.id)}
                      onMouseEnter={() => setHoveredId(archive.id)}
                      onMouseLeave={() =>
                        setHoveredId((current) =>
                          current === archive.id ? null : current,
                        )
                      }
                      style={rowStyle(selected, hoveredId === archive.id)}
                    >
                      <span style={rowNameStyle(selected)}>{archive.name}</span>
                      <span style={rowMetaStyle}>
                        {primaryFile && <span style={chipStyle}>{primaryFile}</span>}
                        {extraFiles.length > 0 && (
                          <span style={mutedChipStyle}>+{extraFiles.length}</span>
                        )}
                        <span style={{ marginLeft: "auto" }}>
                          {archive.created_at
                            ? formatTimestamp(archive.created_at, dateFormat)
                            : "—"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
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

            {listShowsData &&
              archives.length > 0 &&
              visibleArchives.length === 0 && (
                <div style={filterEmptyStyle}>
                  <p style={{ margin: 0 }}>
                    Ningún análisis coincide con este filtro.
                  </p>
                  <button
                    type="button"
                    className="d-btn d-btn-secondary d-btn-sm"
                    onClick={() => setChatFilter("all")}
                  >
                    Ver todos
                  </button>
                </div>
              )}

            {showFilterCaveat && (
              <p style={caveatStyle}>
                El filtro se aplica a los análisis ya cargados.
              </p>
            )}
          </div>

          {hasNextPage && (
            <div style={listFootStyle}>
              <button
                type="button"
                className="d-btn d-btn-secondary"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
                style={{ width: "100%" }}
              >
                {isFetchingNextPage ? "Cargando…" : "Cargar más"}
              </button>
            </div>
          )}
        </aside>

        {selectedArchive && (
          <DetailPanel
            key={selectedArchive.id}
            archive={selectedArchive}
            detail={detail}
            detailState={detailState}
            detailError={detailError as Error | null}
            onRetryDetail={refetchDetail}
            onReopen={() => handleReopen(selectedArchive)}
            onRequestDelete={() => setArchiveToDelete(selectedArchive)}
          />
        )}

        {selectedArchive === null && listShowsData && (
          <section style={emptyDetailStyle}>
            <p style={emptyDetailTextStyle}>
              Elige un análisis de la lista para ver su ficha.
            </p>
          </section>
        )}
      </div>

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

function DetailPanel({
  archive,
  detail,
  detailState,
  detailError,
  onRetryDetail,
  onReopen,
  onRequestDelete,
}: {
  archive: Archive;
  detail?: ArchiveDetail;
  detailState: QueryUiState;
  detailError: Error | null;
  onRetryDetail: () => void;
  onReopen: () => void;
  onRequestDelete: () => void;
}) {
  const { numberFormat } = usePreferences();
  // T7 (D2): a failed detail revalidation keeps the cached snapshot with the
  // "sin actualizar" marker; only a failed FIRST read is an error card.
  const detailShowsData = detailState === "ready" || detailState === "stale";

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
    summaryParts.push(
      `${formatNumber(archive.column_count, numberFormat)} columnas`,
    );
  }
  const summary = summaryParts.join(" · ");

  const hasChat = archive.chat_session !== null;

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
    <section style={{ ...panelBaseStyle, overflow: "auto" }}>
      <div style={detailHeadStyle}>
        <div style={{ minWidth: 0, flex: 1 }}>
          {isRenaming ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitRename();
              }}
              style={{ display: "flex", flexDirection: "column", gap: space.sm }}
            >
              <input
                className="d-input"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") cancelRename();
                }}
                autoFocus
                maxLength={200}
                aria-label="Nuevo nombre del análisis"
              />
              <div style={{ display: "flex", gap: space.sm }}>
                <button
                  type="submit"
                  className="d-btn d-btn-primary"
                  disabled={!renameValue.trim() || renameArchive.isPending}
                >
                  Guardar
                </button>
                <button
                  type="button"
                  className="d-btn d-btn-secondary"
                  onClick={cancelRename}
                >
                  Cancelar
                </button>
              </div>
            </form>
          ) : (
            <>
              <h2 style={detailTitleStyle}>{archive.name}</h2>
              {summary && <p style={detailSummaryStyle}>{summary}</p>}
            </>
          )}
          {renameError && (
            <p role="alert" style={inlineErrorStyle}>
              {renameError}
            </p>
          )}
        </div>

        <div style={detailActionsStyle}>
          {hasChat && (
            <button
              type="button"
              className="d-btn d-btn-primary"
              onClick={onReopen}
            >
              Reabrir
            </button>
          )}
          <button
            type="button"
            className={`d-btn ${hasChat ? "d-btn-secondary" : "d-btn-primary"}`}
            onClick={handleExport}
            disabled={isExporting}
          >
            {isExporting ? "Exportando…" : "Exportar"}
          </button>
          {!isRenaming && (
            <button
              type="button"
              className="d-btn d-btn-ghost"
              onClick={startRename}
            >
              Renombrar
            </button>
          )}
          <button
            type="button"
            className="d-btn d-btn-danger"
            onClick={onRequestDelete}
          >
            Borrar
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" style={{ ...inlineErrorStyle, margin: `${space.md}px ${space.xl}px 0` }}>
          {exportErrorCopy}
        </p>
      )}

      {detailState === "error" && (
        <div style={{ padding: `${space.lg}px ${space.xl}px` }}>
          <ErrorCard
            title={detailErrorTitle}
            error={detailError}
            onRetry={onRetryDetail}
            actionLabel="Reintentar"
          />
        </div>
      )}

      {detailState === "paused" && (
        <div style={{ padding: `${space.lg}px ${space.xl}px` }}>
          <ErrorCard
            variant="warning"
            title="Sin conexión"
            message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
            actionLabel="Reintentar"
            onRetry={onRetryDetail}
          />
        </div>
      )}

      {detailState === "loading" && (
        <div style={{ padding: `0 ${space.xl}px` }}>
          <Loading label="Cargando detalle…" />
        </div>
      )}

      {detailState === "stale" && (
        <div style={{ padding: `0 ${space.xl}px` }}>
          <StaleDataNotice onRetry={onRetryDetail} />
        </div>
      )}

      <dl style={factsStyle}>
        <div>
          <dt style={factLabelStyle}>Filas</dt>
          <dd style={factValueStyle}>
            {archive.row_count != null
              ? formatNumber(archive.row_count, numberFormat)
              : "—"}
          </dd>
        </div>
        <div>
          <dt style={factLabelStyle}>Columnas</dt>
          <dd style={factValueStyle}>
            {archive.column_count != null
              ? formatNumber(archive.column_count, numberFormat)
              : "—"}
          </dd>
        </div>
        <div>
          <dt style={factLabelStyle}>Archivos</dt>
          <dd style={factValueStyle}>
            {formatNumber((archive.files ?? []).length, numberFormat)}
          </dd>
        </div>
        <div>
          <dt style={factLabelStyle}>Chat de origen</dt>
          <dd style={{ ...factValueStyle, fontSize: 13 }}>
            {hasChat ? (
              <Link
                to={`/app/chat/${archive.chat_session}`}
                style={linkStyle}
              >
                Abrir chat
              </Link>
            ) : (
              "Sin chat asociado"
            )}
          </dd>
        </div>
      </dl>

      <div style={sectionStyle}>
        <h3 style={sectionTitleStyle}>Archivos</h3>
        <ul style={filesStyle}>
          {(archive.files ?? []).map((file) => (
            <li key={file}>
              <span style={fileChipStyle}>{file}</span>
            </li>
          ))}
        </ul>
      </div>

      {detailShowsData && detail && (
        <div style={sectionStyle}>
          <h3 style={sectionTitleStyle}>Vista previa</h3>
          <ArchiveSnapshot name={archive.name} payload={detail.payload} />
        </div>
      )}
    </section>
  );
}
