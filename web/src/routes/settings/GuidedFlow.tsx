// The guided flow: provider -> credentials -> model, then the result.
//
// Three steps plus the outcome, not five. The connection test and the "done"
// screen stopped being steps because they are not decisions: the result of
// saving *is* the verification, and the honest save lifecycle already reports
// it ("Guardado · Conectado" / "Guardado, pero falló la conexión: …").
//
// The order is not cosmetic, it is the API's: POST /api/settings/models reads
// the *saved* provider, base URL and key (server/api/routers/settings.py), so
// credentials must be persisted before the flow can list models or probe the
// connection. That is also why credentials are saved when leaving step 2 while
// the model is saved at the end — the same two saves the old wizard did, minus
// the step that only asked the user to press a button.
//
// It is its own route now (`/app/setup`), not a mode of Ajustes: it is what a
// fresh install lands on, and Ajustes is the screen you reach once it is done.
// The chrome comes from `./theme.ts`; it used to be a light-theme island.

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { palette } from "../../design/tokens";
import { COPY } from "../setup/copy";
import ProviderGuide from "./ProviderGuide";
import {
  ApiKeyField,
  BaseUrlField,
  KeylessProviderNote,
  ModelField,
  ProviderChoices,
  RecommendedModels,
  SaveStatusLine,
} from "./parts";
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  PAGE_LEDE,
  PAGE_TITLE,
  STATUS_ERROR,
  STEP_TITLE,
} from "./theme";
import type { ProviderSetup } from "./useProviderSetup";

const STEP_PROVIDER = 0;
const STEP_CREDENTIALS = 1;
const STEP_MODEL = 2;
const STEP_RESULT = 3;

interface GuidedFlowProps {
  setup: ProviderSetup;
  /**
   * "page" renders the standalone route (its own heading and an exit to
   * Ajustes); "embedded" is the mode the Ajustes screen used to host.
   */
  layout?: "page" | "embedded";
  /** Called instead of navigating when the flow is embedded in a screen. */
  onExit?: () => void;
}

