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
  CARD,
  HINT,
  PAGE_LEDE,
  QUESTION,
  STATUS_ERROR,
  STEP_COUNTER,
  segmentStyle,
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
      // model step cannot list or probe anything. `persistAndProbe` (not
      // `persist`) is what applies the rule: a key typed here is tested before
      // it is written, so re-running this wizard cannot overwrite a working key
      // with a rejected one.
      const result = await setup.persistAndProbe("credentials");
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

  /** Back to the key when the probe says the credential is the problem. */
  const reviewCredentials = () => {
    setStepError(null);
    setup.resetStatus();
    setStep(STEP_CREDENTIALS);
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
  const total = COPY.GUIDED_STEPS.length;
  // A saved row that the provider rejects is not success, and the heading must
  // not claim it is.
  // A blocked save never reached the server: the copy must not claim the row
  // was written.
  const blocked = step === STEP_RESULT && setup.status === "blocked";
  const failed = step === STEP_RESULT && (probeFailed || blocked);
  const title = blocked
    ? COPY.GUIDED.BLOCKED_TITLE
    : failed
      ? COPY.GUIDED.FAILED_TITLE
      : COPY.GUIDED.TITLES[step];
  const lede = blocked
    ? COPY.GUIDED.BLOCKED_LEDE
    : failed
      ? COPY.GUIDED.FAILED_LEDE
      : COPY.GUIDED.LEDES[step];

  const flow = (
    <>
      {/* Four segments, no step names: the counter says where you are and the
          question says what you are deciding. */}
      <div
        style={{ display: "flex", gap: 6 }}
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={step + 1}
        aria-label={COPY.GUIDED.STEP(step + 1, total)}
      >
        {COPY.GUIDED_STEPS.map((label, index) => (
          <span key={label} style={segmentStyle(index <= step)} />
        ))}
      </div>

      <p style={STEP_COUNTER}>{COPY.GUIDED.STEP(step + 1, total)}</p>
      <h1 style={QUESTION}>{title}</h1>
      <p style={PAGE_LEDE}>{lede}</p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void goNext();
        }}
        noValidate
      >
        {step === STEP_PROVIDER && <ProviderChoices setup={setup} />}

        {step === STEP_CREDENTIALS && (
          <div>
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
            <RecommendedModels setup={setup} />
            <ModelField setup={setup} />
          </div>
        )}

        {step === STEP_RESULT && (
          <div>
            <p style={HINT}>
              {setup.preset?.label}
              {setup.values.default_model ? ` · ${setup.values.default_model}` : ""}
            </p>
            {blocked && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => void setup.forceSave("model")}
                  disabled={busy}
                  style={BUTTON_SECONDARY}
                >
                  {COPY.BUTTONS.SAVE_ANYWAY}
                </button>
                <button type="button" onClick={reviewCredentials} style={BUTTON_SECONDARY}>
                  {COPY.BUTTONS.REVIEW_CREDENTIALS}
                </button>
              </div>
            )}
            {probeFailed && !blocked && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => void retryProbe()}
                  disabled={busy}
                  style={BUTTON_SECONDARY}
                >
                  {COPY.BUTTONS.RETRY}
                </button>
                <button type="button" onClick={reviewCredentials} style={BUTTON_SECONDARY}>
                  {COPY.BUTTONS.REVIEW_CREDENTIALS}
                </button>
              </div>
            )}
          </div>
        )}

        {stepError && (
          <p style={STATUS_ERROR} role="alert">
            {stepError}
          </p>
        )}
        <SaveStatusLine setup={setup} />

        <div style={{ marginTop: 24, display: "flex", justifyContent: "space-between", gap: 12 }}>
          <div>
            {step > STEP_PROVIDER && step < STEP_RESULT && (
              <button type="button" onClick={goBack} style={{ ...BUTTON_SECONDARY, marginRight: 8 }}>
                {COPY.BUTTONS.PREVIOUS}
              </button>
            )}
            {step < STEP_RESULT && (
              <button type="button" onClick={exit} style={BUTTON_SECONDARY}>
                {page ? COPY.BUTTONS.EXIT : "Volver a la vista completa"}
              </button>
            )}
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
            {step === STEP_RESULT && !failed && (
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
    </>
  );

  // The page is the designed one: one card, centred, one question per screen.
  if (page) {
    return (
      <div style={{ ...CARD, width: "100%", maxWidth: 640, margin: "0 auto" }}>{flow}</div>
    );
  }
  return flow;
}
