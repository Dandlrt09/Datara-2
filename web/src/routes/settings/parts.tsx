// Presentational pieces shared by every provider-configuration variant.
//
// The variants under experiment (one screen with two modes, one linear view,
// two screens) differ only in how they group and sequence these pieces; the
// rules behind them live in `useProviderSetup.ts`. Keeping the field rendering
// here is what stops the fusion from growing a second provider form the day
// someone adds a variant — which is exactly the duplication this feature is
// undoing (the wizard and the hub each had their own).
//
// Two decisions are encoded here because both screens used to disagree:
//   - the model list for a restricted provider comes from the server whitelist
//     (it arrives with the settings and cannot fail), not from a live fetch;
//     the live list is only *needed* for providers that own their catalog.
//   - a key is mandatory only for a provider that declares `apiKeyMode:
//     "required"`; a compatible server shows the field and accepts it empty.
//
// Every value comes from `./theme.ts`, which reads the design tokens: this file
// used to carry its own light-theme palette inside a dark shell.

import type { CSSProperties, ReactNode } from "react";
import { COPY } from "../setup/copy";
import { priceLabel } from "./recommended";
import type { ProviderSetup } from "./useProviderSetup";
import {
  BADGE,
  BADGE_ACCENT,
  CARD,
  CHOICE_NAME,
  CHOICE_NOTE,
  FIELD,
  FIELD_LABEL,
  HINT,
  INPUT,
  INPUT_READONLY,
  LINK_BUTTON,
  MONO,
  SECTION_TITLE,
  STATUS_ERROR,
  STATUS_SUCCESS,
  STATUS_WARNING,
  STEP_BODY,
  STEP_HEAD,
  STEP_NUMBER,
  STEP_NUMBER_CURRENT,
  STEP_NUMBER_DONE,
  STEP_SUMMARY,
  STEP_TITLE,
  choiceCardStyle,
  modelCardStyle,
} from "./theme";
import { palette } from "../../design/tokens";

const ACCENT = palette.accent;

interface PartProps {
  setup: ProviderSetup;
}

/** A step of the configuration: number, title, one-line summary, body. */
export function StepCard({
  number,
  title,
  summary,
  state = "todo",
  badge,
  children,
}: {
  number: number;
  title: string;
  summary?: string;
  state?: "todo" | "current" | "done";
  badge?: ReactNode;
  children?: ReactNode;
}) {
  const numberStyle =
    state === "current" ? STEP_NUMBER_CURRENT : state === "done" ? STEP_NUMBER_DONE : STEP_NUMBER;
  return (
    <section style={{ ...CARD, marginBottom: 12 }}>
      <div style={STEP_HEAD}>
        <span style={numberStyle} aria-hidden="true">
          {number}
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <h2 style={STEP_TITLE}>{title}</h2>
          {summary ? <p style={STEP_SUMMARY}>{summary}</p> : null}
        </div>
        {badge}
      </div>
      {children ? <div style={STEP_BODY}>{children}</div> : null}
    </section>
  );
}

