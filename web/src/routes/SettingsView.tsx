// The Ajustes screen: one screen, one direction.
//
// Direction A (chosen on the canvas on 2026-12-11, `design/ajustes/04-a-todo-abierto.html`):
// a 720px column with the three sections of the configuration as numbered
// cards — provider, credentials, model — each showing the value it currently
// holds, and a save bar pinned to the bottom so the primary action and the save
// state are always in view.
//
// The guided flow still exists as a mode of this screen until the wizard gets
// its own route (T5); both render the same pieces (`parts.tsx`) over the same
// rules (`useProviderSetup.ts`), so a rule fixed once is fixed in both.

import { useEffect, useState } from "react";
import { ErrorCard, QueryError } from "../components/ErrorCard";
import { queryUiState } from "../lib/queryState";
import { useAppConfig } from "../queries/useAppConfig";
import { Loading } from "../components/Loading";
import { COPY } from "./setup/copy";
import GuidedFlow from "./settings/GuidedFlow";
import ProviderGuide from "./settings/ProviderGuide";
import {
  ApiKeyField,
  BaseUrlField,
  KeylessProviderNote,
  ModelField,
  ProviderSelect,
  RecommendedModels,
  SaveButton,
  SaveStatusLine,
  StepCard,
} from "./settings/parts";
import { useProviderSetup, type ProviderSetup } from "./settings/useProviderSetup";
import { priceLabel } from "./settings/recommended";
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  PAGE_LEDE,
  PAGE_TITLE,
  SAVE_BAR,
} from "./settings/theme";
import UpdateNotice from "../components/UpdateNotice";

type Mode = "guiado" | "avanzado";

/**
 * Every field at once, with one save: the view a user reaches to change a
 * detail once the app already works. No client-side validation here — the user
 * is in control and the server is the authority on what it accepts (this is
 * the old hub's contract, kept).
 */
function AdvancedView({ setup }: { setup: ProviderSetup }) {
  const { values, preset, settings, recommendedModels } = setup;

  const providerSummary = [preset?.label, values.base_url].filter(Boolean).join(" · ");
  const keySummary =
    preset?.apiKeyMode === "none"
      ? `«${preset.label}» no requiere clave`
      : settings?.has_api_key
        ? "Clave guardada"
        : "";
  const chosen = recommendedModels.find((m) => m.model === values.default_model);
  const modelSummary = values.default_model
    ? chosen
      ? `${values.default_model} · ${priceLabel(chosen)}`
      : values.default_model
    : "";

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void setup.persistAndProbe("all");
      }}
      noValidate
    >
      <StepCard
        number={1}
        title="Proveedor"
        summary={providerSummary}
        state={values.provider_type ? "done" : "current"}
      >
        <ProviderSelect setup={setup} />
        <BaseUrlField setup={setup} />
      </StepCard>

      <StepCard
        number={2}
        title="Credenciales"
        summary={keySummary}
        state={keySummary ? "done" : "todo"}
      >
        <ApiKeyField setup={setup} />
        <KeylessProviderNote setup={setup} />
        {values.provider_type && <ProviderGuide guideId={values.provider_type} />}
      </StepCard>

      <StepCard
        number={3}
        title="Modelo"
        summary={modelSummary}
        state={values.default_model ? "done" : "current"}
      >
        <RecommendedModels setup={setup} />
        <ModelField setup={setup} />
      </StepCard>

      {/* The bar is the only place that reports the save and offers it: the
          status sits next to the action that produces it. */}
      <div style={SAVE_BAR}>
        <SaveStatusLine setup={setup} />
        <span style={{ flex: 1 }} />
        <button type="button" style={BUTTON_SECONDARY} onClick={() => void setup.probe()}>
          Probar conexión
        </button>
        <SaveButton setup={setup} label={COPY.BUTTONS.SAVE_CHANGES} style={BUTTON_PRIMARY} />
      </div>
    </form>
  );
}

