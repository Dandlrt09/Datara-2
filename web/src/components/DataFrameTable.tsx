import { useMemo, useState } from "react";
import { usePreferences, formatNumber, formatTableValue } from "../lib/preferences";
import { saveDownload } from "../lib/downloadSurface";

interface DataFrameTableProps {
  columns: string[];
  rows: unknown[][];
  /** Full frame length when known. A value greater than the captured rows means
   * the table is truncated (the sandbox keeps only the first 20) and drives the
   * "showing the first N of M" notice. `null`/absent (legacy artifacts) shows no
   * notice. */
  totalRows?: number | null;
  /** Optional expand affordance. The table has two consumers: `ChatMessage`
   * renders it inline in the 760px chat column and passes `onExpand`, while
   * `ArtifactDialog` renders the same table inside the already-full-width
   * modal and omits the prop so no `Expandir` control nests inside an
   * expanded view. When provided, a real `Expandir` control renders next to
   * `Descargar CSV`; when absent, the controls stay exactly as they were. */
  onExpand?: () => void;
}

/** The honest outcome of the last CSV save attempt, or null before the first. */
type DownloadMessage = { kind: "saved"; path: string } | { kind: "failed" };

/** Escape a single CSV field: quote and double-quote fields that contain
 * commas, quotes or newlines (RFC 4180 subset). Null/undefined → empty. */
function escapeCsvField(value: unknown): string {
  if (value == null) return "";
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Build the CSV text for a table artifact. Pure function, exported for tests.
 * Prepend a UTF-8 BOM so Excel renders Spanish accents correctly; rows are
 * LF-joined (fine for modern tools). Exports exactly the captured head-20
 * rows that are visible — full-dataset export is a separate future task.
 */
export function buildCsv(columns: string[], rows: unknown[][]): string {
  const header = columns.map(escapeCsvField).join(",");
  const body = rows.map((row) =>
    columns.map((_, i) => escapeCsvField(row[i])).join(","),
  );
  return "\uFEFF" + [header, ...body].join("\n") + "\n";
}

/** Trigger a client-side download for a data URL. Extracted so tests can
 * stub the anchor click without touching the DOM. */
function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function DataFrameTable({
  columns,
  rows,
  totalRows,
  onExpand,
}: DataFrameTableProps) {
  const { numberFormat } = usePreferences();
  const [sortKey, setSortKey] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [downloadMessage, setDownloadMessage] = useState<DownloadMessage | null>(
    null,
  );

  const sortedRows = useMemo(() => {
    if (sortKey === null) return rows;
    return [...rows].sort((a, b) => {
      const va = a[sortKey];
      const vb = b[sortKey];
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp = typeof va === "number" ? va - (vb as number) : String(va).localeCompare(String(vb));
      return sortAsc ? cmp : -cmp;
    });
  }, [rows, sortKey, sortAsc]);

  /** Which columns the board draws as numeric (right-aligned, monospace).
   * A column qualifies when every value it actually shows is a number; a
   * column with a text cell, or with no value at all, keeps the default
   * treatment — deciding from the first row alone would misalign mixed
   * columns. */
  const numericColumns = useMemo(
    () =>
      columns.map((_, colIdx) => {
        let seen = false;
        for (const row of rows) {
          const value = row[colIdx];
          if (value == null) continue;
          if (typeof value !== "number") return false;
          seen = true;
        }
        return seen;
      }),
    [columns, rows],
  );

  function handleSort(colIdx: number) {
    if (sortKey === colIdx) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(colIdx);
      setSortAsc(true);
    }
  }

  /** Export the currently visible (sorted) rows as CSV. In the desktop shell
   * the bytes go through the system save dialog; in a tab the anchor download
   * below is exactly what shipped before. A bridge that rejects instead of
   * answering lands on the same failure line a resolved `failed` shows. */
  async function handleDownloadCsv() {
    const csv = buildCsv(columns, sortedRows);
    setDownloadMessage(null);
    try {
      const result = await saveDownload(
        "datara-tabla.csv",
        () => new Blob([csv], { type: "text/csv;charset=utf-8" }),
        () => {
          const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          downloadDataUrl(url, "datara-tabla.csv");
          URL.revokeObjectURL(url);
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
    <div>
      <div className="d-artifact-tools">
        <button
          type="button"
          onClick={handleDownloadCsv}
          className="d-btn d-btn-secondary d-btn-sm"
          title="Descarga las filas visibles como archivo CSV"
        >
          Descargar CSV
        </button>
        {onExpand && (
          <button
            type="button"
            className="d-btn d-btn-secondary d-btn-sm"
            onClick={(event) => {
              // Move focus to the trigger before opening: the dialog returns
              // focus here when it closes.
              event.currentTarget.focus();
              onExpand();
            }}
            aria-label="Expandir la tabla a todo el ancho"
            title="Saca la tabla de la columna de 760px y la muestra a todo el ancho"
          >
            Expandir
          </button>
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
      <div className="d-table-scroll">
      <table className="d-table">
        <thead>
          <tr>
            {columns.map((col, i) => (
              <th
                key={i}
                onClick={() => handleSort(i)}
                className={numericColumns[i] ? "d-table-num" : undefined}
              >
                {col}
                {sortKey === i ? (sortAsc ? " ▲" : " ▼") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={Math.max(columns.length, 1)}
                className="d-table-empty"
              >
                Sin resultados
              </td>
            </tr>
          ) : (
            sortedRows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    className={numericColumns[ci] ? "d-table-num" : undefined}
                  >
                    {formatTableValue(cell, numberFormat)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      </div>
      {totalRows != null && totalRows > rows.length && (
        <p className="d-table-caption">
          {`Mostrando las primeras ${rows.length} de ${formatNumber(totalRows, numberFormat)} filas.`}
        </p>
      )}
    </div>
  );
}