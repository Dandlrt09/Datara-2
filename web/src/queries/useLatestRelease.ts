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
 * The latest release, for the settings banner.
 *
 * The server caches its read for ten minutes; the client reuses its answer for
 * the same span so moving around the app does not refetch what the server
 * already knows. A failed read is not retried — the notice simply does not
 * appear, because a failed update check is not an error the user needs to see.
 */
export function useLatestRelease() {
  return useQuery({
    queryKey: ["latest-release"],
    queryFn: () => api.get<LatestRelease>("/api/releases/latest"),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}
