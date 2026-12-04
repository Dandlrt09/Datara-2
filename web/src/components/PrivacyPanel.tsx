import {
  useCallback,
  useId,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useFocusTrap } from "./WizardOverlay/useFocusTrap";
import {
  usePrivacyPreview,
  useSessionPrivacy,
  useUpdateSessionPrivacy,
  type FilePrivacyEntry,
} from "../queries/usePrivacy";
import {
  PRIVACY_LEVEL_DESCRIPTIONS,
  PRIVACY_LEVEL_EXPOSURE,
  PRIVACY_LEVEL_LABELS,
  PRIVACY_LEVELS,
} from "../lib/privacy";
import type { PrivacyLevel } from "../lib/privacy";
import { FilePrivacySelect, PrivacyLevelSelect } from "./PrivacySelect";
import { queryUiState } from "../lib/queryState";
import { useReducedMotion } from "../lib/useReducedMotion";
import { EmptyState } from "./EmptyState";
import { ErrorCard } from "./ErrorCard";
import { Loading } from "./Loading";
import { StaleDataNotice } from "./StaleDataNotice";
import { elevation, font, palette, radius, space, text } from "../design/tokens";
import { duration, easing, transition } from "../design/motion";

export interface PrivacyPanelProps {
  sessionId: string | null;
  /** Whether the dialog is visible. When false, nothing is rendered. */
  open: boolean;
  onClose: () => void;
}

/** Flat scrim behind the dialog. Dark Cockpit forbids glass on forms. */
const SCRIM_FILL = "rgba(0, 0, 0, 0.5)";

/** "1 archivo" / "3 archivos", shared by the lead and the per-level rows. */
function fileCountLabel(n: number): string {
  return n === 1 ? "1 archivo" : `${n} archivos`;
}

/** The system chevron: points right, rotates a quarter turn when expanded. */
function Chevron({ open, color }: { open: boolean; color: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{
        width: 16,
        height: 16,
        flex: "none",
        color,
        transform: open ? "rotate(90deg)" : "none",
        transition: transition("transform", { durationMs: duration.fast }),
      }}
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

/**
 * Monochrome exposure meter: one dot per unit of detail, decorative on
 * purpose (`aria-hidden`). The select keeps the semantics; the meter only
 * makes the degree of exposure scannable, so it never uses status colour.
 */
function ExposureDots({ level }: { level: PrivacyLevel }) {
  const filled = PRIVACY_LEVEL_EXPOSURE[level];
  return (
    <span
      aria-hidden="true"
      data-filled={filled}
      style={{ display: "inline-flex", gap: 3, alignItems: "center", flex: "none" }}
    >
      {[0, 1, 2, 3].map((index) => (
        <i
          key={index}
          style={
            index < filled
              ? {
                  width: 5,
                  height: 5,
                  borderRadius: radius.pill,
                  background: palette.inkDim,
                }
              : {
                  width: 5,
                  height: 5,
                  borderRadius: radius.pill,
                  background: "transparent",
                  boxShadow: `inset 0 0 0 1px ${palette.borderSubtle}`,
                }
          }
        />
      ))}
    </span>
  );
}

/** Files grouped by the level that actually applies, in the server's order. */
function groupByEffectiveLevel(files: FilePrivacyEntry[]) {
  return PRIVACY_LEVELS.map((level) => ({
    level,
    files: files.filter((file) => file.effective_level === level),
  })).filter((group) => group.files.length > 0);
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: SCRIM_FILL,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: space.gutterLg,
  zIndex: 1000,
};

const panelStyle: CSSProperties = {
  position: "relative",
  width: "90%",
  maxWidth: 560,
  maxHeight: "85vh",
  overflowY: "auto",
  background: palette.surface,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.lg,
  boxShadow: elevation.lg,
  padding: space.gutterLg,
};

const titleStyle: CSSProperties = {
  margin: `0 0 ${space.md}px`,
  color: palette.ink,
  ...text.h2,
};

const leadStyle: CSSProperties = {
  margin: `0 0 ${space.xl}px`,
  color: palette.inkDim,
  ...text.bodySm,
};

const fieldLabelStyle: CSSProperties = {
  display: "block",
  marginBottom: space.sm,
  color: palette.inkDim,
  ...text.bodySm,
};

const levelDescriptionStyle: CSSProperties = {
  margin: `${space.sm}px 0 ${space.xl}px`,
  color: palette.inkDim,
  fontSize: 12,
  lineHeight: "18px",
};

const sectionLabelStyle: CSSProperties = {
  margin: `0 0 ${space.sm}px`,
  color: palette.inkDim,
  textTransform: "uppercase",
  ...text.eyebrow,
};

const legendStyle: CSSProperties = {
  margin: `0 0 ${space.xs}px`,
  color: palette.inkDim,
  fontSize: 12,
  lineHeight: "18px",
};

const fileListStyle: CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: `0 0 ${space.xl}px`,
};

const fileRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: space.sm,
  padding: `${space.md}px 0`,
  borderBottom: `1px solid ${palette.gridline}`,
};

const fileNameStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: palette.ink,
  fontFamily: font.mono,
  ...text.bodySm,
};

const inheritMarkerStyle: CSSProperties = {
  flex: "none",
  color: palette.inkDim,
  ...text.eyebrow,
};

const summaryStyle: CSSProperties = {
  marginTop: space.md,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.card,
  padding: space.lg,
};

const summaryLeadStyle: CSSProperties = {
  margin: `0 0 ${space.md}px`,
  color: palette.ink,
  ...text.body,
};

const summaryListStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: space.md,
};

const summaryRowStyle: CSSProperties = {
  display: "flex",
  gap: space.md,
  alignItems: "flex-start",
  ...text.bodySm,
};

const summaryBodyStyle: CSSProperties = { minWidth: 0 };

const summaryTitleStyle: CSSProperties = { color: palette.ink };

const summaryDescStyle: CSSProperties = {
  color: palette.inkDim,
  fontSize: 12,
  lineHeight: "18px",
};

const warningRowStyle: CSSProperties = {
  ...summaryRowStyle,
  borderLeft: `2px solid ${palette.warning}`,
  paddingLeft: space.md,
  marginLeft: -space.md,
};

const jsonWrapStyle: CSSProperties = {
  marginTop: space.md,
  paddingTop: space.md,
  borderTop: `1px solid ${palette.gridline}`,
};

const previewWrapStyle: CSSProperties = {
  marginTop: space.md,
  background: palette.surfaceSunken,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.md,
  maxHeight: 260,
  overflow: "auto",
};

const previewStyle: CSSProperties = {
  margin: 0,
  padding: `${space.md}px ${space.lg}px`,
  fontFamily: font.mono,
  fontSize: 13,
  lineHeight: "18px",
  whiteSpace: "pre",
};

const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: space.sm,
  marginTop: space.xl,
  paddingTop: space.lg,
  borderTop: `1px solid ${palette.gridline}`,
};

/**
 * Session privacy dialog: the session default, each file's override and the
 * "Ver qué se envía" viewer.
 *
 * Built on the repo's existing `useFocusTrap` and painted with Dark Cockpit
 * tokens (`web/src/design/tokens.ts`): a solid `surface` modal, 1px
 * `border-subtle`, radius 12 and `shadow-lg`, closed by Escape or the Cerrar
 * button. The queries only run while the panel is mounted.
 */
export function PrivacyPanel({ sessionId, open, ...props }: PrivacyPanelProps) {
  if (!open || !sessionId) return null;
  return <PrivacyPanelContent sessionId={sessionId} {...props} />;
}

