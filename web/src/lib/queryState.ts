/**
 * F7 (T10 / S3 / D3): the single honest UI state of a React Query observer.
 *
 * The defect this fixes: React Query's default `networkMode: "online"` PAUSES
 * a query when the browser is offline and there is no cached data. A paused
 * query reports `isPending: true`, `isFetching: false`, `isError: false`, so
 * the old gate `!isLoading && !isError` fell through to the EMPTY branch — the
 * user read "Todavía no hay datos" when nothing had even been requested.
 * Resolving by the observer's real fields gives that case its own state
 * (`paused`) instead of a lie.
 *
 * Resolution order is fixed:
 *   isError && hasData       -> "stale"
 *   isError                  -> "error"
 *   fetchStatus === "paused" -> "paused"
 *   isPending                -> "loading" when isFetching, otherwise "idle"
 *   otherwise                -> "ready"
 *
 * F7-advisories (T7 / D2) adds "stale": a failed revalidation over data that
 * is already on screen. A failed FIRST read is an error -- there is nothing to
 * show -- but a failed revalidation is not: the screen already resolved, and
 * replacing what the analyst had with an error card loses data they could
 * still use. `hasData` is opt-in, so a caller that does not report its data
 * keeps the previous answer.
 *
 * Only "ready" may render an empty state; "idle" (a deliberately disabled
 * query, e.g. messages with no session) renders nothing.
 *
 * Defensive by design: if any of the four fields is missing or of the wrong
 * type at runtime, this returns "idle" (render nothing) instead of throwing.
 * A mock that lies must not be able to make the empty state pass, and a shape
 * surprise must never crash the app.
 */
export type QueryUiState =
  | "paused"
  | "loading"
  | "idle"
  | "error"
  | "stale"
  | "ready";

export interface QueryStateInput {
  isPending: boolean;
  isError: boolean;
  isFetching: boolean;
  fetchStatus: "fetching" | "paused" | "idle";
  /** Whether the observer still holds data from an earlier successful read.
   * Optional: only the surfaces that keep old data on screen (T7) report it. */
  hasData?: boolean;
}

function isQueryStateInput(value: unknown): value is QueryStateInput {
  if (value === null || typeof value !== "object") return false;
  const q = value as Record<string, unknown>;
  const validFetchStatus =
    q.fetchStatus === "fetching" ||
    q.fetchStatus === "paused" ||
    q.fetchStatus === "idle";
  const validHasData = q.hasData === undefined || typeof q.hasData === "boolean";
  return (
    typeof q.isPending === "boolean" &&
    typeof q.isError === "boolean" &&
    typeof q.isFetching === "boolean" &&
    validFetchStatus &&
    validHasData
  );
}

export function queryUiState(q: QueryStateInput): QueryUiState {
  if (!isQueryStateInput(q)) return "idle";
  if (q.isError) return q.hasData === true ? "stale" : "error";
  if (q.fetchStatus === "paused") return "paused";
  if (q.isPending) return q.isFetching ? "loading" : "idle";
  return "ready";
}