/** Dropdown form of the provider choice (the hub and the advanced mode). */
export function ProviderSelect({ setup, id = "provider-type" }: PartProps & { id?: string }) {
  const { form, providerOptions, preset, chooseProvider } = setup;
  return (
    <div style={FIELD}>
      <label htmlFor={id} style={FIELD_LABEL}>
        Proveedor
      </label>
      <select
        id={id}
        {...form.register("provider_type", {
          onChange: (event) => chooseProvider(event.target.value),
        })}
        style={INPUT}
      >
        <option value="">—</option>
        {providerOptions.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {preset?.legacy && <p style={HINT}>{COPY.LEGACY_PROVIDER_HINT}</p>}
    </div>
  );
}

/**
 * The provider choice as the wizard asks it: one card per provider with the
 * reason to pick it. A five-item dropdown says nothing to someone who has never
 * configured an API, and the name alone ("Groq") is not an argument.
 *
 * The native radio stays real (focus, keyboard, `aria-checked`); the note and
 * the tags are `aria-hidden` so the accessible name of each option is still
 * exactly its label plus the key requirement — the strings the tests pin.
 */
export function ProviderChoices({ setup }: PartProps) {
  const { form, providerOptions, preset, chooseProvider } = setup;
  return (
    <div style={FIELD} role="radiogroup" aria-label="Proveedor">
      {providerOptions.map((option) => {
        const selected = preset?.id === option.id;
        const suffix =
          option.apiKeyMode === "required"
            ? " (clave de API requerida)"
            : option.apiKeyMode === "optional"
              ? " (clave de API opcional)"
              : "";
        const note = COPY.PROVIDER_NOTES[option.id];
        return (
          <label key={option.id} style={choiceCardStyle(selected)}>
            <input
              type="radio"
              value={option.id}
              {...form.register("provider_type", {
                onChange: (event) => chooseProvider(event.target.value),
              })}
              style={{ marginTop: 3, accentColor: ACCENT }}
            />
            <span style={{ minWidth: 0 }}>
              <span style={CHOICE_NAME}>
                {option.label}
                {suffix}
              </span>
              {note && (
                <span style={CHOICE_NOTE} aria-hidden="true">
                  {note}
                </span>
              )}
              {preset?.id === option.id && option.defaultBaseUrl && (
                <span style={CHOICE_NOTE} aria-hidden="true">
                  URL predeterminada: {option.defaultBaseUrl}
                </span>
              )}
            </span>
          </label>
        );
      })}
      {preset?.legacy && <p style={HINT}>{COPY.LEGACY_PROVIDER_HINT}</p>}
    </div>
  );
}

/**
 * Base URL. A preset URL is read-only until the user asks to edit it, and an
 * override can be reverted to the preset default: the field never hides which
 * endpoint Datara will actually call.
 */
export function BaseUrlField({ setup, id = "base-url" }: PartProps & { id?: string }) {
  const {
    form,
    values,
    presetDefault,
    hasPresetDefault,
    urlUnlocked,
    unlockUrl,
    lockUrl,
    restorePresetDefaultUrl,
  } = setup;
  const editable = !hasPresetDefault || urlUnlocked;
  const overridden = hasPresetDefault && values.base_url !== presetDefault;

  return (
    <div style={{ ...FIELD, marginBottom: 0 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 6,
        }}
      >
        <label htmlFor={id} style={FIELD_LABEL}>
          URL base
        </label>
        {hasPresetDefault && (
          <div style={{ display: "flex", gap: 12 }}>
            {urlUnlocked && overridden && (
              <button type="button" onClick={restorePresetDefaultUrl} style={LINK_BUTTON}>
                Usar predeterminada
              </button>
            )}
            <button type="button" onClick={urlUnlocked ? lockUrl : unlockUrl} style={LINK_BUTTON}>
              {urlUnlocked ? "Bloquear" : "Editar URL"}
            </button>
          </div>
        )}
      </div>
      <input
        id={id}
        type="text"
        {...form.register("base_url")}
        readOnly={!editable}
        style={editable ? INPUT : INPUT_READONLY}
      />
      {hasPresetDefault && !urlUnlocked && (
        <p style={HINT}>
          {overridden
            ? "URL personalizada (distinta de la predeterminada del proveedor)."
            : "URL predeterminada del proveedor."}
        </p>
      )}
    </div>
  );
}

/** Keyless providers (Ollama, LM Studio) need the endpoint, not a key. */
export function KeylessProviderNote({ setup }: PartProps) {
  const { values, preset } = setup;
  if (!preset || preset.apiKeyMode !== "none") return null;
  return (
    <div style={{ ...FIELD, padding: 12, background: "transparent" }}>
      <p style={{ margin: "0 0 8px" }}>{COPY.KEYLESS_NO_KEY_REQUIRED(preset.label)}</p>
      <p style={{ margin: "0 0 4px" }}>
        {COPY.KEYLESS_ENDPOINT_LABEL} <code style={MONO}>{values.base_url || preset.defaultBaseUrl}</code>
      </p>
      <p style={{ ...HINT, margin: 0 }}>{COPY.KEYLESS_SERVER_HINT(preset.label)}</p>
    </div>
  );
}

/**
 * API key. The stored key never comes back from the server, so an empty field
 * means "keep the stored one" — and only then is it not required.
 */
export function ApiKeyField({ setup, id = "api-key" }: PartProps & { id?: string }) {
  const { form, preset, settings } = setup;
  if (!preset || preset.apiKeyMode === "none") return null;
  const stored = settings?.has_api_key === true;
  // Only a provider that truly needs the key gets the asterisk; a compatible
  // server gets the field and the word "opcional" instead.
  const required = preset.apiKeyMode === "required";
  // A stored key belongs to the provider that was saved. After switching, the
  // old hint ("leave it blank to keep it") is a trap: the key it keeps is the
  // other provider's.
  const fromAnotherProvider =
    stored && settings?.provider_type != null && settings.provider_type !== preset.id;

  return (
    <div style={{ ...FIELD, marginBottom: 0 }}>
      <label htmlFor={id} style={FIELD_LABEL}>
        Clave de API {required && !stored && "*"}{" "}
        {!required && <span style={HINT}>(opcional)</span>}{" "}
        {stored && !fromAnotherProvider && (
          <span style={BADGE_ACCENT}>(guardada — deja en blanco para mantenerla)</span>
        )}
        {fromAnotherProvider && <span style={BADGE}>(hay una clave guardada de otro proveedor)</span>}
      </label>
      <input
        id={id}
        type="password"
        placeholder="sk-..."
        {...form.register("api_key")}
        style={INPUT}
      />
      <p style={HINT}>
        {fromAnotherProvider
          ? `Escribe la clave de ${preset.label}: la guardada es de otro proveedor y no sirve para este. Se guarda en el servidor y nunca se devuelve al navegador.`
          : "Se guarda en el servidor y nunca se devuelve al navegador. Si se deja vacía, se usa la variable de entorno OPENAI_API_KEY."}
      </p>
    </div>
  );
}

/**
 * The curated catalog for the selected provider, as clickable cards: the label
 * the analyst understands, the price, and the tier. It doubles as the safe path
 * when a live model list is unavailable.
 */
export function RecommendedModels({ setup }: PartProps) {
  const { recommendedModels, values, form, preset } = setup;
  if (recommendedModels.length === 0) return null;

  const tiers: { tier: "paid" | "free"; label: string }[] = [
    { tier: "paid", label: "De pago" },
    { tier: "free", label: "Gratis" },
  ];

  return (
    <section style={{ marginBottom: 0 }}>
      <h2 style={SECTION_TITLE}>Modelos recomendados</h2>
      <p style={{ ...HINT, marginTop: 0 }}>
        Opciones pensadas para análisis de datos. Puedes usar un modelo gratuito o cargar
        créditos para los de pago.
      </p>
      {tiers.map(({ tier, label }) => {
        const models = recommendedModels.filter((m) => m.tier === tier);
        if (models.length === 0) return null;
        return (
          <div key={tier} style={{ marginBottom: 12 }}>
            <h3 style={{ ...FIELD_LABEL, margin: "0 0 8px" }}>{label}</h3>
            {models.map((m) => {
              const selected = values.default_model === m.model;
              return (
                <button
                  key={m.model}
                  type="button"
                  onClick={() => form.setValue("default_model", m.model)}
                  aria-pressed={selected}
                  style={modelCardStyle(selected)}
                >
                  <strong>{m.label}</strong>
                  {m.recommended && <span style={{ ...BADGE_ACCENT, marginLeft: 8 }}>(Recomendado)</span>}
                  <span style={{ display: "block", ...HINT }}>{priceLabel(m)}</span>
                </button>
              );
            })}
          </div>
        );
      })}
      <a
        href={recommendedModels[0].setupUrl}
        target="_blank"
        rel="noopener noreferrer"
        style={{ ...LINK_BUTTON, display: "inline-block" }}
      >
        Obtener una clave de API en {preset?.label}
      </a>
    </section>
  );
}

/**
 * The default model.
 *
 * Restricted providers: the server whitelist is the list the chat-time gate
 * accepts; it arrives with the settings and cannot fail, so no fetch is needed
 * and no network error can leave the user with an empty list.
 *
 * Unrestricted providers (Groq / Ollama / LM Studio / Custom): they own their
 * catalog, so the live list is the only source of names — loaded on demand,
 * with free-text entry always available as the honest fallback.
 */
export function ModelField({ setup, id = "default-model" }: PartProps & { id?: string }) {
  const {
    form,
    isRestricted,
    modelOptions,
    recommendedModels,
    liveModels,
    visibleModels,
    modelsLoading,
    modelsError,
    refreshModels,
    modelQuery,
    setModelQuery,
    modelPlaceholder,
    preset,
  } = setup;

  const labelFor = (modelId: string) =>
    recommendedModels.find((m) => m.model === modelId)?.label ??
    liveModels.find((m) => m.id === modelId)?.name ??
    modelId;

  if (isRestricted) {
    return (
      <div style={FIELD}>
        <label htmlFor={id} style={FIELD_LABEL}>
          Modelo predeterminado
        </label>
        <select id={id} {...form.register("default_model")} style={INPUT}>
          <option value="">Predeterminado del servidor (variable OPENAI_MODEL)</option>
          {modelOptions.map((model) => (
            <option key={model} value={model}>
              {labelFor(model)}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div style={FIELD}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 6,
        }}
      >
        <label htmlFor={id} style={FIELD_LABEL}>
          Modelo predeterminado
        </label>
        <button type="button" onClick={() => refreshModels()} disabled={modelsLoading} style={LINK_BUTTON}>
          {modelsLoading ? COPY.STATUS.CHECKING : COPY.BUTTONS.LOAD_MODELS}
        </button>
      </div>

      {liveModels.length > 0 ? (
        <>
          <input
            type="text"
            value={modelQuery}
            onChange={(event) => setModelQuery(event.target.value)}
            placeholder={COPY.MODEL_SEARCH_PLACEHOLDER}
            style={{ ...INPUT, marginBottom: 8 }}
          />
          {visibleModels.length === 0 ? (
            <p style={HINT}>
              {COPY.MODEL_SEARCH_NO_RESULTS} "{modelQuery.trim()}".
            </p>
          ) : (
            <select id={id} {...form.register("default_model")} style={INPUT}>
              <option value="">{COPY.MODEL_REQUIRED}</option>
              {visibleModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
        </>
      ) : (
        <>
          {modelsError && <p style={STATUS_WARNING}>{COPY.MODEL_LIST_FALLBACK}</p>}
          {/* Keyless providers: the likely missing piece is the server itself,
              so say that instead of leaving the user guessing. */}
          {modelsError && preset && preset.apiKeyMode === "none" && (
            <p style={{ ...HINT, margin: "0 0 8px" }}>
              {COPY.MODEL_LOCAL_SERVER_HINT(preset.label)}
            </p>
          )}
          <input
            id={id}
            type="text"
            placeholder={modelPlaceholder}
            {...form.register("default_model")}
            style={INPUT}
          />
        </>
      )}
    </div>
  );
}

/** The honest result of a save: what was persisted, and whether it answered. */
export function SaveStatusLine({ setup }: PartProps) {
  const { status, statusDetail } = setup;
  if (status === "saved") return <p style={STATUS_SUCCESS}>{COPY.STATUS.SAVED}</p>;
  if (status === "connected") return <p style={STATUS_SUCCESS}>{COPY.STATUS.CONNECTED}</p>;
  if (status === "blocked") {
    // Nothing was persisted on purpose: say what stopped it, not just that it
    // failed.
    return (
      <p style={STATUS_ERROR} role="alert">
        {COPY.STATUS.BLOCKED(statusDetail ?? "")}
      </p>
    );
  }
  if (status === "saved-unverified") {
    return (
      <p style={STATUS_ERROR} role="alert">
        {COPY.STATUS.UNVERIFIED(statusDetail ?? "")}
      </p>
    );
  }
  if (status === "save-error") {
    return (
      <p style={STATUS_ERROR} role="alert">
        {COPY.STATUS.SAVE_ERROR(statusDetail ?? "")}
      </p>
    );
  }
  return null;
}

/** Submit button that reports the save and the probe in flight. */
export function SaveButton({ setup, label, style }: PartProps & { label?: string; style?: CSSProperties }) {
  const busy = setup.status === "saving" || setup.status === "checking";
  // The caller's label only names the resting action. A button that says
  // "Finalizar" while the save is in flight is lying about what it is doing, so
  // the in-flight state always wins over the label.
  const text =
    setup.status === "saving"
      ? COPY.STATUS.SAVING
      : setup.status === "checking"
        ? COPY.STATUS.CHECKING
        : (label ?? COPY.BUTTONS.SAVE);
  return (
    <button type="submit" disabled={busy} style={style}>
      {text}
    </button>
  );
}