export default function SettingsView() {
  const setup = useProviderSetup();
  // F8/S3: which version is running. Read from the config the app already
  // fetches, and shown regardless of the mode or of a settings failure.
  const config = useAppConfig();
  // F7 (T10): resolve the settings observer's real state. A paused (offline)
  // query is pending but not fetching, so `!isLoading && !isError` alone would
  // let the provider form render blind.
  const setupState = queryUiState({
    isPending: setup.isPending,
    isError: !!setup.settingsError,
    isFetching: setup.isFetching,
    fetchStatus: setup.fetchStatus,
  });
  // Once the user picks a mode, that choice wins; until then an app with
  // nothing configured opens the guided flow and a configured one opens the
  // full view (S5).
  const [chosenMode, setChosenMode] = useState<Mode | null>(null);
  // The default is decided ONCE, as soon as settings are known, and then never
  // re-derived: the guided flow configures the provider itself, so the instant
  // its credentials save succeeds "is it configured?" flips to true and a
  // re-derived mode would switch the screen to the full view, cutting the
  // step-by-step in half (found in the Ronda 10 usability pass, O10).
  const [initialMode, setInitialMode] = useState<Mode | null>(null);
  useEffect(() => {
    if (initialMode === null && !setup.isLoading) {
      setInitialMode(setup.isConfigured ? "avanzado" : "guiado");
    }
  }, [initialMode, setup.isLoading, setup.isConfigured]);

  if (setupState === "paused") {
    return (
      <ErrorCard
        variant="warning"
        title="Sin conexión"
        message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
        actionLabel="Reintentar"
        onRetry={setup.refetchSettings}
      />
    );
  }

  // The settings query is always enabled, so `idle` is not a real state here:
  // an idle observer (an incomplete mock) falls through to the form, exactly
  // as `!isLoading` did before. Only paused/loading/error change the answer.
  if (setupState === "loading") return <Loading label="Cargando ajustes..." />;

  // The derived value is only the fallback for the first render with settings,
  // so a configured app never flashes the guided flow.
  const mode: Mode =
    chosenMode ?? initialMode ?? (setup.isConfigured ? "avanzado" : "guiado");
  const guided = mode === "guiado";

  return (
    <div style={{ width: "100%", maxWidth: 720, margin: "0 auto" }}>
      <h1 style={PAGE_TITLE}>Ajustes</h1>
      <p style={PAGE_LEDE}>
        Conecta Datara con el proveedor y el modelo que quieras usar. Todo se guarda en tu
        servidor; la clave nunca vuelve al navegador.
      </p>

      {/* One failure surface for both modes: the guided flow also needs the
          stored settings (the stored key, the whitelist, the saved row), so a
          failed query must not let it render blind. */}
      <QueryError error={setup.settingsError} onRetry={setup.refetchSettings}>
      {/* The mode toggle leaves with T5, when the wizard gets its own route.
          Until then it wears the system's chrome instead of the light-theme
          pill it shipped with. */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }} role="group" aria-label="Modo de configuración">
        {(["guiado", "avanzado"] as Mode[]).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setChosenMode(value)}
            aria-pressed={mode === value}
            style={mode === value ? BUTTON_PRIMARY : BUTTON_SECONDARY}
          >
            {value === "guiado" ? "Guiado" : "Avanzado"}
          </button>
        ))}
      </div>

      {guided ? (
        <GuidedFlow setup={setup} layout="embedded" onExit={() => setChosenMode("avanzado")} />
      ) : (
        <AdvancedView setup={setup} />
      )}
      </QueryError>

      {/* F8/S2: the update notice sits next to the running version it compares
          against. It renders nothing when there is no update or the read
          failed. */}
      <UpdateNotice />

      {/* F8/S3: the running version, readable so the update notice's claim can
          be checked by hand. Nothing is rendered when the config could not be
          read: an unknown version is not a version. */}
      {config.data?.version ? (
        <p style={{ marginTop: 16, fontSize: 13 }}>
          {`Versión ${config.data.version}`}
        </p>
      ) : null}
    </div>
  );
}
