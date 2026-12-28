import { useState, type ReactNode } from "react";
import { palette, radius, text } from "../design/tokens";
import { useDataFolder } from "../queries/useDataFolder";
import { saveDownload } from "../lib/downloadSurface";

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
 * The most bytes the desktop save path will push through the pywebview bridge.
 *
 * In the shell the whole zip is buffered into a `Blob`, base64-encoded and
 * serialized as one JSON string; base64 and JavaScript's UTF-16 strings inflate
 * the transient footprint to roughly three times the file size before the shell
 * ever sees it. Past this bound the webview risks running out of memory
 * mid-export, so the card refuses and points at the data folder instead. 32 MiB
 * matches the ceiling the backend already puts on a single serialized payload
 * (`ARCHIVE_PAYLOAD_MAX_BYTES` in `server/api/routers/archive.py`).
 */
export const EXPORT_MAX_SAVE_BYTES = 32 * 1024 * 1024;

/** Raised inside the shell-only fetch when the archive is too big to hand to
 * the bridge. A browser tab never builds the bytes, so it never sees this. */
class ExportTooLargeError extends Error {
  constructor() {
    super(`Export exceeds ${EXPORT_MAX_SAVE_BYTES} bytes`);
    this.name = "ExportTooLargeError";
  }
}

/** Why an oversized archive is refused, and where its data can be copied from
 * by hand. The bridge cannot carry it, so the folder is the honest next step. */
function tooLargeMessage(folderPath: string | null): string {
  const where = folderPath
    ? `Copia la carpeta de datos a mano desde aquí: ${folderPath}.`
    : "Copia la carpeta de datos a mano desde el explorador de archivos.";
  return `El archivo es demasiado grande para guardarlo desde esta ventana. ${where}`;
}

/**
 * The default name of the account zip. It mirrors the server's own
 * `datara-export-<date>.zip` (`server/api/routers/export.py`), so the file the
 * analyst picks in the desktop save dialog matches the one a browser tab would
 * stream.
 */
export function exportAccountZipFilename(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `datara-export-${year}-${month}-${day}.zip`;
}

/** The honest outcome of the last save attempt, or null before the first. */
type ExportMessage =
  | { kind: "saved"; path: string }
  | { kind: "failed" }
  | { kind: "too-large" };

/**
 * Account export (T5, desktop save T4b/S8): one button that puts the whole
 * account on disk as a zip.
 *
 * In a browser tab the click is still a real navigation: the browser streams
 * the zip straight to disk, so a multi-gigabyte export never gets buffered in
 * a JS `Blob`. In the desktop shell that navigation downloads nothing, so the
 * zip is fetched and handed to the system save dialog instead; a cancelled
 * dialog stays silent and a failed write is said out loud. The shell is the
 * one door that buffers and base64-encodes the whole archive, so an archive
 * past `EXPORT_MAX_SAVE_BYTES` is refused before the bridge carries it and the
 * message points at the data folder instead. The server reads the
 * stored API key back in the same row as the preferences, but the export
 * excludes it (D3), so nothing secret is downloaded.
 */
export default function ExportAccountCard() {
  const [message, setMessage] = useState<ExportMessage | null>(null);
  const [exporting, setExporting] = useState(false);
  const dataFolder = useDataFolder();
  const folderPath = dataFolder.data?.path ?? null;

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setMessage(null);
    try {
      const result = await saveDownload(
        exportAccountZipFilename(new Date()),
        async () => {
          const response = await fetch(EXPORT_URL);
          if (!response.ok) {
            throw new Error(`Export failed with status ${response.status}`);
          }
          // Bound the payload before it becomes a Blob, and again once the
          // bytes are in hand for a response that declares no length. Either
          // door refuses before the bridge is asked to carry the archive.
          const declared = Number(response.headers.get("content-length"));
          if (Number.isFinite(declared) && declared > EXPORT_MAX_SAVE_BYTES) {
            throw new ExportTooLargeError();
          }
          const blob = await response.blob();
          if (blob.size > EXPORT_MAX_SAVE_BYTES) {
            throw new ExportTooLargeError();
          }
          return blob;
        },
        () => {
          window.location.assign(EXPORT_URL);
        },
      );
      if (result.status === "saved") {
        setMessage({ kind: "saved", path: result.path });
      } else if (result.status === "failed") {
        setMessage({ kind: "failed" });
      }
    } catch (error) {
      setMessage(
        error instanceof ExportTooLargeError
          ? { kind: "too-large" }
          : { kind: "failed" },
      );
    } finally {
      setExporting(false);
    }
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

      {message !== null &&
        (message.kind === "saved" ? (
          <p className="d-status" role="status">
            {`Guardado en ${message.path}`}
          </p>
        ) : message.kind === "too-large" ? (
          <p className="d-alert d-alert-error" role="alert">
            {tooLargeMessage(folderPath)}
          </p>
        ) : (
          <p className="d-alert d-alert-error" role="alert">
            No se pudo guardar el archivo. Prueba de nuevo.
          </p>
        ))}
    </section>
  );
}
