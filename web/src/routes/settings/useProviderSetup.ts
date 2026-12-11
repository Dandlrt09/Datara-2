// One engine for provider configuration, shared by every screen variant.
//
// Before this file, `routes/Setup.tsx` (wizard) and `routes/SettingsView.tsx`
// (hub) each reimplemented the same rules: which provider is selected, whether
// the model comes from the server whitelist or from free text, when to save,
// and what "saved" is allowed to claim. Two copies of a rule are two chances to
// diverge, and no test checked that the two screens agreed.
//
// The rules that live here (and therefore nowhere else):
//   - prefill from saved settings, keeping a stored provider that no preset
//     carries instead of silently dropping it (S4)
//   - switching provider resets base_url to the preset default and clears the
//     model (stale-URL prevention)
//   - the model gate mirror decides list vs free text (`modelGate.ts`)
//   - the honest save lifecycle: PUT first, probe after, and never claim
//     "Connected" without a successful probe
//   - validation of the provider, the credentials and the model
//
// Presentation stays in the screens. Paths keep living under `routes/settings/`
// while `routes/setup/` still holds the shared data files (`presets.ts`,
// `copy.ts`, `useFetchModels.ts`): the wizard route only disappears in the
// variants the maintainer has not chosen yet.

import { useCallback, useEffect, useRef, useState } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import {
  useSettings,
  useUpdateSettings,
  type UserSettings,
} from "../../queries/useSettings";
import { COPY } from "../setup/copy";
import { PRESETS, type ApiKeyMode } from "../setup/presets";
import {
  useFetchModels,
  type ModelInfo,
  type ModelsResponse,
} from "../setup/useFetchModels";
import { isProviderConfigured } from "./configured";
import { isModelRestricted } from "./modelGate";
import { modelsForProvider, type RecommendedModel } from "./recommended";

export type ProviderId =
  | "openrouter"
  | "ollama"
  | "lmstudio"
  | "groq"
  | "custom";

export interface ProviderForm {
  provider_type: string;
  base_url: string;
  api_key: string;
  default_model: string;
}

export type SaveStatus =
  | "idle"
  /** The candidate credential was rejected, so nothing was persisted. */
  | "blocked"
  | "saving"
  | "checking"
  | "saved"
  | "connected"
  | "saved-unverified"
  | "save-error";

/** Which part of the configuration a save covers. */
export type SaveScope = "credentials" | "model" | "all";

/** A save either reports the server's answer or a message fit for the user. */
export type SaveResult =
  | { ok: true; saved: UserSettings }
  | { ok: false; message: string };

/**
 * One selectable provider: a shipped preset, or a stored value that no preset
 * carries (S4 — shown as an option instead of being dropped).
 */
export interface ProviderOption {
  id: string;
  label: string;
  defaultBaseUrl: string;
  apiKeyMode: ApiKeyMode;
  legacy: boolean;
}

/** Extract a human-readable reason from an ApiError (FastAPI 422 detail).
 *
 * Three detail shapes reach here: a plain string, FastAPI's validation list of
 * {msg}, and the domain rejection object {code, message} the SSRF guard raises
 * (BaseUrlRejected). The last one must not surface as a bare "API error 422":
 * known codes map to the same Spanish copy the screens show.
 */
export function saveErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "body" in error) {
    const detail = (error as { body?: { detail?: unknown } }).body?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && detail[0] && typeof detail[0] === "object") {
      return String((detail[0] as { msg?: unknown }).msg ?? "invalid value");
    }
    if (detail && typeof detail === "object") {
      const code = (detail as { code?: unknown }).code;
      if (code === "invalid_base_url") return COPY.SSRF_REJECTION;
    }
  }
  return error instanceof Error ? error.message : "unknown error";
}

