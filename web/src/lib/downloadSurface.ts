/**
 * The one save-to-disk call shared by every download surface (S8 / H10).
 *
 * Each surface owns its bytes and its file name; this helper owns the decision
 * the four used to make on their own: is there a desktop shell to ask? It must
 * be asked here, at the surface, because `saveDesktopBytes` answers `failed`
 * both when there is no shell (a browser tab, or an older shell without the
 * verb) and when the shell was there but the write did not happen. Only the
 * caller can tell those apart: a tab keeps its old browser download, while a
 * real write failure has to be said out loud instead of silently re-running a
 * browser download that does nothing inside the webview.
 *
 * The bridge keeps owning every real pywebview call; the shell check below is
 * only a one-line capability probe, the same shape `DataFolderScreen` uses to
 * hide desktop-only controls. It lives here because the bridge cannot be
 * widened from this task.
 */
import { saveDesktopBytes } from "./desktopBridge";

/** What a download surface got, so it can render the honest message. */
export type DownloadSurfaceResult =
  /** The shell opened the dialog and wrote the file at `path`. */
  | { status: "saved"; path: string }
  /** The analyst dismissed the save dialog: say nothing and change nothing. */
  | { status: "cancelled" }
  /** A plain tab: the surface's own browser download ran, exactly as before. */
  | { status: "browser" }
  /** The shell was there but the write failed: report it, do not pretend. */
  | { status: "failed" };

interface ShellWindow extends Window {
  pywebview?: { api?: { save_file_bytes?: unknown } };
}

/** Whether the desktop shell can write chosen bytes to disk. */
export function hasDesktopSaveShell(): boolean {
  const api = (window as ShellWindow).pywebview?.api;
  return typeof api?.save_file_bytes === "function";
}

/**
 * Save `buildBlob()`'s bytes through the desktop shell, or run
 * `browserFallback` in a plain tab.
 *
 * `buildBlob` is lazy on purpose: the account export must not fetch the zip in
 * a browser tab, where the existing path is a plain navigation, and `fetch`
 * would be wasted work. It may be synchronous (the CSV and the Markdown build a
 * `Blob` from a string) or asynchronous (the PNG fetches its data URL).
 *
 * `browserFallback` is the exact download the surface did before this helper
 * existed. The two paths are mutually exclusive: when a shell is present the
 * fallback never runs, and in a tab the bytes are never built.
 */
export async function saveDownload(
  filename: string,
  buildBlob: () => Blob | Promise<Blob>,
  browserFallback: () => void | Promise<void>,
): Promise<DownloadSurfaceResult> {
  if (!hasDesktopSaveShell()) {
    await browserFallback();
    return { status: "browser" };
  }
  const result = await saveDesktopBytes(await buildBlob(), filename);
  if (result.status === "picked") return { status: "saved", path: result.path };
  if (result.status === "cancelled") return { status: "cancelled" };
  return { status: "failed" };
}
