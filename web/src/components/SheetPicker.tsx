import { useEffect, useState } from "react";
import { ErrorCard } from "./ErrorCard";
import { useSelectFileSheet, type SheetSelectResult } from "../queries/useFiles";
import { palette, space } from "../design/tokens";
import { SelectFrame } from "./SelectFrame";

export interface SheetPickerProps {
  /** The upload the picker re-profiles. */
  fileId: number;
  /** All sheet names in the workbook (length > 1 triggers the warning). */
  sheets: string[];
  /** The currently active sheet, if known. */
  currentSheet?: string | null;
  /** Called after a successful switch so the caller can dismiss the picker. */
  onSelected?: (result: SheetSelectResult) => void;
}

/**
 * Warning notice + sheet selector for a multi-sheet XLSX file.
 *
 * The upload path profiles the first sheet and says nothing; this surfaces
 * that there are more sheets and lets the user re-profile another one in
 * place (no re-upload). Built on ErrorCard's warning variant so it shares
 * the existing visual family (Decision D6).
 */
export function SheetPicker({
  fileId,
  sheets,
  currentSheet,
  onSelected,
}: SheetPickerProps) {
  const [selected, setSelected] = useState(currentSheet ?? sheets[0] ?? "");
  const selectSheet = useSelectFileSheet();

  // Keep the selection in sync when the active sheet or list changes (e.g.
  // after a switch invalidates the file query).
  useEffect(() => {
    setSelected(currentSheet ?? sheets[0] ?? "");
  }, [currentSheet, sheets]);

  const pending = selectSheet.isPending;

  const handleApply = async () => {
    if (!selected) return;
    try {
      const result = await selectSheet.mutateAsync({ fileId, sheetName: selected });
      onSelected?.(result);
    } catch {
      // The card re-renders with the mutation error below.
    }
  };

  const message = selectSheet.isError
    ? ((selectSheet.error as Error)?.message ??
      "No se pudo cambiar la hoja. Prueba de nuevo.")
    : "Datara analizó la primera hoja. Elige qué hoja analizar.";

  return (
    <ErrorCard
      variant="warning"
      title={`Este libro tiene ${sheets.length} hojas`}
      message={message}
    >
      <div
        style={{
          display: "flex",
          gap: space.sm,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <label
          htmlFor={`sheet-picker-${fileId}`}
          style={{ color: palette.inkDim, fontSize: 13 }}
        >
          Hoja:
        </label>
        {/* Chrome (surface, border, hover and focus) comes from the shared
            `.d-select` class, and the outer geometry plus the system chevron
            from the shared `SelectFrame`; the picker contributes no private
            skin. */}
        <SelectFrame>
          <select
            id={`sheet-picker-${fileId}`}
            className="d-select"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={pending}
          >
            {sheets.map((sheet) => (
              <option key={sheet} value={sheet}>
                {sheet}
              </option>
            ))}
          </select>
        </SelectFrame>
        <button
          type="button"
          className="d-btn d-btn-secondary"
          onClick={handleApply}
          disabled={pending || !selected}
        >
          {pending ? "Aplicando…" : "Analizar esta hoja"}
        </button>
      </div>
    </ErrorCard>
  );
}
