import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";

/** F8/S2: the latest published GitHub Release, read by the update notice. */
export interface LatestRelease {
  /** The published `X.Y.Z`, or null when there is no release (or no answer). */
  latest_version: string | null;
  /** The release page, where the user downloads from by hand. */
  release_url: string | null;
  /** The Windows zip's SHA-256, or null when the backend could not read it. */
  sha256: string | null;
  /** Whether `latest_version` is newer than the version running. */
  update_available: boolean;
}

/**
 * How long the client reuses its answer, in milliseconds.
 *
 * The server caches its read for ten minutes (`CACHE_TTL_SECONDS` in
 * `server/services/releases.py`). This window is deliberately longer than that
 * TTL: if the two were equal, a query going stale at the same instant the
 * server cache expires would pay a real upstream request. Keep it strictly
 * greater than the server TTL.
 */
export const LATEST_RELEASE_STALE_TIME_MS = 15 * 60 * 1000;

/**
 * The latest release, for the settings banner.
 *
 * A failed read is not retried — the notice simply does not appear, because a
 * failed update check is not an error the user needs to see.
 */
export function useLatestRelease() {
  return useQuery({
    queryKey: ["latest-release"],
    queryFn: () => api.get<LatestRelease>("/api/releases/latest"),
    staleTime: LATEST_RELEASE_STALE_TIME_MS,
    retry: false,
  });
}