export interface ProviderSetup {
  settings: UserSettings | undefined;
  isLoading: boolean;
  /** F7 (T10): the raw settings-observer fields consumers need to resolve an
   * honest UI state (`queryUiState`). Sourced from the single `useSettings()`
   * call below — never a second one. */
  isPending: boolean;
  isFetching: boolean;
  fetchStatus: "fetching" | "paused" | "idle";
  /** A stored provider and a stored model (see `configured.ts`). */
  isConfigured: boolean;
  /** The stored provider id ("" when none was ever saved). */
  storedProvider: string;
  /** Failure of the settings query itself (the screen shows it and can retry). */
  settingsError: Error | null;
  refetchSettings(): void;

  form: UseFormReturn<ProviderForm>;
  values: ProviderForm;
  providerOptions: ProviderOption[];
  preset: ProviderOption | undefined;
  presetDefault: string;
  hasPresetDefault: boolean;
  chooseProvider(id: string): void;
  /** Manual URL override: a preset URL is locked until the user asks to edit it. */
  urlUnlocked: boolean;
  unlockUrl(): void;
  lockUrl(): void;
  restorePresetDefaultUrl(): void;

  isRestricted: boolean;
  allowedModels: string[];
  modelOptions: string[];
  recommendedModels: RecommendedModel[];
  /** Provider-specific placeholder for the free-text model entry. */
  modelPlaceholder: string;

  liveModels: ModelInfo[];
  modelsLoading: boolean;
  modelsError: Error | null;
  refreshModels(): Promise<ModelsResponse>;
  modelQuery: string;
  setModelQuery(query: string): void;
  visibleModels: ModelInfo[];

  validateProvider(values: ProviderForm): string | null;
  /**
   * `requireApiKey` belongs to the guided flow, where the step exists to
   * collect the key and an empty one would send the user forward with nothing.
   * The full view deliberately does not require it: the server falls back to
   * the OPENAI_API_KEY environment variable, which the client cannot see.
   *
   * Which providers can block is `apiKeyMode === "required"`, not "the field is
   * shown": a compatible server shows the field and still accepts an empty key
   * (see `presets.ts`).
   */
  validateCredentials(values: ProviderForm, requireApiKey?: boolean): string | null;
  validateModel(values: ProviderForm): string | null;

  persist(scope: SaveScope): Promise<SaveResult>;
  persistAndProbe(scope: SaveScope): Promise<SaveResult>;
  /**
   * Ask the provider whether it answers, without saving anything. The save bar
   * offers it next to the save so "is it connected?" never costs a write.
   */
  probe(): Promise<void>;
  /**
   * Save even though the credential did not answer. The escape hatch: a local
   * server that is not running yet, or a provider under maintenance, must still
   * be configurable in advance.
   */
  forceSave(scope: SaveScope): Promise<SaveResult>;

  status: SaveStatus;
  statusDetail: string | null;
  resetStatus(): void;
}

