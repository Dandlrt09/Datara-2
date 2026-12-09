import { describe, it, expect, expectTypeOf, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useUploadFile, UploadError, useFileSheets, useSelectFileSheet, useFiles, useFileGroups, useFilesGlobal, FILES_PAGE_SIZE } from "../queries/useFiles";
import type { FileCreateResult, FileGroup, FileListItem, ProfileSummary, UploadedFile } from "../queries/useFiles";

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return wrapper;
}

describe("useUploadFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("threads the AbortSignal into the upload fetch", async () => {
    // Never-resolving fetch keeps the mutation in-flight for inspection.
    const fetchMock = vi.fn(
      (..._args: unknown[]) => new Promise<Response>(() => {}),
    );
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = makeWrapper();
    const { result } = renderHook(() => useUploadFile(), { wrapper });

    const controller = new AbortController();
    result.current.mutate({
      sessionId: "ses-1",
      file: new File(["name,age\nAlice,30\n"], "a.csv"),
      signal: controller.signal,
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBe(controller.signal);

    controller.abort();
    expect((init.signal as AbortSignal).aborted).toBe(true);
  });

  it("works without a signal (backwards compatible)", async () => {
    const fetchMock = vi.fn(
      (..._args: unknown[]) => new Promise<Response>(() => {}),
    );
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = makeWrapper();
    const { result } = renderHook(() => useUploadFile(), { wrapper });

    result.current.mutate({
      sessionId: "ses-1",
      file: new File(["name,age\nAlice,30\n"], "a.csv"),
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeUndefined();
  });

  it("rejects with an UploadError carrying the status and server detail", async () => {
    const detail =
      "A file named 'a.csv' already exists in this session. Delete it first.";
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({ detail }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useUploadFile(), {
      wrapper: makeWrapper(),
    });

    let caught: unknown;
    try {
      await result.current.mutateAsync({
        sessionId: "ses-1",
        file: new File(["x"], "a.csv"),
      });
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(UploadError);
    expect((caught as UploadError).status).toBe(409);
    expect((caught as UploadError).message).toBe(detail);
  });

  it("falls back to the status message when the error body is not JSON", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => {
        throw new SyntaxError("Unexpected token < in JSON");
      },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useUploadFile(), {
      wrapper: makeWrapper(),
    });

    let caught: unknown;
    try {
      await result.current.mutateAsync({
        sessionId: "ses-1",
        file: new File(["x"], "a.csv"),
      });
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(UploadError);
    expect((caught as UploadError).status).toBe(400);
    expect((caught as UploadError).message).toBe("Upload failed: 400");
  });

  it("resolves the upload to the exact FileCreateResponse payload (no profile_summary)", async () => {
    // The POST /api/sessions/{id}/files response model is FileCreateResponse.
    // It never carries a profile_summary, so the mutation result must be the
    // payload verbatim and must not fabricate a key.
    const payload = {
      id: 42,
      filename: "book.xlsx",
      format: "xlsx",
      size_bytes: 2048,
      row_count: 3,
      encoding: null,
      sheet_name: "Data",
      sheets: ["Data", "Meta"],
      created_at: "2026-09-25T10:00:00Z",
    };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 201,
      json: async () => payload,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useUploadFile(), {
      wrapper: makeWrapper(),
    });

    const uploaded = await result.current.mutateAsync({
      sessionId: "ses-1",
      file: new File(["name,age\nAlice,30\n"], "book.xlsx"),
    });

    expect(uploaded).toEqual(payload);
    expect("profile_summary" in uploaded).toBe(false);
  });

  it("pins the corrected types to their server models", () => {
    // Type-level pins: compiled by `tsc -b` (tsconfig includes src/), so a
    // drift back to the old shapes fails `npm run build`, not just this test.
    // Pin the EXACT key sets, not individual keys: the F7 defect class is a
    // fabricated field, so an arbitrary added key must fail here too.
    expectTypeOf<FileCreateResult>().not.toHaveProperty("profile_summary");
    expectTypeOf<keyof FileCreateResult>().toEqualTypeOf<
      | "id"
      | "filename"
      | "format"
      | "size_bytes"
      | "row_count"
      | "encoding"
      | "sheet_name"
      | "sheets"
      | "created_at"
    >();
    expectTypeOf<keyof UploadedFile>().toEqualTypeOf<
      | "id"
      | "filename"
      | "format"
      | "size_bytes"
      | "row_count"
      | "created_at"
      | "has_profile"
    >();
    expectTypeOf<keyof ProfileSummary>().toEqualTypeOf<
      "file_id" | "schema" | "stats" | "sample" | "generated_at"
    >();
    expectTypeOf<ProfileSummary["schema"]["columns"]>().toEqualTypeOf<
      { name: string; dtype: string }[]
    >();
  });
});

