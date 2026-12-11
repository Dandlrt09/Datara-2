// Provider presets for the setup wizard.

/**
 * What a provider wants before it will answer.
 *
 * Three states, because two were not enough. `required` providers (OpenRouter,
 * Groq) reject a request that carries no key. `none` providers (Ollama, LM
 * Studio) run on the user's own machine and never see one: their field is not
 * rendered at all. `optional` is the compatible server, which may authenticate
 * nobody or rely on the server-side OPENAI_API_KEY fallback — its own guide
 * tells the user to leave the key empty when the server does not ask for it.
 *
 * A single boolean could not say this: it governed both "is the field shown"
 * and "is the key mandatory", so marking `custom` optional used to mean hiding
 * the field from the servers that do require authentication.
 */
export type ApiKeyMode = "required" | "optional" | "none";

export interface ProviderPreset {
  id: string;
  label: string;
  defaultBaseUrl: string;
  apiKeyMode: ApiKeyMode;
}

export const PRESETS: ProviderPreset[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    apiKeyMode: "required",
  },
  {
    id: "ollama",
    label: "Ollama",
    defaultBaseUrl: "http://localhost:11434/v1",
    apiKeyMode: "none",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    defaultBaseUrl: "http://localhost:1234/v1",
    apiKeyMode: "none",
  },
  {
    id: "groq",
    label: "Groq",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    apiKeyMode: "required",
  },
  {
    id: "custom",
    label: "Custom",
    defaultBaseUrl: "",
    apiKeyMode: "optional",
  },
];
