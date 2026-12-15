import { useEffect, useState } from "react";
import { useSettings, useUpdateSettings } from "../queries/useSettings";
import {
  DEFAULT_PREFERENCES,
  effectivePreferences,
  formatNumber,
  formatTimestamp,
  type CurrencySymbol,
  type DateFormat,
  type NumberFormat,
  type OpenBehavior,
  type Preferences,
} from "../lib/preferences";
import { queryUiState } from "../lib/queryState";
import { Loading } from "./Loading";
import { ErrorCard } from "./ErrorCard";
import { StaleDataNotice } from "./StaleDataNotice";
import { SelectFrame } from "./SelectFrame";
import { font, palette, radius, text } from "../design/tokens";

/* Dark Cockpit (T7b.3). The board `06-preferencias.html` draws the section
 * inside the stage: this card owns the surface, the head and the field grid.
 * Exactly four controls, one per real `user_settings` column. Neither a
 * decimals nor a thousands-separator setting exists in the product, so the
 * form does not grow one; the board's preview is derived from the chosen
 * number format, never a hardcoded string. */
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

const fieldStyle = {
  display: "grid",
  gridTemplateColumns: "200px minmax(0, 1fr)",
  gap: "4px 20px",
  alignItems: "start",
  padding: "14px 0",
  borderBottom: `1px solid ${palette.gridline}`,
} as const;

const fieldLabelStyle = {
  ...text.bodySm,
  fontWeight: 500,
  color: palette.ink,
  paddingTop: 8,
} as const;

const fieldHelpStyle = {
  gridColumn: 2,
  margin: "2px 0 0",
  fontSize: 12,
  lineHeight: "18px",
  color: palette.inkDim,
} as const;

const previewStyle = {
  marginTop: 16,
  background: palette.surfaceSunken,
  border: `1px solid ${palette.borderSubtle}`,
  borderRadius: radius.card,
  padding: "14px 16px",
} as const;

const previewLabelStyle = {
  margin: "0 0 8px",
  fontSize: 11,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  color: palette.inkDim,
} as const;

const previewLineStyle = {
  margin: "0 0 4px",
  ...text.bodySm,
  color: palette.ink,
} as const;

