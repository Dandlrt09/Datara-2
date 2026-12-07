import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

export interface UserSettings {
  user_id: number;
  /** True when an API key is stored server-side. The key itself never
   * leaves the server. */
  has_api_key: boolean;
  default_model?: string | null;
  /** Models the server accepts for default_model (drives the UI dropdown). */
  allowed_models?: string[];
  provider_type?: "openrouter" | "ollama" | "lmstudio" | "groq" | "custom" | null;
  base_url?: string | null;
  /** Resolved per-file upload cap the server will enforce (bytes). The
   * Archivos size bar measures against it; absent or non-positive means the
   * limit was not read, and the bar says so instead of assuming 100 MB. */
  max_upload_bytes?: number | null;
  /** Display preferences. GET always answers with an effective value. */
  number_format?: "es" | "intl";
  date_format?: "relative" | "absolute";
  currency_symbol?: "US$" | "$" | "USD" | "none";
  open_behavior?: "new_session" | "last_session";
}

export function useSettings() {
  return useQuery({
    queryKey: ["settings"],
    queryFn: () => api.get<UserSettings>("/api/settings"),
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { 
      api_key?: string; 
      default_model?: string;
      provider_type?: "openrouter" | "ollama" | "lmstudio" | "groq" | "custom" | null;
      base_url?: string | null;
      number_format?: "es" | "intl";
      date_format?: "relative" | "absolute";
      currency_symbol?: "US$" | "$" | "USD" | "none";
      open_behavior?: "new_session" | "last_session";
    }) =>
      api.put<UserSettings>("/api/settings", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings"] }),
  });
}