describe("useFilesGlobal pagination", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function fileOf(id: number): FileListItem {
    return {
      id,
      filename: `f${id}.csv`,
      format: "csv",
      size_bytes: 10,
      created_at: "2026-09-28T10:00:00Z",
      chat_session_id: "ses-1",
      session_title: "Session 1",
      has_profile: true,
    };
  }

  function jsonResponse(body: unknown) {
    return { ok: true, status: 200, json: async () => body };
  }

  it("fetches the first page at FILES_PAGE_SIZE without a cursor", async () => {
    const firstPage = Array.from({ length: FILES_PAGE_SIZE }, (_, i) =>
      fileOf(FILES_PAGE_SIZE * 2 - i),
    );
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse(firstPage));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useFilesGlobal(), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data.length).toBe(FILES_PAGE_SIZE));

    expect(fetchMock.mock.calls[0][0]).toBe(`/api/files?limit=${FILES_PAGE_SIZE}`);
    // A page that filled the size means an older page may exist.
    expect(result.current.hasMore).toBe(true);
  });

  it("loadMore appends the next older page using the oldest id as cursor", async () => {
    const firstPage = Array.from({ length: FILES_PAGE_SIZE }, (_, i) =>
      fileOf(FILES_PAGE_SIZE * 2 - i),
    );
    const secondPage = [fileOf(3), fileOf(2), fileOf(1)];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(firstPage))
      .mockResolvedValueOnce(jsonResponse(secondPage));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useFilesGlobal(), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data.length).toBe(FILES_PAGE_SIZE));

    await act(async () => {
      await result.current.loadMore();
    });

    const oldestOnFirstPage = firstPage[firstPage.length - 1].id;
    expect(fetchMock.mock.calls[1][0]).toBe(
      `/api/files?limit=${FILES_PAGE_SIZE}&before=${oldestOnFirstPage}`,
    );
    await waitFor(() =>
      expect(result.current.data.length).toBe(FILES_PAGE_SIZE + 3),
    );
    // Flattened newest-first with no duplicate across the page boundary.
    expect(new Set(result.current.data.map((f) => f.id)).size).toBe(
      FILES_PAGE_SIZE + 3,
    );
    expect(result.current.data[0].id).toBe(firstPage[0].id);
    expect(result.current.data[result.current.data.length - 1].id).toBe(1);
    expect(result.current.hasMore).toBe(false);
  });

  it("a short first page reports no more pages and blocks further loads", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([fileOf(2), fileOf(1)]));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useFilesGlobal(), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data.length).toBe(2));
    expect(result.current.hasMore).toBe(false);

    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("useFiles session pagination", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The session endpoint returns `FileResponse`, which has no session fields.
  function fileOf(id: number): UploadedFile {
    return {
      id,
      filename: `f${id}.csv`,
      format: "csv",
      size_bytes: 10,
      created_at: "2026-09-28T10:00:00Z",
      has_profile: true,
    };
  }

  function jsonResponse(body: unknown) {
    return { ok: true, status: 200, json: async () => body };
  }

  it("fetches the selected session's first page without a cursor", async () => {
    const firstPage = Array.from({ length: FILES_PAGE_SIZE }, (_, i) =>
      fileOf(FILES_PAGE_SIZE * 2 - i),
    );
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse(firstPage));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useFiles("ses-1"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data.length).toBe(FILES_PAGE_SIZE));

    expect(fetchMock.mock.calls[0][0]).toBe(
      `/api/sessions/ses-1/files?limit=${FILES_PAGE_SIZE}`,
    );
    expect(result.current.hasMore).toBe(true);
  });

  it("loadMore appends the next older page using the oldest id as cursor", async () => {
    const firstPage = Array.from({ length: FILES_PAGE_SIZE }, (_, i) =>
      fileOf(FILES_PAGE_SIZE * 2 - i),
    );
    const secondPage = [fileOf(3), fileOf(2), fileOf(1)];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(firstPage))
      .mockResolvedValueOnce(jsonResponse(secondPage));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useFiles("ses-1"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.data.length).toBe(FILES_PAGE_SIZE));

    await act(async () => {
      await result.current.loadMore();
    });

    const oldestOnFirstPage = firstPage[firstPage.length - 1].id;
    expect(fetchMock.mock.calls[1][0]).toBe(
      `/api/sessions/ses-1/files?limit=${FILES_PAGE_SIZE}&before=${oldestOnFirstPage}`,
    );
    await waitFor(() =>
      expect(result.current.data.length).toBe(FILES_PAGE_SIZE + 3),
    );
    expect(result.current.data[0].id).toBe(firstPage[0].id);
    expect(result.current.data[result.current.data.length - 1].id).toBe(1);
    expect(result.current.hasMore).toBe(false);
  });

  it("does not fetch while the session id is null", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderHook(() => useFiles(null), { wrapper: makeWrapper() });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  // S10: one request per EXPANDED group. A collapsed group is rendered with
  // the gate off and must issue no request at all.
  it("issues no request for a collapsed group and exactly one for an enabled group", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse([fileOf(1)]));
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = makeWrapper();

    renderHook(() => useFiles("ses-collapsed", false), { wrapper });
    renderHook(() => useFiles("ses-expanded", true), { wrapper });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls).toEqual([
      `/api/sessions/ses-expanded/files?limit=${FILES_PAGE_SIZE}`,
    ]);
    expect(urls.some((url) => url.includes("ses-collapsed"))).toBe(false);
  });

  // S10: a group's files stay cached. Collapsing and re-expanding an already
  // loaded group must not fire another request.
  it("keeps an already-loaded group cached across collapse and re-expand", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse([fileOf(1)]));
    vi.stubGlobal("fetch", fetchMock);

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useFiles("ses-1", enabled),
      { wrapper: makeWrapper(), initialProps: { enabled: true } },
    );
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Collapse, then expand again: the cached page is reused, no refetch.
    rerender({ enabled: false });
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // S10: invalidating the files prefix still refreshes the group, so a stale
  // cache never survives an upload/delete/rename.
  it("refetches an invalidated group when it is re-enabled", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse([fileOf(1)]));
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useFiles("ses-1", enabled),
      { wrapper, initialProps: { enabled: true } },
    );
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    rerender({ enabled: false });
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["files"] });
    });
    rerender({ enabled: true });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});