function PrivacyPanelContent({
  sessionId,
  onClose,
}: {
  sessionId: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const summaryId = useId();
  const jsonId = useId();
  const [showPreview, setShowPreview] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const reducedMotion = useReducedMotion();

  const privacy = useSessionPrivacy(sessionId);
  const updateSession = useUpdateSessionPrivacy();
  // R4-002 / R4-003: the exact outgoing payload is only needed by the JSON
  // layer, so the read fires there and not one level up. Requesting it from
  // the human summary both wasted a round trip (the summary is derived from
  // the session-privacy payload) and hid the read's own loading, error and
  // offline cards behind a disclosure the analyst had not opened yet.
  const preview = usePrivacyPreview(sessionId, showJson);
  // F7 (T10) + T2e: resolve each read honestly. `hasData` separates a failed
  // FIRST read (nothing on screen) from a failed REVALIDATION over cached
  // data, which the repo answers with `stale` instead of an error card.
  const hasData = privacy.data !== undefined;
  const privacyState = queryUiState({
    isPending: privacy.isPending,
    isError: privacy.isError,
    isFetching: privacy.isFetching,
    fetchStatus: privacy.fetchStatus,
    hasData,
  });
  const previewState = queryUiState({
    isPending: preview.isPending,
    isError: preview.isError,
    isFetching: preview.isFetching,
    fetchStatus: preview.fetchStatus,
  });

  // Stable callback so the focus-trap effect does not re-run every render.
  const handleEscape = useCallback(() => onClose(), [onClose]);
  useFocusTrap(dialogRef, closeRef, handleEscape);

  // The API returns the raw string; the closed set keeps it a PrivacyLevel.
  const sessionLevel = (privacy.data?.privacy_level ??
    "full") as PrivacyLevel;
  const files = privacy.data?.files ?? [];
  // T2e: with no data at all the level is unknown, so the panel must not
  // assert one. That covers the first read still in flight, the failed first
  // read and the offline one alike: the old panel read the absent value as
  // "full" and rendered "Completo" with its description, which is a claim it
  // cannot back, and mutating privacy blind must not be possible. Once there
  // is data the field renders again, including on `stale`.
  const hideSessionField = !hasData;

  const levelGroups = groupByEffectiveLevel(files);
  const fullFiles = files.filter((file) => file.effective_level === "full");
  const fullNames = fullFiles.map((file) => file.filename);

  return (
    <div
      style={{
        ...overlayStyle,
        animation: reducedMotion
          ? undefined
          : `d-fade-in ${duration.base}ms ${easing.standard} both`,
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{
          ...panelStyle,
          animation: reducedMotion
            ? undefined
            : `d-rise ${duration.slow}ms ${easing.decelerate} both`,
        }}
      >
        <h2 id={titleId} style={titleStyle}>
          Privacidad
        </h2>
        <p style={leadStyle}>
          Elige qué se envía al proveedor del modelo. Cada archivo puede heredar
          la configuración de la sesión o usar la suya.
        </p>

        {!hideSessionField && (
          <>
            <label style={{ display: "block", marginBottom: space.md }}>
              <span style={fieldLabelStyle}>Nivel de la sesión</span>
              <PrivacyLevelSelect
                label="Nivel de privacidad de la sesión"
                variant="cockpit"
                value={sessionLevel}
                disabled={updateSession.isPending || privacy.isLoading}
                onChange={(level) =>
                  updateSession.mutate({ sessionId, privacyLevel: level })
                }
              />
            </label>
            <p style={levelDescriptionStyle}>
              <strong style={{ color: palette.ink }}>
                {PRIVACY_LEVEL_LABELS[sessionLevel]}
              </strong>
              : {PRIVACY_LEVEL_DESCRIPTIONS[sessionLevel]}
            </p>
          </>
        )}

        <p style={sectionLabelStyle}>Archivos</p>
        {files.length > 0 && (
          <p style={legendStyle}>
            Los puntos muestran cuánto se envía: más puntos, más detalle. El
            nombre con «según la sesión» no tiene nivel propio y sigue al de
            arriba.
          </p>
        )}
        {privacyState === "error" && (
          <ErrorCard
            title="No se pudo cargar la privacidad de la sesión."
            error={privacy.error}
            onRetry={() => void privacy.refetch()}
          />
        )}
        {privacyState === "paused" && (
          <ErrorCard
            variant="warning"
            title="Sin conexión"
            message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
            actionLabel="Reintentar"
            onRetry={() => void privacy.refetch()}
          />
        )}
        {privacyState === "stale" && (
          <StaleDataNotice onRetry={() => void privacy.refetch()} />
        )}
        {privacyState === "loading" && <Loading label="Cargando privacidad…" />}
        {privacyState === "ready" && files.length === 0 && (
          <EmptyState title="No hay archivos en esta sesión." />
        )}
        {/* T2e: data stays on screen whenever it exists (stale included). */}
        {files.length > 0 && (
          <ul style={fileListStyle}>
            {files.map((file) => {
              const effectiveLevel = file.effective_level as PrivacyLevel;
              return (
                <li
                  key={file.file_id}
                  style={{
                    ...fileRowStyle,
                    borderBottom:
                      file.file_id === files[files.length - 1].file_id
                        ? "none"
                        : fileRowStyle.borderBottom,
                  }}
                >
                  <ExposureDots level={effectiveLevel} />
                  <span style={fileNameStyle} title={file.filename}>
                    {file.filename}
                  </span>
                  {file.privacy_level === null && (
                    <span style={inheritMarkerStyle}>según la sesión</span>
                  )}
                  <FilePrivacySelect
                    fileId={file.file_id}
                    sessionId={sessionId}
                    variant="cockpit"
                    filename={file.filename}
                  />
                </li>
              );
            })}
          </ul>
        )}

        {/* T2e / R4-001: the summary is derived from `privacy.data`, so with
            no data it would fall back to an empty list and claim "Se enviarán
            0 archivos al proveedor del modelo" — the same unsupported
            assertion the level field no longer makes. Without data the card
            owns the surface and the viewer is not offered at all. */}
        {hasData && (
          <button
            type="button"
            className="d-btn d-btn-secondary"
            aria-expanded={showPreview}
            aria-controls={summaryId}
            onClick={() => {
              if (showPreview) setShowJson(false);
              setShowPreview(!showPreview);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: space.sm,
            }}
          >
            <Chevron open={showPreview} color={palette.inkDim} />
            <span>
              {showPreview ? "Ocultar qué se envía" : "Ver qué se envía"}
            </span>
          </button>
        )}

        {hasData && showPreview && (
          <div
            id={summaryId}
            style={{
              ...summaryStyle,
              animation: reducedMotion
                ? undefined
                : `d-rise-sm ${duration.base}ms ${easing.decelerate} both`,
            }}
          >
            <p style={summaryLeadStyle}>
              {files.length === 1 ? "Se enviará " : "Se enviarán "}
              <strong style={{ color: palette.ink }}>
                {fileCountLabel(files.length)}
              </strong>{" "}
              al proveedor del modelo.
            </p>
            <ul style={summaryListStyle}>
              {levelGroups.map((group) => (
                <li key={group.level} style={summaryRowStyle}>
                  <ExposureDots level={group.level} />
                  <span style={summaryBodyStyle}>
                    <span style={summaryTitleStyle}>
                      {PRIVACY_LEVEL_LABELS[group.level]} ·{" "}
                      {fileCountLabel(group.files.length)}
                    </span>
                    <br />
                    <span style={summaryDescStyle}>
                      {PRIVACY_LEVEL_DESCRIPTIONS[group.level]}
                    </span>
                  </span>
                </li>
              ))}
              {fullFiles.length > 0 && (
                <li style={warningRowStyle}>
                  <ExposureDots level="full" />
                  <span style={summaryBodyStyle}>
                    <span
                      style={{ ...summaryTitleStyle, color: palette.warningText }}
                    >
                      {fullFiles.length === 1
                        ? "Un archivo se envía completo"
                        : `${fullFiles.length} archivos se envían completos`}
                    </span>
                    <br />
                    <span style={summaryDescStyle}>
                      {fullNames.length === 1
                        ? `${fullNames[0]} incluye valores de muestra y filas. Cámbialo a Agregados o Enmascarado si no lo quieres enviar así.`
                        : `${fullNames.join(", ")} incluyen valores de muestra y filas. Cámbialos a Agregados o Enmascarado si no los quieres enviar así.`}
                    </span>
                  </span>
                </li>
              )}
            </ul>
            <div style={jsonWrapStyle}>
              <button
                type="button"
                aria-expanded={showJson}
                aria-controls={jsonId}
                onClick={() => setShowJson((value) => !value)}
                className="d-link-quiet"
              >
                <Chevron open={showJson} color={palette.inkDim} />
                <span>{showJson ? "Ocultar el JSON" : "Ver como JSON"}</span>
              </button>
              {showJson && (
                <div
                  id={jsonId}
                  style={{
                    ...previewWrapStyle,
                    animation: reducedMotion
                      ? undefined
                      : `d-rise-sm ${duration.base}ms ${easing.decelerate} both`,
                  }}
                >
                  {previewState === "loading" && (
                    <Loading label="Cargando vista previa…" />
                  )}
                  {previewState === "error" && (
                    <ErrorCard
                      title="No se pudo cargar la vista previa."
                      error={preview.error}
                      onRetry={() => void preview.refetch()}
                    />
                  )}
                  {previewState === "paused" && (
                    <ErrorCard
                      variant="warning"
                      title="Sin conexión"
                      message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
                      actionLabel="Reintentar"
                      onRetry={() => void preview.refetch()}
                    />
                  )}
                  {previewState === "ready" && preview.data && (
                    <pre data-testid="privacy-preview" style={previewStyle}>
                      {JSON.stringify(preview.data, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        <div style={footerStyle}>
          <button
            ref={closeRef}
            type="button"
            className="d-btn d-btn-secondary"
            onClick={onClose}
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
