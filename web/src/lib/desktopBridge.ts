/**
 * The browser <-> desktop-shell bridge (S2/S3, S6/S7/S8).
 *
 * The packaged app renders the same SPA in a pywebview window. pywebview is a
 * desktop extra and is absent in the browser and in the test environment, so
 * every touch of it lives here behind optional chaining: the app must behave
 * exactly like a plain tab when there is no shell.
 *
 * The shell drives the warning through a global function it evaluates in the
 * page (`window.__dataraCloseGuardWarn`), and the frontend answers it through
 * `window.pywebview.api.confirm_close`. The global returns `true` once the
 * dialog is on screen; the shell reads that truthy value and lets the close
 * through when nothing could render, so a boot-time race can never trap the
 * analyst in a window they cannot close (see `server/desktop.py`).
 *
 * Beyond the close guard the same api object carries the native folder picker
 * (`pick_folder`), the "save as" dialog (`save_file`), the save dialog that
 * also writes the chosen file (`save_file_bytes`) and the app relaunch
 * (`restart`). Their wrappers below return a {@link DesktopDialogResult} so a
 * caller can tell a cancelled dialog from a missing or failing shell and
 * choose the browser fallback without ever seeing a thrown error.
 */

/** Event the guard dispatches; `DesktopCloseGuard` listens and opens the dialog. */
export const CLOSE_GUARD_EVENT = "datara:desktop-close-guard";

/** The `LocalLockSection` DOM id the notices jump to. */
export const LOCK_SECTION_ID = "local-lock";

/** Where "Poner una contraseña" sends the analyst: Perfil, on the lock section. */
export const LOCK_SECTION_PATH = `/app/profile#${LOCK_SECTION_ID}`;

interface PywebviewApi {
  /** `server/desktop.py`'s js_api method: confirms the close and destroys the window. */
  confirm_close?: () => void;
  /** Opens the OS folder picker; the absolute path, or null when cancelled. */
  pick_folder?: () => Promise<string | null> | string | null;
  /** Opens the OS save dialog seeded with the suggested name; path or null. */
  save_file?: (suggestedName?: string) => Promise<string | null> | string | null;
  /** Opens the save dialog and writes the base64 bytes; saved/cancelled/failed. */
  save_file_bytes?: (
    suggestedName: string,
    dataBase64: string,
  ) =>
    | Promise<ShellSaveBytesResult | null>
    | ShellSaveBytesResult
    | null;
  /** Starts a replacement process and destroys the window; false when it could not. */
  restart?: () => Promise<boolean> | boolean;
}

/** What `save_file_bytes` answers before this bridge normalizes it. */
interface ShellSaveBytesResult {
  status?: string;
  path?: string | null;
}

/**
 * What a shell dialog answered.
 *
 * `cancelled` is the analyst closing the dialog; `failed` is there being no
 * shell to ask (a browser tab) or the shell call itself blowing up. Callers
 * fall back to the browser path on `failed` and simply stay put on `cancelled`.
 */
export type DesktopDialogResult =
  | { status: "picked"; path: string }
  | { status: "cancelled" }
  | { status: "failed" };

interface PywebviewWindow extends Window {
  pywebview?: { api?: PywebviewApi };
  __dataraCloseGuardWarn?: () => boolean;
}

/** Ask the app to show the unprotected-profile warning. */
export function warnUnprotectedClose(): void {
  window.dispatchEvent(new Event(CLOSE_GUARD_EVENT));
}

/**
 * Publish the global the desktop shell calls. Returns its own uninstaller so a
 * StrictMode double-mount (or an unmount) does not leave a stale handler.
 */
export function installDesktopCloseGuard(): () => void {
  const previous = (window as PywebviewWindow).__dataraCloseGuardWarn;
  const handler = (): boolean => {
    warnUnprotectedClose();
    return true;
  };
  (window as PywebviewWindow).__dataraCloseGuardWarn = handler;
  return () => {
    if ((window as PywebviewWindow).__dataraCloseGuardWarn === handler) {
      (window as PywebviewWindow).__dataraCloseGuardWarn = previous;
    }
  };
}

/**
 * "Cerrar igual": ask the shell to destroy the window. A browser tab has no
 * js_api, so this is a silent no-op there.
 */
export function confirmDesktopClose(): void {
  (window as PywebviewWindow).pywebview?.api?.confirm_close?.();
}