describe("useFileGroups", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function jsonResponse(body: unknown) {
    return { ok: true, status: 200, json: async () => body };
  }

  function groupOf(count: number): FileGroup {
    return {
      session_id: "ses-1",
      session_title: "Session 1",
      updated_at: "2026-09-28T10:00:00Z",
      file_count: count,
    };
  }

  it("fetches GET /api/files/groups as a bare list", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => jsonResponse([groupOf(2)]));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useFileGroups(), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/files/groups");
    expect(result.current.data?.[0].file_count).toBe(2);
  });

  it("refreshes the affected group's count after an upload (invalidation coherence)", async () => {
    // The group headers carry counts and order, so a file mutation must refetch
    // them too -- otherwise the header keeps saying "2 archivos" after the
    // third upload. The groups key lives under ["files"], which is what the
    // upload mutation invalidates.
    let groupsCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/files/groups") {
        groupsCalls += 1;
        return jsonResponse([groupOf(groupsCalls === 1 ? 2 : 3)]);
      }
      // The upload POST: a FileCreateResponse payload.
      return {
        ok: true,
        status: 201,
        json: async () => ({
          id: 9,
          filename: "new.csv",
          format: "csv",
          size_bytes: 4,
          created_at: "2026-09-28T10:00:00Z",
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = makeWrapper();
    const groups = renderHook(() => useFileGroups(), { wrapper });
    const upload = renderHook(() => useUploadFile(), { wrapper });

    await waitFor(() =>
      expect(groups.result.current.data?.[0].file_count).toBe(2),
    );

    await act(async () => {
      await upload.result.current.mutateAsync({
        sessionId: "ses-1",
        file: new File(["x"], "new.csv"),
      });
    });

    await waitFor(() =>
      expect(groups.result.current.data?.[0].file_count).toBe(3),
    );
    expect(groupsCalls).toBeGreaterThanOrEqual(2);
  });
});

describe("useFileSheets", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests the file's sheet list", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({
      ok: true,
      status: 200,
      json: async () => ({ sheets: ["Data", "Meta"], default_sheet: "Data" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useFileSheets(5), {
      wrapper: makeWrapper(),
    });

    await waitFor(() =>
      expect(result.current.data?.sheets).toEqual(["Data", "Meta"])
    );
    expect(fetchMock.mock.calls[0][0]).toBe("/api/files/5/sheets");
  });

  it("does not fetch when fileId is null", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderHook(() => useFileSheets(null), { wrapper: makeWrapper() });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not fetch when disabled", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderHook(() => useFileSheets(5, false), { wrapper: makeWrapper() });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("useSelectFileSheet", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs the sheet name and invalidates the files + profile queries", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({
      ok: true,
      status: 200,
      json: async () => ({
        file_id: 5,
        filename: "book.xlsx",
        sheet_name: "Meta",
        sheets: ["Data", "Meta"],
        row_count: 1,
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useSelectFileSheet(), { wrapper });

    await result.current.mutateAsync({ fileId: 5, sheetName: "Meta" });

    expect(fetchMock.mock.calls[0][0]).toBe("/api/files/5/sheet");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ sheet_name: "Meta" }));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["files"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["profile", 5] });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["file-sheets", 5],
    });
  });
});
