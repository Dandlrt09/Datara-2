/* S8 / H10 (odd/tasks/arreglos-0-2-9.md): the four download surfaces share one
 * call that decides between the desktop shell and the browser. What matters
 * here is the branch: a plain tab never builds a Blob and always runs the
 * surface's own browser download, while a real shell gets the exact bytes and
 * the file name, and a cancelled dialog is told apart from a failed write so a
 * failure can be said out loud instead of pretending the file exists.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { saveDownload, hasDesktopSaveShell } from "../lib/downloadSurface";

interface ShellSaveResult {
  status?: string;
  path?: string | null;
}

interface ShellWindow extends Window {
  pywebview?: {
    api?: {
      save_file_bytes?: (
        name: string,
        data: string,
      ) => Promise<ShellSaveResult> | ShellSaveResult;
    };
  };
}

function installShell(
  save: (name: string, data: string) => Promise<ShellSaveResult> | ShellSaveResult,
): void {
  (window as ShellWindow).pywebview = { api: { save_file_bytes: save } };
}

function decodeBase64(encoded: string): number[] {
  const binary = atob(encoded);
  return Array.from(binary, (char) => char.charCodeAt(0));
}

describe("saveDownload desktop branch (S8/H10)", () => {
  beforeEach(() => {
    delete (window as ShellWindow).pywebview;
  });

  it("takes the browser path when there is no shell and never builds a Blob", async () => {
    const build = vi.fn(() => new Blob(["x"]));
    const fallback = vi.fn();

    await expect(saveDownload("datos.csv", build, fallback)).resolves.toEqual({
      status: "browser",
    });
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(build).not.toHaveBeenCalled();
  });

  it("takes the browser path when an older shell lacks the save verb", async () => {
    (window as ShellWindow).pywebview = { api: {} };
    const fallback = vi.fn();

    await expect(
      saveDownload("datos.csv", () => new Blob(["x"]), fallback),
    ).resolves.toEqual({ status: "browser" });
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("hands the built bytes and the file name to the shell and reports the path", async () => {
    const save = vi.fn(async (_name: string, _data: string) => ({
      status: "saved",
      path: "/home/ana/datos.csv",
    }));
    installShell(save);
    const fallback = vi.fn();
    const bytes = [1, 2, 3, 253, 254, 255];

    await expect(
      saveDownload("datos.csv", () => new Blob([new Uint8Array(bytes)]), fallback),
    ).resolves.toEqual({ status: "saved", path: "/home/ana/datos.csv" });

    expect(fallback).not.toHaveBeenCalled();
    const [name, encoded] = save.mock.calls[0];
    expect(name).toBe("datos.csv");
    expect(decodeBase64(encoded)).toEqual(bytes);
  });

  it("stays silent on a cancelled dialog", async () => {
    installShell(async () => ({ status: "cancelled" }));
    const fallback = vi.fn();

    await expect(
      saveDownload("datos.csv", () => new Blob(["x"]), fallback),
    ).resolves.toEqual({ status: "cancelled" });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("reports a failed shell write instead of falling back to the browser", async () => {
    installShell(async () => ({ status: "failed" }));
    const fallback = vi.fn();

    await expect(
      saveDownload("datos.csv", () => new Blob(["x"]), fallback),
    ).resolves.toEqual({ status: "failed" });
    // A browser fallback here would silently lose the file inside the webview.
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("hasDesktopSaveShell", () => {
  beforeEach(() => {
    delete (window as ShellWindow).pywebview;
  });

  afterEach(() => {
    delete (window as ShellWindow).pywebview;
  });

  it("is false in a browser tab", () => {
    expect(hasDesktopSaveShell()).toBe(false);
  });

  it("is true once the shell publishes the save verb", () => {
    installShell(async () => ({ status: "saved", path: "/x" }));
    expect(hasDesktopSaveShell()).toBe(true);
  });
});
