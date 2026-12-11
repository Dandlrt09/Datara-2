import { useMutation } from "@tanstack/react-query";
import { api } from "../../lib/api";

export interface ModelInfo {
  id: string;
  name: string;
}

export interface FetchModelsError {
  code: "no_provider" | "provider_error" | "timeout" | "network";
  message: string;
}

export interface ModelsResponse {
  models: ModelInfo[];
  error: FetchModelsError | null;
}

export interface ProbeError {
  code: "no_provider" | "no_model" | "provider_error" | "timeout" | "network";
  message: string;
}

/**
 * The answer of a real connection test: `POST /api/settings/probe` spends one
 * token of the configured model instead of listing models.
 *
 * Listing models was never a credential test: OpenRouter's model list answers
 * 200 with no key and with a garbage one, so the app used to report "Conectado"
 * for a key that could not chat at all.
 */
export interface ProbeResponse {
  ok: boolean;
  model: string | null;
  error: ProbeError | null;
}

/** What the caller wants to test before it is saved. Every field is optional
 * and falls back to the stored row on the server. */
export interface ProbeCandidate {
  provider_type?: string | null;
  base_url?: string | null;
  api_key?: string | null;
  default_model?: string | null;
}

/** A real completion is slower than a model listing: the server waits up to
 * 20s, so the client cap has to sit above it and only catch a hung transport. */
export const PROBE_TIMEOUT_MS = 30000;

/** Client-side cap for the probe call. Larger than the server's 5s httpx
 * timeout so the server usually answers first; this only catches a hung
 * transport (proxy/DNS/server never responding) that would otherwise leave
 * the caller in its "checking" state forever. */
export const MODEL_FETCH_TIMEOUT_MS = 15000;

export function useFetchModels() {
  const mutation = useMutation({
    mutationFn: async (): Promise<ModelsResponse> => {
      const controller = new AbortController();
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<ModelsResponse>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          resolve({
            models: [],
            error: { code: "timeout", message: "Request timed out" },
          });
        }, MODEL_FETCH_TIMEOUT_MS);
      });
      try {
        // Race instead of relying solely on the fetch abort: a hung
        // transport (proxy/DNS) may never surface the AbortError, and the
        // same shape the server returns still reaches the caller.
        return await Promise.race([
          api.post<ModelsResponse>("/api/settings/models", undefined, {
            signal: controller.signal,
          }),
          timeout,
        ]);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return {
            models: [],
            error: { code: "timeout", message: "Request timed out" },
          };
        }
        throw err;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (timedOut) controller.abort();
      }
    },
  });

  const probe = useMutation({
    mutationFn: async (candidate?: ProbeCandidate): Promise<ProbeResponse> => {
      const controller = new AbortController();
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<ProbeResponse>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          resolve({
            ok: false,
            model: null,
            error: { code: "timeout", message: "Request timed out" },
          });
        }, PROBE_TIMEOUT_MS);
      });
      try {
        return await Promise.race([
          api.post<ProbeResponse>("/api/settings/probe", candidate ?? undefined, {
            signal: controller.signal,
          }),
          timeout,
        ]);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return {
            ok: false,
            model: null,
            error: { code: "timeout", message: "Request timed out" },
          };
        }
        throw err;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (timedOut) controller.abort();
      }
    },
  });

  return {
    models: mutation.data?.models || [],
    isLoading: mutation.isPending,
    error: mutation.error || (mutation.data?.error ? new Error(mutation.data.error.message) : null),
    fetchModels: mutation.mutateAsync,
    probeConnection: probe.mutateAsync,
  };
}