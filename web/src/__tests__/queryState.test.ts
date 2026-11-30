import { describe, it, expect } from "vitest";
import { queryUiState, type QueryStateInput } from "../lib/queryState";

/** A fully resolved observer; every test overrides only what it exercises. */
function input(overrides: Partial<QueryStateInput> = {}): QueryStateInput {
  return {
    isPending: false,
    isError: false,
    isFetching: false,
    fetchStatus: "idle",
    ...overrides,
  };
}

describe("queryUiState", () => {
  it("resolves a failed observer as error", () => {
    expect(queryUiState(input({ isError: true }))).toBe("error");
  });

  it("resolves a failed revalidation over cached data as stale (T7)", () => {
    // The screen already resolved once and still holds that result: the failed
    // revalidation must not throw it away, it must mark it as old.
    expect(queryUiState(input({ isError: true, hasData: true }))).toBe("stale");
  });

  it("keeps a failed first read as error, with no data to keep", () => {
    expect(queryUiState(input({ isError: true, hasData: false }))).toBe(
      "error",
    );
    // Opt-in: a caller that does not report its data keeps the old answer.
    expect(queryUiState(input({ isError: true }))).toBe("error");
  });

  it("resolves a paused fetch as paused (the offline case)", () => {
    // The exact live-validated shape: pending, not fetching, not error.
    expect(
      queryUiState(
        input({
          isPending: true,
          isFetching: false,
          fetchStatus: "paused",
        }),
      ),
    ).toBe("paused");
  });

  it("resolves a pending, fetching observer as loading", () => {
    expect(
      queryUiState(
        input({
          isPending: true,
          isFetching: true,
          fetchStatus: "fetching",
        }),
      ),
    ).toBe("loading");
  });

  it("resolves a pending, non-fetching observer as idle", () => {
    expect(
      queryUiState(
        input({
          isPending: true,
          isFetching: false,
          fetchStatus: "idle",
        }),
      ),
    ).toBe("idle");
  });

  it("resolves a settled observer as ready", () => {
    expect(queryUiState(input())).toBe("ready");
  });

  it("keeps the resolution order: error wins over paused and loading", () => {
    expect(
      queryUiState(
        input({
          isError: true,
          isPending: true,
          isFetching: true,
          fetchStatus: "paused",
        }),
      ),
    ).toBe("error");
    expect(
      queryUiState(
        input({
          isPending: true,
          isFetching: true,
          fetchStatus: "paused",
        }),
      ),
    ).toBe("paused");
  });

  it("returns idle for an incomplete state instead of throwing", () => {
    // A mock that forgot the fields must not be able to make an empty state
    // pass, and must never crash the render.
    expect(
      queryUiState({ isPending: true } as unknown as QueryStateInput),
    ).toBe("idle");
    expect(queryUiState(null as unknown as QueryStateInput)).toBe("idle");
  });

  it("returns idle for a state whose fields have the wrong type", () => {
    expect(
      queryUiState({
        isPending: true,
        isError: false,
        isFetching: true,
        fetchStatus: "online",
      } as unknown as QueryStateInput),
    ).toBe("idle");
    expect(
      queryUiState({
        isPending: "yes",
        isError: false,
        isFetching: true,
        fetchStatus: "idle",
      } as unknown as QueryStateInput),
    ).toBe("idle");
  });
});