const previewNumberStyle = {
  fontFamily: font.mono,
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

const statusStyle = {
  ...text.bodySm,
  color: palette.inkDim,
} as const;

/** A fixed sample for the on-screen preview, two days old so the relative and
 * the absolute date formats both read naturally. */
const PREVIEW_TOTAL = 1234.56;
const PREVIEW_GROWTH = 12.4;
const PREVIEW_UPDATED_ISO = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

/**
 * Display-preferences card for the Perfil screen (D5 of profile-preferences).
 *
 * It edits the four per-user preferences and saves them with the shared
 * `useUpdateSettings` mutation (which invalidates `["settings"]`, so every
 * consumer re-renders). Only `number_format` reaches the model (it is the one
 * wired into the prompt), and the card says so; the saved notice is
 * deliberately small because the change is reversible.
 */
export default function PreferencesCard() {
  const { data: settings, isPending, isFetching, fetchStatus, isError, error, refetch } =
    useSettings();
  const update = useUpdateSettings();
  const current = effectivePreferences(settings);
  const state = queryUiState({
    isPending,
    isError,
    isFetching,
    fetchStatus,
    hasData: settings !== undefined,
  });
  // T7 (D2): a failed revalidation keeps the cached settings on screen with the
  // "sin actualizar" marker; only a failed FIRST read is an error card.
  const showsData = state === "ready" || state === "stale";

  const [draft, setDraft] = useState<Preferences>(current);
  const [notice, setNotice] = useState<"saved" | "reset" | null>(null);

  // Re-sync once the stored values arrive (or change after a save) without
  // clobbering an in-progress edit: the effect only runs when a value differs.
  useEffect(() => {
    setDraft(current);
  }, [
    current.numberFormat,
    current.dateFormat,
    current.currencySymbol,
    current.openBehavior,
  ]);

  const save = (value: Preferences, notice: "saved" | "reset") => {
    setNotice(null);
    update.mutate(
      {
        number_format: value.numberFormat,
        date_format: value.dateFormat,
        currency_symbol: value.currencySymbol,
        open_behavior: value.openBehavior,
      },
      { onSuccess: () => setNotice(notice) },
    );
  };

  const handleSave = () => save(draft, "saved");

  // Restore every preference at once. This also stores the default values
  // explicitly, which is the only way to "go back" under the store's
  // "omitted means unchanged" convention.
  const handleReset = () => {
    setDraft(DEFAULT_PREFERENCES);
    save(DEFAULT_PREFERENCES, "reset");
  };

  return (
    <section style={cardStyle} aria-busy={state === "loading"}>
      <div style={stageHeadStyle}>
        <h2 style={titleStyle}>Preferencias</h2>
        <p style={hintStyle}>
          Cuatro ajustes de cómo se muestran las cosas. Solo el formato de número
          viaja al modelo en cada turno.
        </p>
      </div>

      {/* F7 (S3/D3/T10): while loading or offline the form is not shown; on a
          failure only a first read gets the error card. T7 (D2): a failed
          revalidation keeps the cached settings with the marker instead, so a
          failed settings read never silently serves the defaults. */}
      {state === "stale" && <StaleDataNotice onRetry={() => refetch()} />}

      {state === "paused" && (
        <ErrorCard
          variant="warning"
          title="Sin conexión"
          message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
          actionLabel="Reintentar"
          onRetry={() => refetch()}
        />
      )}

      {state === "loading" && <Loading label="Cargando preferencias…" />}

      {state === "error" && (
        <ErrorCard
          title="No se pudieron cargar las preferencias"
          error={error}
          onRetry={() => refetch()}
          actionLabel="Reintentar"
        />
      )}

      {showsData && (
        <>
          <div style={fieldStyle}>
            <label htmlFor="pref-number-format" style={fieldLabelStyle}>
              Formato de números
            </label>
            <SelectFrame fullWidth>
              <select
                id="pref-number-format"
                aria-label="Formato de números"
                aria-describedby="pref-number-format-help"
                className="d-select"
                value={draft.numberFormat}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    numberFormat: e.target.value as NumberFormat,
                  }))
                }
              >
                <option value="es">Español (1.234,56)</option>
                <option value="intl">Internacional (1,234.56)</option>
              </select>
            </SelectFrame>
            <p id="pref-number-format-help" style={fieldHelpStyle}>
              Es el único de los cuatro que se le pasa al modelo: va en el prompt
              de cada turno, así que el texto y las tablas de la respuesta usan
              el mismo formato.
            </p>
          </div>

          <div style={fieldStyle}>
            <label htmlFor="pref-date-format" style={fieldLabelStyle}>
              Formato de fechas
            </label>
            <SelectFrame fullWidth>
              <select
                id="pref-date-format"
                aria-label="Formato de fechas"
                aria-describedby="pref-date-format-help"
                className="d-select"
                value={draft.dateFormat}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    dateFormat: e.target.value as DateFormat,
                  }))
                }
              >
                <option value="relative">Relativa (hace 2 días)</option>
                <option value="absolute">Absoluta (05/01/2024)</option>
              </select>
            </SelectFrame>
            <p id="pref-date-format-help" style={fieldHelpStyle}>
              Solo de pantalla. No cambia lo que el modelo escribe.
            </p>
          </div>

          <div style={fieldStyle}>
            <label htmlFor="pref-currency" style={fieldLabelStyle}>
              Símbolo de moneda
            </label>
            <SelectFrame fullWidth>
              <select
                id="pref-currency"
                aria-label="Símbolo de moneda"
                aria-describedby="pref-currency-help"
                className="d-select"
                value={draft.currencySymbol}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    currencySymbol: e.target.value as CurrencySymbol,
                  }))
                }
              >
                <option value="US$">US$</option>
                <option value="$">$</option>
                <option value="USD">USD</option>
                <option value="none">Sin símbolo</option>
              </select>
            </SelectFrame>
            <p id="pref-currency-help" style={fieldHelpStyle}>
              Solo el símbolo de los costos de Datara, sin conversión.
            </p>
          </div>

          <div style={{ ...fieldStyle, borderBottom: "none" }}>
            <label htmlFor="pref-open-behavior" style={fieldLabelStyle}>
              Comportamiento al abrir
            </label>
            <SelectFrame fullWidth>
              <select
                id="pref-open-behavior"
                aria-label="Comportamiento al abrir"
                aria-describedby="pref-open-behavior-help"
                className="d-select"
                value={draft.openBehavior}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    openBehavior: e.target.value as OpenBehavior,
                  }))
                }
              >
                <option value="new_session">Nueva conversación</option>
                <option value="last_session">Última conversación</option>
              </select>
            </SelectFrame>
            <p id="pref-open-behavior-help" style={fieldHelpStyle}>
              Qué conversación se abre al entrar.
            </p>
          </div>

          <div style={previewStyle} aria-live="polite">
            <p style={previewLabelStyle}>Cómo se ve en pantalla</p>
            <p style={previewLineStyle}>
              El total de facturación del período fue{" "}
              <span style={previewNumberStyle}>
                {formatNumber(PREVIEW_TOTAL, draft.numberFormat)}
              </span>{" "}
              y creció un{" "}
              <span style={previewNumberStyle}>
                {formatNumber(PREVIEW_GROWTH, draft.numberFormat)}
              </span>
              %.
            </p>
            <p style={{ ...previewLineStyle, marginBottom: 0 }}>
              La última actualización del archivo es de{" "}
              <span style={previewNumberStyle}>
                {formatTimestamp(PREVIEW_UPDATED_ISO, draft.dateFormat)}
              </span>
              .
            </p>
          </div>

          <div style={footStyle}>
            <span style={footHintStyle}>
              Se aplican al próximo turno, no a los que ya respondiste.
            </span>
            {notice && (
              <span role="status" style={statusStyle}>
                {notice === "reset"
                  ? "Preferencias restablecidas"
                  : "Preferencias guardadas"}
              </span>
            )}
            <button
              type="button"
              onClick={handleReset}
              disabled={update.isPending}
              className="d-btn d-btn-secondary"
            >
              Restablecer valores por defecto
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={update.isPending}
              className="d-btn d-btn-primary"
            >
              Guardar preferencias
            </button>
          </div>
        </>
      )}
    </section>
  );
}