export default function GuidedFlow({ setup, layout = "page", onExit }: GuidedFlowProps) {
  const navigate = useNavigate();
  const [step, setStep] = useState(STEP_PROVIDER);
  const [stepError, setStepError] = useState<string | null>(null);

  const exit = () => {
    if (onExit) onExit();
    else navigate("/app/settings");
  };

  const goNext = async () => {
    setStepError(null);
    const values = setup.form.getValues();

    if (step === STEP_PROVIDER) {
      const error = setup.validateProvider(values);
      if (error) {
        setStepError(error);
        return;
      }
      setStep(STEP_CREDENTIALS);
      return;
    }

    if (step === STEP_CREDENTIALS) {
      // The guided flow is where a key is being collected: an empty one must
      // not send the user forward with nothing.
      const error = setup.validateCredentials(values, true);
      if (error) {
        setStepError(error);
        return;
      }
      // Persist the credentials even if the user stops here: without them the
      // model step cannot list or probe anything.
      const result = await setup.persist("credentials");
      if (!result.ok) return; // the status line shows the reason; stay put
      setStep(STEP_MODEL);
      // Providers that own their catalog (Groq / Ollama / LM Studio) need the
      // live list; now that the key is stored, the server can fetch it.
      if (!setup.isRestricted) void setup.refreshModels();
      return;
    }

    if (step === STEP_MODEL) {
      const error = setup.validateModel(values);
      if (error) {
        setStepError(error);
        return;
      }
      await setup.persistAndProbe("model");
      setStep(STEP_RESULT);
    }
  };

  const goBack = () => {
    setStepError(null);
    setup.resetStatus();
    setStep((current) => Math.max(STEP_PROVIDER, current - 1));
  };

  const retryProbe = async () => {
    setStepError(null);
    await setup.persistAndProbe("model");
  };

  const busy = setup.status === "saving" || setup.status === "checking";
  const probeFailed = setup.status === "saved-unverified" || setup.status === "save-error";
  const page = layout === "page";

  return (
    <div style={page ? { width: "100%", maxWidth: 640, margin: "0 auto" } : undefined}>
      {page && (
        <>
          <h1 style={PAGE_TITLE}>Configuración del proveedor</h1>
          <p style={PAGE_LEDE}>
            Cuatro pasos y una sola vez: elegís el proveedor, guardás la clave y elegís el
            modelo con el que Datara va a leer tus archivos. Después puedes cambiarlo en
            Ajustes.
          </p>
        </>
      )}

      <div
        style={{ display: "flex", gap: 6, marginBottom: 24 }}
        role="list"
        aria-label="Pasos de la configuración"
      >
        {COPY.GUIDED_STEPS.map((label, index) => {
          const current = index === step;
          return (
            <div
              key={label}
              role="listitem"
              aria-current={current ? "step" : undefined}
              style={{
                flex: 1,
                textAlign: "center",
                padding: 8,
                borderRadius: 8,
                fontSize: 13,
                fontWeight: current ? 500 : 400,
                ...(current
                  ? { background: BUTTON_PRIMARY.background, color: BUTTON_PRIMARY.color }
                  : { background: BUTTON_SECONDARY.background, color: palette.inkDim }),
                border: BUTTON_SECONDARY.border,
              }}
            >
              {label}
            </div>
          );
        })}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void goNext();
        }}
        noValidate
      >
        {step === STEP_PROVIDER && (
          <div>
            <h2 style={STEP_TITLE}>{COPY.GUIDED_STEPS[STEP_PROVIDER]}</h2>
            <ProviderChoices setup={setup} />
          </div>
        )}

        {step === STEP_CREDENTIALS && (
          <div>
            <h2 style={STEP_TITLE}>{COPY.GUIDED_STEPS[STEP_CREDENTIALS]}</h2>
            {setup.values.provider_type && (
              <ProviderGuide guideId={setup.values.provider_type} />
            )}
            <KeylessProviderNote setup={setup} />
            <BaseUrlField setup={setup} />
            <ApiKeyField setup={setup} />
          </div>
        )}

        {step === STEP_MODEL && (
          <div>
            <h2 style={STEP_TITLE}>{COPY.GUIDED_STEPS[STEP_MODEL]}</h2>
            <RecommendedModels setup={setup} />
            <ModelField setup={setup} />
          </div>
        )}

        {step === STEP_RESULT && (
          <div>
            <h2 style={STEP_TITLE}>{COPY.GUIDED_STEPS[STEP_RESULT]}</h2>
            {probeFailed && (
              <button
                type="button"
                onClick={() => void retryProbe()}
                disabled={busy}
                style={{ ...BUTTON_SECONDARY, marginRight: 8 }}
              >
                {COPY.BUTTONS.RETRY}
              </button>
            )}
          </div>
        )}

        {stepError && (
          <p style={STATUS_ERROR} role="alert">
            {stepError}
          </p>
        )}
        <SaveStatusLine setup={setup} />

        <div style={{ marginTop: 24, display: "flex", justifyContent: "space-between" }}>
          <div>
            {step > STEP_PROVIDER && step < STEP_RESULT && (
              <button
                type="button"
                onClick={goBack}
                style={{ ...BUTTON_SECONDARY, marginRight: 8 }}
              >
                {COPY.BUTTONS.PREVIOUS}
              </button>
            )}
            <button type="button" onClick={exit} style={BUTTON_SECONDARY}>
              {page ? COPY.BUTTONS.EXIT : "Volver a la vista completa"}
            </button>
          </div>

          <div>
            {step < STEP_MODEL && (
              <button type="submit" disabled={busy} style={BUTTON_PRIMARY}>
                {COPY.BUTTONS.NEXT}
              </button>
            )}
            {step === STEP_MODEL && (
              <button type="submit" disabled={busy} style={BUTTON_PRIMARY}>
                {COPY.BUTTONS.FINISH}
              </button>
            )}
            {step === STEP_RESULT && (
              <button
                type="button"
                onClick={() => navigate("/app/chat")}
                style={BUTTON_PRIMARY}
              >
                Ir al chat
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
