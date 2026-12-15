import type { ReactNode } from "react";
import { palette, radius, text } from "../design/tokens";

/* Dark Cockpit (T7b.3). The board `09-exportar-mi-cuenta.html` promises one
 * format and one action: a single button that navigates to the zip endpoint,
 * the list of what the archive contains, and an explicit note that there is
 * nothing to choose or prepare. No format radios and no progress bar: neither
 * ever existed in the product. */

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

const sectionLabelStyle = {
  margin: "0 0 10px",
  ...text.h3,
  color: palette.ink,
} as const;

const itemsStyle = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: 10,
} as const;

const itemStyle = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  ...text.bodySm,
  color: palette.ink,
} as const;

const itemIconStyle = {
  flex: "none",
  marginTop: 3,
  color: palette.success,
} as const;

const noticeStyle = {
  display: "flex",
  alignItems: "flex-start",
  gap: 12,
  margin: "20px 0 0",
  background: palette.infoSurface,
  border: `1px solid ${palette.infoSurface}`,
  borderLeft: `2px solid ${palette.info}`,
  borderRadius: radius.card,
  padding: "12px 14px",
} as const;

const noticeIconStyle = {
  flex: "none",
  marginTop: 2,
  color: palette.infoText,
} as const;

const noticeTitleStyle = {
  margin: "0 0 2px",
  ...text.bodySm,
  fontWeight: 500,
  color: palette.ink,
} as const;

const noticeDetailStyle = {
  margin: 0,
  ...text.bodySm,
  color: palette.inkDim,
} as const;

const footStyle = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  marginTop: 18,
  paddingTop: 16,
  borderTop: `1px solid ${palette.gridline}`,
} as const;

const footHintStyle = {
  margin: "0 auto 0 0",
  ...text.bodySm,
  color: palette.inkDim,
} as const;

/** A check mark, decorative: the list item's own text is the content. */
function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 20 20"
      width={16}
      height={16}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={itemIconStyle}
    >
      <path d="M4.5 10.5 8 14l7.5-8" />
    </svg>
  );
}

/** The informational glyph of the "one format" note. */
function InfoIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 20 20"
      width={18}
      height={18}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={noticeIconStyle}
    >
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9v4.5M10 6.6v.3" />
    </svg>
  );
}

function ArchiveItem({ children }: { children: ReactNode }) {
  return (
    <li style={itemStyle}>
      <CheckIcon />
      <span>{children}</span>
    </li>
  );
}

/** Navigate the browser to the export endpoint. */
export const EXPORT_URL = "/api/export/account";

/**
 * Account export (T5): one button that downloads the whole account as a zip.
 *
 * The click is a real navigation, not a `fetch`: the browser streams the zip
 * straight to disk, so a multi-gigabyte export never gets buffered in a JS
 * `Blob`. The server reads the stored API key back in the same row as the
 * preferences, but the export excludes it (D3), so nothing secret is downloaded.
 */
export default function ExportAccountCard() {
  const handleExport = () => {
    window.location.assign(EXPORT_URL);
  };

  return (
    <section style={cardStyle}>
      <div style={stageHeadStyle}>
        <h2 style={titleStyle}>Exportar mi cuenta</h2>
        <p style={hintStyle}>
          Todo lo tuyo en un solo archivo .zip, armado en este equipo. La
          descarga empieza en el acto: no hay nada que preparar.
        </p>
      </div>

      <h3 style={sectionLabelStyle}>Qué entra</h3>
      <ul style={itemsStyle}>
        <ArchiveItem>
          Chats y mensajes, con los tokens y el costo de cada turno
        </ArchiveItem>
        <ArchiveItem>Los archivos que subiste, tal como los subiste</ArchiveItem>
        <ArchiveItem>Análisis guardados y sus tablas</ArchiveItem>
        <ArchiveItem>Tus preferencias</ArchiveItem>
      </ul>

      <div style={noticeStyle} role="note">
        <InfoIcon />
        <div>
          <p style={noticeTitleStyle}>Un solo formato, y el mismo para todos</p>
          <p style={noticeDetailStyle}>
            No hay formatos que elegir: el .zip trae los datos tal como están
            guardados, listos para volver a leerlos sin Datara.
          </p>
        </div>
      </div>

      <div style={footStyle}>
        <button
          type="button"
          onClick={handleExport}
          className="d-btn d-btn-primary"
        >
          Descargar mi cuenta (.zip)
        </button>
        <span style={footHintStyle}>
          Si tienes muchos archivos, la descarga tarda: no cierres la app
          mientras baja.
        </span>
      </div>
    </section>
  );
}
