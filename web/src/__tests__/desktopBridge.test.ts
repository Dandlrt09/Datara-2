import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  pickDesktopFolder,
  saveDesktopBytes,
  saveDesktopFile,
  restartDesktopApp,
} from "../lib/desktopBridge";

/* S6/S7/S8 (odd/tasks/arreglos-0-2-9.md): the desktop shell gains a folder
 * picker, a save dialog and a process relaunch, and the bridge wraps them so no
 * React caller ever touches pywebview directly. What matters here is the
 * contract: a browser tab falls back safely, a cancelled dialog is told apart
 * from a failed one, and a restart asks the shell (which owns the "spawn, then
 * destroy" order) rather than the page pretending to restart itself. */

interface PywebviewApi {
  confirm_close?: () => void;
  pick_folder?: () => Promise<string | null> | string | null;
  save_file?: (suggestedName?: string) => Promise<string | null> | string | null;
  save_file_bytes?: (
    suggestedName: string,
    dataBase64: string,
  ) => Promise<{ status?: string; path?: string | null }> | { status?: string; path?: string | null };
  restart?: () => Promise<boolean> | boolean;
}

interface PywebviewWindow extends Window {
  pywebview?: { api?: PywebviewApi };
}

function installShell(api: PywebviewApi): void {
  (window as PywebviewWindow).pywebview = { api };
}

describe("desktopBridge dialogs (S7/S8)", () => {
  beforeEach(() => {
    delete (window as PywebviewWindow).pywebview;
  });

  it("falls back safely when there is no shell (browser tab)", async () => {
    await expect(pickDesktopFolder()).resolves.toEqual({ status: "failed" });
    await expect(saveDesktopFile("tabla.csv")).resolves.toEqual({
      status: "failed",
    });
    await expect(restartDesktopApp()).resolves.toBe(false);
  });

  it("tells a cancelled folder dialog apart from a failed one", async () => {
    installShell({ pick_folder: async () => null });

    await expect(pickDesktopFolder()).resolves.toEqual({ status: "cancelled" });
  });

  it("returns the chosen folder path", async () => {
    installShell({ pick_folder: async () => "/home/ana/datos" });

    await expect(pickDesktopFolder()).resolves.toEqual({
      status: "picked",
      path: "/home/ana/datos",
    });
  });

  it("passes the suggested name and returns the chosen save path", async () => {
    const saveFile = vi.fn(async () => "/home/ana/tabla.csv");
    installShell({ save_file: saveFile });

    await expect(saveDesktopFile("tabla.csv")).resolves.toEqual({
      status: "picked",
      path: "/home/ana/tabla.csv",
    });
    expect(saveFile).toHaveBeenCalledWith("tabla.csv");
  });

  it("reports a cancelled save dialog as cancelled", async () => {
    installShell({ save_file: async () => null });

    await expect(saveDesktopFile("grafico.png")).resolves.toEqual({
      status: "cancelled",
    });
  });

  it("never throws into React when a shell call rejects", async () => {
    installShell({
      pick_folder: async () => {
        throw new Error("shell is gone");
      },
      save_file: async () => {
        throw new Error("shell is gone");
      },
      restart: async () => {
        throw new Error("shell is gone");
      },
    });

    await expect(pickDesktopFolder()).resolves.toEqual({ status: "failed" });
    await expect(saveDesktopFile("x.zip")).resolves.toEqual({
      status: "failed",
    });
    await expect(restartDesktopApp()).resolves.toBe(false);
  });

  it("treats a shell that lacks the new verbs as no shell", async () => {
    // The close guard shipped before the dialogs; an older shell has only
    // confirm_close, so the new buttons must fall back instead of crashing.
    installShell({ confirm_close: () => undefined });

    await expect(pickDesktopFolder()).resolves.toEqual({ status: "failed" });
  });

  it("asks the shell to relaunch without destroying the window itself", async () => {
    const restart = vi.fn(async () => true);
    const confirmClose = vi.fn();
    installShell({ restart, confirm_close: confirmClose });

    await expect(restartDesktopApp()).resolves.toBe(true);
    expect(restart).toHaveBeenCalledTimes(1);
    // The page does not destroy anything: the shell owns "spawn, then destroy".
    expect(confirmClose).not.toHaveBeenCalled();
  });

  it("reports false when the shell refuses to relaunch", async () => {
    installShell({ restart: async () => false });

    await expect(restartDesktopApp()).resolves.toBe(false);
  });
});

describe("desktopBridge save bytes (S8/H10)", () => {
  beforeEach(() => {
    delete (window as PywebviewWindow).pywebview;
  });

  it("encodes a Blob's bytes to base64 and maps a saved file to picked", async () => {
    const saveFileBytes = vi.fn(
      async (_name: string, _data: string) => ({
        status: "saved",
        path: "/home/ana/tabla.csv",
      }),
    );
    installShell({ save_file_bytes: saveFileBytes });

    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    await expect(
      saveDesktopBytes(new Blob([bytes]), "tabla.csv"),
    ).resolves.toEqual({ status: "picked", path: "/home/ana/tabla.csv" });

    expect(saveFileBytes).toHaveBeenCalledTimes(1);
    const [name, encoded] = saveFileBytes.mock.calls[0];
    expect(name).toBe("tabla.csv");
    // The shell receives base64 because pywebview serializes js_api arguments
    // as JSON; a Blob/ArrayBuffer would arrive as {} and a Uint8Array as a huge
    // list of numbers. Decoding here proves the exact bytes crossed intact.
    let expected = "";
    for (const byte of bytes) expected += String.fromCharCode(byte);
    expect(atob(encoded)).toBe(expected);
  });

  it("encodes a multi-kilobyte payload with every byte value intact", async () => {
    const saveFileBytes = vi.fn(async (_name: string, _data: string) => ({
      status: "saved",
      path: "/home/ana/salida.bin",
    }));
    installShell({ save_file_bytes: saveFileBytes });

    const bytes = new Uint8Array(0x8000 + 3);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 256;
    let expected = "";
    for (const byte of bytes) expected += String.fromCharCode(byte);

    await saveDesktopBytes(new Blob([bytes]), "salida.bin");

    const [, encoded] = saveFileBytes.mock.calls[0];
    expect(atob(encoded)).toBe(expected);
  });

  it("tells a cancelled write apart from a failed one", async () => {
    installShell({ save_file_bytes: async () => ({ status: "cancelled" }) });
    await expect(
      saveDesktopBytes(new Blob(["x"]), "grafico.png"),
    ).resolves.toEqual({ status: "cancelled" });

    installShell({ save_file_bytes: async () => ({ status: "failed" }) });
    await expect(
      saveDesktopBytes(new Blob(["x"]), "grafico.png"),
    ).resolves.toEqual({ status: "failed" });
  });

  it("falls back safely without a shell or when the shell rejects", async () => {
    await expect(
      saveDesktopBytes(new Blob(["x"]), "cuenta.zip"),
    ).resolves.toEqual({ status: "failed" });

    installShell({ confirm_close: () => undefined });
    await expect(
      saveDesktopBytes(new Blob(["x"]), "cuenta.zip"),
    ).resolves.toEqual({ status: "failed" });

    installShell({
      save_file_bytes: async () => {
        throw new Error("shell is gone");
      },
    });
    await expect(
      saveDesktopBytes(new Blob(["x"]), "cuenta.zip"),
    ).resolves.toEqual({ status: "failed" });
  });
});