/** The shell's api object, or undefined in a browser tab or a shell too old to have it. */
function desktopApi(): PywebviewApi | undefined {
  return (window as PywebviewWindow).pywebview?.api;
}

/**
 * "Elegir carpeta…": open the OS folder picker (S7 / H5).
 *
 * The path comes back absolute. A cancelled dialog and a missing shell are
 * told apart so the caller can keep the analyst on the text field (cancel) or
 * hide the native button where there is no shell (failed).
 */
export async function pickDesktopFolder(): Promise<DesktopDialogResult> {
  const api = desktopApi();
  if (typeof api?.pick_folder !== "function") return { status: "failed" };
  try {
    const path = await api.pick_folder();
    return typeof path === "string" && path.length > 0
      ? { status: "picked", path }
      : { status: "cancelled" };
  } catch {
    return { status: "failed" };
  }
}

/**
 * "Guardar como…": open the OS save dialog seeded with `suggestedName`
 * (S8 / H10). The path comes back absolute; the caller writes the bytes there.
 */
export async function saveDesktopFile(
  suggestedName: string,
): Promise<DesktopDialogResult> {
  const api = desktopApi();
  if (typeof api?.save_file !== "function") return { status: "failed" };
  try {
    const path = await api.save_file(suggestedName);
    return typeof path === "string" && path.length > 0
      ? { status: "picked", path }
      : { status: "cancelled" };
  } catch {
    return { status: "failed" };
  }
}

/**
 * "Reiniciar Datara": ask the shell to start a replacement process and destroy
 * this window (S6 / H3). False when there is no shell or the relaunch could not
 * start, so the caller keeps the manual instruction on screen. The shell owns
 * the order — new process first, window second — so a failed spawn never
 * closes the only copy.
 */
export async function restartDesktopApp(): Promise<boolean> {
  const api = desktopApi();
  if (typeof api?.restart !== "function") return false;
  try {
    return (await api.restart()) === true;
  } catch {
    return false;
  }
}

/**
 * "Guardar como…" that also writes: hand the shell the bytes and the suggested
 * name, and it opens the dialog, writes the chosen file and answers the
 * outcome in one call (S8 / H10). The page never holds a path it must then
 * write through a second door, which is what left every desktop download dead.
 *
 * The argument is a `Blob` because that is what each download surface already
 * has or can build in one step: the account zip is `(await
 * fetch(url)).blob()`, the CSV and Markdown are `new Blob([text], {type})`, and
 * the chart PNG comes back from `fetch(dataUrl).blob()`. A bare `ArrayBuffer`
 * carries no content type and still needs the same encoding, and a base64
 * string would push that encoding onto every caller. The base64 conversion
 * lives here because it is the wire detail: pywebview serializes js_api
 * arguments as JSON, where a Blob or an ArrayBuffer arrives as `{}` and a
 * Uint8Array as a list of individual numbers, so base64 is the only form the
 * shell can decode back to the exact bytes.
 *
 * Returns the same {@link DesktopDialogResult} as the other dialog wrappers:
 * `picked` (written) with the absolute path, `cancelled` when the analyst
 * dismissed the dialog, `failed` when there is no shell or the write failed.
 * Never throws.
 */
export async function saveDesktopBytes(
  data: Blob,
  suggestedName: string,
): Promise<DesktopDialogResult> {
  const api = desktopApi();
  if (typeof api?.save_file_bytes !== "function") return { status: "failed" };
  try {
    const base64 = await blobToBase64(data);
    const result = await api.save_file_bytes(suggestedName, base64);
    if (
      result?.status === "saved" &&
      typeof result.path === "string" &&
      result.path.length > 0
    ) {
      return { status: "picked", path: result.path };
    }
    if (result?.status === "cancelled") return { status: "cancelled" };
    return { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

/**
 * Base64-encode a Blob's bytes for the JSON bridge.
 *
 * `FileReader.readAsDataURL` encodes the whole payload in one pass. It is used
 * instead of `blob.arrayBuffer()` because that method is absent from jsdom —
 * the environment these bridge tests run in — while `FileReader` is the same
 * Web API in a browser tab and in the pywebview window. The data-URL prefix
 * (`data:<type>;base64,`) is dropped, leaving the raw base64 the shell decodes.
 */
async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read the file payload"));
    reader.readAsDataURL(blob);
  });
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}