export function useProviderSetup(): ProviderSetup {
  const {
    data: settings,
    isLoading,
    isPending,
    isFetching,
    fetchStatus,
    error: settingsError,
    refetch,
  } = useSettings();
  const updateSettings = useUpdateSettings();
  const {
    models,
    isLoading: modelsLoading,
    error: modelsError,
    fetchModels,
    probeConnection,
  } = useFetchModels();

  const form = useForm<ProviderForm>({
    defaultValues: {
      provider_type: "",
      base_url: "",
      api_key: "",
      default_model: "",
    },
  });
  const { watch, setValue, reset } = form;

  const [modelQuery, setModelQuery] = useState("");
  const [urlUnlocked, setUrlUnlocked] = useState(false);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [statusDetail, setStatusDetail] = useState<string | null>(null);

  // A stored provider that no preset carries (S4). The server type is a
  // Literal over the five presets, so this only happens for a value written by
  // an older or different server — cheap insurance, and it keeps the two
  // screens from disagreeing about the same row.
  const storedProvider = settings?.provider_type ?? "";
  const legacyProvider =
    storedProvider !== "" && !PRESETS.some((p) => p.id === storedProvider)
      ? storedProvider
      : null;

  const isConfigured = isProviderConfigured(settings);

  const providerOptions: ProviderOption[] = [
    ...PRESETS.map((p) => ({ ...p, legacy: false })),
    ...(legacyProvider
      ? [
          {
            id: legacyProvider,
            label: COPY.LEGACY_PROVIDER_LABEL(legacyProvider),
            defaultBaseUrl: "",
            // A provider written by an older server: keep the strict rule,
            // since nothing says whether it authenticates.
            apiKeyMode: "required" as const,
            legacy: true,
          },
        ]
      : []),
  ];

  // Prefill once per mount, when settings first arrive. React Query refetches
  // on window focus and after every save; re-prefilling on each response would
  // wipe whatever the user is typing, so the saved truth reaches the user
  // through the status line instead.
  const prefilled = useRef(false);
  useEffect(() => {
    if (!settings || prefilled.current) return;
    prefilled.current = true;
    const stored = settings.provider_type ?? "";
    const storedPreset = PRESETS.find((p) => p.id === stored);
    setUrlUnlocked(false);
    reset({
      // S4: a stored value is never replaced by "" here; an unknown one is
      // carried by the legacy option above.
      provider_type: stored,
      // A saved URL wins, including a gateway override; the preset default
      // fills in when nothing was saved.
      base_url: settings.base_url ?? storedPreset?.defaultBaseUrl ?? "",
      api_key: "",
      default_model: settings.default_model ?? "",
    });
  }, [settings, reset]);

  const values = watch();
  const preset = providerOptions.find((p) => p.id === values.provider_type);
  const presetDefault = preset?.defaultBaseUrl ?? "";
  const hasPresetDefault = presetDefault !== "";
  const isRestricted = isModelRestricted(values.provider_type);
  const allowedModels = settings?.allowed_models ?? [];
  const recommendedModels = modelsForProvider(values.provider_type);
  const modelPlaceholder =
    COPY.MODEL_PLACEHOLDERS[values.provider_type] ?? COPY.MODEL_PLACEHOLDER_DEFAULT;

  const chooseProvider = useCallback(
    (id: string) => {
      const next = PRESETS.find((p) => p.id === id);
      setValue("provider_type", id);
      setValue("base_url", next?.defaultBaseUrl ?? "");
      setValue("default_model", "");
      setModelQuery("");
      // A new provider means a new default URL: a manual override from the
      // previous provider must not leak into it.
      setUrlUnlocked(false);
      setStatus("idle");
      setStatusDetail(null);
    },
    [setValue],
  );

  const unlockUrl = useCallback(() => setUrlUnlocked(true), []);
  const lockUrl = useCallback(() => setUrlUnlocked(false), []);
  const restorePresetDefaultUrl = useCallback(
    () => setValue("base_url", presetDefault),
    [setValue, presetDefault],
  );

  // Dropdown options: the server whitelist, plus a stored model that predates
  // it, so the current selection is never lost.
  const modelOptions =
    settings?.default_model && !allowedModels.includes(settings.default_model)
      ? [settings.default_model, ...allowedModels]
      : allowedModels;

  // Live list: restricted providers show only the whitelisted ids; the others
  // own their catalog. An empty whitelist filters nothing — the chat-time gate
  // and its recovery banner remain the backstop.
  const selectableModels = isRestricted
    ? models.filter((m) => allowedModels.includes(m.id))
    : models;
  const normalizedQuery = modelQuery.trim().toLowerCase();
  const visibleModels =
    normalizedQuery === ""
      ? selectableModels
      : selectableModels.filter(
          (m) =>
            m.id.toLowerCase().includes(normalizedQuery) ||
            m.name.toLowerCase().includes(normalizedQuery),
        );

  const refreshModels = useCallback(() => fetchModels(), [fetchModels]);

  const validateProvider = (v: ProviderForm) =>
    v.provider_type ? null : COPY.PROVIDER_REQUIRED;

  const validateCredentials = (v: ProviderForm, requireApiKey?: boolean) => {
    const option = providerOptions.find((p) => p.id === v.provider_type);
    if (!option) return COPY.PROVIDER_REQUIRED;
    if (option.id === "custom" && !v.base_url.trim()) return COPY.BASE_URL_REQUIRED;
    if (!requireApiKey || option.apiKeyMode !== "required") return null;
    // A stored key counts: re-entering the flow must not force retyping a key
    // the server already holds (the PUT keeps it when api_key is omitted).
    const hasStoredKey = settings?.has_api_key === true;
    return v.api_key.trim() || hasStoredKey ? null : COPY.KEY_REQUIRED;
  };

  const validateModel = (v: ProviderForm) => {
    const model = v.default_model.trim();
    if (!model) return COPY.MODEL_REQUIRED;
    // Only enforce the whitelist when it is known: an absent or empty whitelist
    // must not dead-end the flow.
    if (
      isModelRestricted(v.provider_type) &&
      allowedModels.length > 0 &&
      !allowedModels.includes(model)
    ) {
      return COPY.MODEL_NOT_ALLOWED;
    }
    return null;
  };

  const buildPayload = (v: ProviderForm, scope: SaveScope) => {
    const payload: Parameters<typeof updateSettings.mutateAsync>[0] = {};
    if (scope !== "model") {
      payload.provider_type = (v.provider_type || null) as ProviderId | null;
      // An empty base_url clears the stored one on the server (the API
      // documents an empty string as "clear").
      payload.base_url = v.base_url.trim();
      const key = v.api_key.trim();
      // Omitting the key keeps the stored one (server-side COALESCE).
      if (key) payload.api_key = key;
    }
    if (scope !== "credentials") {
      const model = v.default_model.trim();
      if (model) payload.default_model = model;
    }
    return payload;
  };

  const persist = async (scope: SaveScope): Promise<SaveResult> => {
    setStatus("saving");
    setStatusDetail(null);
    try {
      const saved = await updateSettings.mutateAsync(
        buildPayload(form.getValues(), scope),
      );
      // Leave the in-flight status on success. Without this, every screen that
      // derives "busy" from it stays disabled forever: the guided flow saved
      // the credentials, kept `saving`, and its Finalizar button could never
      // submit the model (regression caught by Setup.test.tsx).
      setStatus("saved");
      // The server now holds the key; the input must not keep showing it as
      // if it still had to be sent.
      if (scope !== "model") setValue("api_key", "");
      return { ok: true, saved };
    } catch (err) {
      const message = saveErrorMessage(err);
      setStatus("save-error");
      setStatusDetail(message);
      return { ok: false, message };
    }
  };

  /**
   * Does this save carry a credential the server does not have yet?
   *
   * Only then is the candidate tested *before* it is written. The key is
   * write-only and the upsert overwrites it, so saving one the provider rejects
   * destroys a working configuration with no way back — that changed
   * credential is the one case worth blocking. A model change never blocks, and
   * a preset URL that nobody edited is not a new credential.
   */
  const carriesNewCredential = () => {
    const v = form.getValues();
    // Clearing the provider carries no credential to test.
    if (!v.provider_type) return false;
    const typedKey = v.api_key.trim() !== "";
    const candidateUrl = v.base_url.trim();
    const storedUrl = (settings?.base_url ?? "").trim();
    const editedUrl = candidateUrl !== storedUrl && candidateUrl !== presetDefault;
    const switchedProvider =
      v.provider_type !== (settings?.provider_type ?? "") && settings?.has_api_key === true;
    return typedKey || editedUrl || switchedProvider;
  };

  const persistAndProbe = async (scope: SaveScope): Promise<SaveResult> => {
    const v = form.getValues();
    let verifiedBeforeSaving = false;

    if (carriesNewCredential()) {
      setStatus("checking");
      setStatusDetail(null);
      let probeResult;
      try {
        // The probe must call a model the *selected* provider knows. When the
        // model in the form belongs to the previous provider (switching
        // providers clears it, and the stored row still holds the old one), the
        // provider's recommended model is the honest thing to test the key
        // with: the credentials step tests a credential, not a model choice.
        const catalog = modelsForProvider(v.provider_type);
        const formModel = v.default_model.trim();
        const formModelFits =
          formModel !== "" &&
          (catalog.length === 0 || catalog.some((m) => m.model === formModel));
        const probeModel = formModelFits
          ? formModel
          : (catalog.find((m) => m.recommended)?.model ?? (formModel || null));

        probeResult = await probeConnection({
          provider_type: v.provider_type || null,
          base_url: v.base_url.trim() || null,
          api_key: v.api_key.trim() || null,
          default_model: probeModel,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        setStatus("blocked");
        setStatusDetail(message);
        return { ok: false, message };
      }
      if (!probeResult.ok) {
        // Nothing is written: the previous configuration stays intact.
        const message = probeResult.error?.message ?? "El proveedor no respondió.";
        setStatus("blocked");
        setStatusDetail(message);
        return { ok: false, message };
      }
      verifiedBeforeSaving = true;
    }

    const result = await persist(scope);
    if (!result.ok) return result;

    // The exact values that were just verified are the ones now stored: no
    // second probe, no second token.
    if (verifiedBeforeSaving) {
      setStatus("connected");
      setStatusDetail(null);
      return result;
    }

    // Trust the server-returned provider_type; fall back to the submitted
    // value when the response omits it. A falsy value means the provider was
    // cleared: there is nothing to verify, so a plain success is honest.
    const effectiveProvider =
      result.saved?.provider_type ?? form.getValues().provider_type ?? null;
    if (!effectiveProvider) {
      setStatus("saved");
      return result;
    }

    setStatus("checking");
    try {
      const res = await probeConnection();
      if (res.ok) {
        setStatus("connected");
        setStatusDetail(null);
      } else {
        setStatus("saved-unverified");
        setStatusDetail(res.error?.message ?? "");
      }
    } catch (err) {
      setStatus("saved-unverified");
      setStatusDetail(err instanceof Error ? err.message : "unknown error");
    }
    return result;
  };

  /** The escape hatch: write it anyway and report honestly what the probe says. */
  const forceSave = async (scope: SaveScope): Promise<SaveResult> => {
    const result = await persist(scope);
    if (!result.ok) return result;
    await probe();
    return result;
  };

  const probe = useCallback(
    async (candidate?: {
      provider_type?: string | null;
      base_url?: string | null;
      api_key?: string | null;
      default_model?: string | null;
    }) => {
    setStatus("checking");
    setStatusDetail(null);
    try {
      // A real call, not a model listing: see `ProbeResponse` for why listing
      // models proved nothing about the key.
      const res = await probeConnection(candidate);
      if (res.ok) {
        setStatus("connected");
        setStatusDetail(null);
      } else {
        setStatus("saved-unverified");
        setStatusDetail(res.error?.message ?? COPY.STATUS.UNVERIFIED(""));
      }
    } catch (err) {
      setStatus("saved-unverified");
      setStatusDetail(err instanceof Error ? err.message : "unknown error");
    }
    },
    [probeConnection],
  );

  const resetStatus = useCallback(() => {
    setStatus("idle");
    setStatusDetail(null);
  }, []);

  return {
    settings,
    isLoading,
    isPending,
    isFetching,
    fetchStatus,
    isConfigured,
    storedProvider,
    settingsError: settingsError ?? null,
    refetchSettings: () => void refetch(),
    form,
    values,
    providerOptions,
    preset,
    presetDefault,
    hasPresetDefault,
    chooseProvider,
    urlUnlocked,
    unlockUrl,
    lockUrl,
    restorePresetDefaultUrl,
    isRestricted,
    allowedModels,
    modelOptions,
    recommendedModels,
    modelPlaceholder,
    liveModels: models,
    modelsLoading,
    modelsError,
    refreshModels,
    modelQuery,
    setModelQuery,
    visibleModels,
    validateProvider,
    validateCredentials,
    validateModel,
    persist,
    persistAndProbe,
    forceSave,
    probe,
    status,
    statusDetail,
    resetStatus,
  };
}
