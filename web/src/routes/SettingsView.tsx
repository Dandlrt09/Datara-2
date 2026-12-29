// The Ajustes screen: one screen, one direction.
//
// Direction A (chosen on the canvas on 2026-12-11, `design/ajustes/04-a-todo-abierto.html`):
// a 720px column with the three sections of the configuration as numbered
// cards — provider, credentials, model — each showing the value it currently
// holds, and a save bar pinned to the bottom so the primary action and the save
// state are always in view.
//
// There is no mode switch here any more. The guided flow is not a mode of this
// screen: it is its own route (`/app/setup`), which is what a fresh install
// lands on. This screen configures what is already set up, and offers the way
// back to the step-by-step instead of pretending to be it.

import { Link } from "react-router-dom";
import { ErrorCard, QueryError } from "../components/ErrorCard";
import { queryUiState } from "../lib/queryState";
import { useAppConfig } from "../queries/useAppConfig";
import { Loading } from "../components/Loading";
import DataFolderSection from "./settings/DataFolderSection";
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
  HINT,
  LINK_BUTTON,
  PAGE_LEDE,
  PAGE_TITLE,
  SAVE_BAR,
  WELL,
} from "./settings/theme";
import { COPY } from "./setup/copy";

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
        {setup.status === "blocked" && (
          <button
            type="button"
            style={BUTTON_SECONDARY}
            onClick={() => void setup.forceSave("all")}
          >
            {COPY.BUTTONS.SAVE_ANYWAY}
          </button>
        )}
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
  // fetches, and shown regardless of a settings failure.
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

  return (
    <div style={{ width: "100%", maxWidth: 720, margin: "0 auto" }}>
      <h1 style={PAGE_TITLE}>Ajustes</h1>
      <p style={PAGE_LEDE}>
        Conecta Datara con el proveedor y el modelo que quieras usar. Todo se guarda en tu
        servidor; la clave nunca vuelve al navegador.
      </p>

      {/* One failure surface: the form needs the stored settings (the stored
          key, the whitelist, the saved row), so a failed query must not let it
          render blind. */}
      <QueryError error={setup.settingsError} onRetry={setup.refetchSettings}>
        {!setup.isConfigured && (
          <div style={WELL}>
            <p style={{ margin: "0 0 8px" }}>Todavía no hay un proveedor configurado.</p>
            <p style={{ ...HINT, margin: "0 0 12px" }}>
              La primera configuración se hace en cuatro pasos, con la guía de cada
              proveedor al lado.
            </p>
            <Link to="/app/setup" style={{ ...BUTTON_PRIMARY, textDecoration: "none" }}>
              Configurar el proveedor
            </Link>
          </div>
        )}

        <AdvancedView setup={setup} />
      </QueryError>

      {/* S1: where the data lives, readable and changeable from Ajustes. It
          has its own query and hides itself while no folder is decided (S9),
          so it sits outside the provider form's failure surface. */}
      <DataFolderSection />

      {/* The way back is explicit and does not re-open a mode: the step-by-step
          is a route, not a switch. */}
      {setup.isConfigured && (
        <p style={{ marginTop: 16 }}>
          <Link to="/app/setup" style={LINK_BUTTON}>
            Volver a configurar desde el inicio
          </Link>
        </p>
      )}

      {/* F8/S3: the running version, readable so the update notice's claim can
          be checked by hand. Nothing is rendered when the config could not be
          read: an unknown version is not a version. */}
      {config.data?.version ? (
        <p style={{ marginTop: 16, fontSize: 13 }}>{`Versión ${config.data.version}`}</p>
      ) : null}
    </div>
  );
}
