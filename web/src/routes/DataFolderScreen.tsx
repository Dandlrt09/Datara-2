import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../lib/api";
import { pickDesktopFolder } from "../lib/desktopBridge";
import {
  canRequestRestart,
  setRestartPending,
  useBoundedRestart,
} from "../lib/restartPending";
import { useChooseDataFolder } from "../queries/useDataFolder";
import { COPY } from "./setup/copy";

interface DataFolderScreenProps {
  /** The folder the server would use right now (`GET path`). */
  currentPath: string;
  /** The recommended folder, the OS default (`GET default_path`). */
  defaultPath: string;
  /**
   * The pointer's folder when it no longer exists (`GET missing_path`), so the
   * picker can name it before the analyst chooses again. Null/undefined when
   * the pointer is healthy or absent.
   */
  missingPath?: string | null;
  /** Called when the analyst carries on after a successful decision. */
  onContinue?: () => void;
}

/** Backend rejection code -> the line the analyst reads.
 *
 * These codes belong to this screen, so the mapping lives here and not in the
 * shared provider-setup hook. A code the taxonomy does not know falls back to
 * the server's own Spanish message. `path_missing` and `path_not_writable` are
 * deliberately absent: they name the two states of the path well, so
 * `folderFailure` routes them to the well copy instead of a single generic
 * line.
 */
const ERROR_MESSAGES: Record<string, string> = {
  invalid_path:
    "La ruta tiene que ser absoluta. Escribe la ruta completa de la carpeta en este equipo.",
  already_decided: "La carpeta de datos ya fue decidida en este equipo.",
};

/** The two ways the chosen folder can be unusable (S6, board 06 / 08): it
 * exists but rejects writes, or there is no folder at that path — the drive is
 * gone, a file occupies the name, or a parent is missing.
 *
 * The endpoint answers each one with its own code, so the state comes from the
 * code and never from the wording of the Spanish sentence. */
type FolderFailure = "not_writable" | "missing";

const FAILURE_BY_CODE: Record<string, FolderFailure> = {
  path_not_writable: "not_writable",
  path_missing: "missing",
};

function folderFailure(error: unknown): FolderFailure | null {
  if (!(error instanceof ApiError)) return null;
  const detail = error.body as { detail?: { code?: string } } | undefined;
  const code = detail?.detail?.code;
  return code ? FAILURE_BY_CODE[code] ?? null : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = error.body as
      | { detail?: { code?: string; message?: string } }
      | undefined;
    const code = detail?.detail?.code;
    if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
    if (detail?.detail?.message) return detail.detail.message;
  }
  return "No se pudo guardar la carpeta. Prueba de nuevo.";
}

/** The well's state label (board 06 / 08): the good state is `vacía` too, so
 * this names a state and not a failure. */
function wellState(failure: FolderFailure | null): string {
  if (failure === "not_writable") return "solo lectura";
  if (failure === "missing") return "no existe";
  return "vacía";
}

/** Stacked actions: geometry no `.d-*` class owns, so the values stay
 * token-valued and colourless. */
const stackStyle = { display: "grid", gap: 8 } as const;

/** The `pywebview` surface the desktop shell exposes (`window.pywebview.api`). */
interface ShellApi {
  pick_folder?: () => Promise<string | null> | string | null;
  restart?: () => Promise<boolean> | boolean;
}

interface ShellWindow extends Window {
  pywebview?: { api?: ShellApi };
}

/** Whether a bridge verb exists at all. The bridge owns every real pywebview
 * call; this only decides whether to offer a desktop-only control, so a browser
 * tab never shows a button that cannot work. */
function hasShellVerb(verb: "pick_folder" | "restart"): boolean {
  const api = (window as ShellWindow).pywebview?.api;
  return typeof api?.[verb] === "function";
}

/** Track a shell verb, re-checking on `pywebviewready`: the shell can inject
 * `window.pywebview.api` after the first paint, and a one-shot read would hide
 * the picker for good. */
function useShellVerb(verb: "pick_folder" | "restart"): boolean {
  const [available, setAvailable] = useState(() => hasShellVerb(verb));
  useEffect(() => {
    if (available) return;
    const check = () => setAvailable(hasShellVerb(verb));
    window.addEventListener("pywebviewready", check);
    check();
    return () => window.removeEventListener("pywebviewready", check);
  }, [available, verb]);
  return available;
}

function FolderIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
    >
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

/** The door shell shared by both states (S5): the brand, one centred column on
 * `bg-base`, and the width the entry family draws. The legacy 400px card is
 * gone; the states only fill the column. */
function Door({ children }: { children: ReactNode }) {
  return (
    <div className="d-entry">
      <div className="d-entry-door d-entry-door--wide">
        <div className="d-entry-brand">
          <span className="d-entry-brand-dot" aria-hidden="true" />
          <span>Datara</span>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * The first-run decision of *where the data lives* (enfoque A: pointer +
 * restart). It runs before any account exists, so it never needs a session.
 *
 * The choice is applied at the next boot, not here: this screen says so
 * instead of faking a `window.location.reload()`, which reloads the SPA but
 * does not re-open the store.
 */
export default function DataFolderScreen({
  currentPath,
  defaultPath,
  missingPath,
  onContinue,
}: DataFolderScreenProps) {
  const [typed, setTyped] = useState(currentPath);
  // The folder the well names: the one the server proposes until an attempt
  // fails, then the one that failed (board 06 / 08).
  const [attempted, setAttempted] = useState(currentPath);
  const inputRef = useRef<HTMLInputElement>(null);
  const choose = useChooseDataFolder();
  const [decision, setDecision] = useState<{
    path: string;
    syncedClient: string | null;
  } | null>(null);
  const canPickFolder = useShellVerb("pick_folder");
  const canRestart = useShellVerb("restart");
  const [pickFailed, setPickFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  // "Reiniciar Datara" (S6 / H3) runs through the shared control: the shell
  // spawns a replacement and destroys this window, a `refused` answer lets the
  // analyst retry, and a request that never answers stays unconfirmed with the
  // control off for the rest of the boot.
  const { state: restartState, requestRestart } = useBoundedRestart();

  // Tell the desktop close guard a restart is pending (H2 / S5): the chosen
  // folder only applies on the next boot, so here closing and reopening is the
  // safe path. The flag is not cleared on unmount on purpose, because the app
  // then swaps in the full-screen restart notice and the guard still has to know
  // a restart is pending; a process restart resets it, which is the moment the
  // new folder has been applied.
  useEffect(() => {
    setRestartPending(decision !== null);
  }, [decision]);

  const submit = async (path: string) => {
    setAttempted(path);
    try {
      const result = await choose.mutateAsync(path);
      setDecision({ path: result.path, syncedClient: result.synced_client });
    } catch {
      // Rendered from choose.error below.
    }
  };

  /** "Elegir carpeta…" (S7 / H5): the picked path lands in the field and is
   * submitted, so the rules that already exist (writability, `path_missing` /
   * `path_not_writable`, synced-folder notice) run on it as if it had been
   * typed. A cancelled dialog changes nothing; a failed one keeps the manual
   * path and says so. */
  const onPickFolder = async () => {
    setPickFailed(false);
    setPicking(true);
    const result = await pickDesktopFolder();
    setPicking(false);
    if (result.status === "picked") {
      setTyped(result.path);
      await submit(result.path);
    } else if (result.status === "failed") {
      setPickFailed(true);
    }
  };

  if (decision) {
    return (
      <Door>
        {/* The folder is the decision that comes before the wizard (S9 / H4),
            so its eyebrow names that instead of a ladder position it never had. */}
        <p className="d-entry-eyebrow">{COPY.DATA_FOLDER.EYEBROW}</p>
        <h1 className="d-entry-title d-entry-title--sm">
          Carpeta de datos elegida
        </h1>
        <p className="d-entry-lede" role="status">
          Guardamos <strong>{decision.path}</strong>. Cierra y vuelve a abrir
          Datara para usar la carpeta nueva.
        </p>
        {decision.syncedClient && (
          <p className="d-alert d-alert-error" role="alert">
            Aviso: la carpeta que elegiste la sincroniza {decision.syncedClient}.
            Ese cliente puede copiar la base de Datara mientras la escribimos y
            replicar a la nube los datasets que subas. Puedes continuar igual:
            solo tenlo en cuenta.
          </p>
        )}
        {canRestart && (
          <button
            type="button"
            className="d-btn d-btn-primary d-btn-lg d-btn-block"
            disabled={!canRequestRestart(restartState)}
            onClick={requestRestart}
          >
            {restartState === "restarting"
              ? COPY.RESTART.PENDING
              : COPY.RESTART.BUTTON}
          </button>
        )}
        {restartState === "refused" && (
          <p className="d-alert d-alert-error" role="alert">
            {COPY.RESTART.FAILED}
          </p>
        )}
        {restartState === "unconfirmed" && (
          <p className="d-alert d-alert-error" role="alert">
            {COPY.RESTART.UNCONFIRMED}
          </p>
        )}
        {/* S5: the old "Continuar" led straight to a restart button, so it
            promised a step it did not take. Where the shell can restart, the
            restart is the primary exit and "Continuar" is not shown; in a
            browser there is no restart, so "Continuar" stays the only way on
            and is shown primary. */}
        {!canRestart && (
          <button
            type="button"
            className="d-btn d-btn-primary d-btn-lg d-btn-block"
            onClick={onContinue}
          >
            Continuar
          </button>
        )}
        {/* S4: the synced-folder warning must not be a dead end. This returns
            to the picker with the typed path still in the field, so choosing
            another folder costs nothing. */}
        <button
          type="button"
          className="d-btn d-btn-secondary d-btn-lg d-btn-block"
          onClick={() => setDecision(null)}
        >
          Elegir otra carpeta
        </button>
      </Door>
    );
  }

  const failure = folderFailure(choose.error);
  const fieldError = choose.error != null && failure === null;

  return (
    <Door>
      {/* Same as the decided state: the folder happens before the wizard, so
          it is not a numbered step (S9 / H4). */}
      <p className="d-entry-eyebrow">{COPY.DATA_FOLDER.EYEBROW}</p>
      <h1 className="d-entry-title d-entry-title--sm">
        ¿Dónde guardamos tus datos?
      </h1>
      <p className="d-entry-lede">
        Datara crea una carpeta con la base de datos y los archivos que subas.
        Elige una carpeta de este equipo.
      </p>

      {/* S1/S3: the folder chosen on a previous boot is gone (deleted, or a
          drive/share that is not there). The app cannot boot from it, so the
          notice names it as recorded and the only way on is choosing again. */}
      {missingPath && (
        <p className="d-alert d-alert-error" role="alert">
          La carpeta que elegiste antes ya no está:{" "}
          <strong lang="en">{missingPath}</strong>. Elige otra carpeta para
          continuar.
        </p>
      )}

      {/* The chosen folder is a value the person reads, not one they type: it
          is a well, not an input (board 06). */}
      <div className={failure ? "d-pathbox d-pathbox--bad" : "d-pathbox"}>
        <FolderIcon />
        <span className="d-pathbox-path" lang="en">
          {attempted}
        </span>
        <span className="d-pathbox-tag">{wellState(failure)}</span>
      </div>

      {failure === "not_writable" && (
        <p className="d-alert d-alert-error" role="alert">
          No se puede escribir ahí. Elige otra carpeta o dale permiso de
          escritura a esta.
        </p>
      )}
      {failure === "missing" && (
        <p className="d-alert d-alert-error" role="alert">
          No encuentro la carpeta: puede ser una unidad de red desconectada, un
          disco externo que no montaste, una carpeta que moviste, o un archivo
          que ocupa ese nombre. Conecta la unidad y vuelve a intentarlo, o elige
          otra carpeta.
        </p>
      )}

      <p className="d-field-hint">
        Carpeta recomendada: <strong>{defaultPath}</strong>. Puedes cambiarla hoy
        y, después, desde la sección Carpeta de datos, en Ajustes, con un
        reinicio.
      </p>

      <p className="d-entry-note">
        Adentro van a vivir <b>datara.db</b> y <b>uploads/</b>.
      </p>

      {failure === "missing" && (
        <p className="d-entry-foot">
          No se creó la carpeta ni se guardó la elección: puedes corregir la ruta
          y reintentar. Si eliges una ruta que Datara sí puede crear, la crea
          vacía y un perfil nuevo empezaría ahí.
        </p>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(typed);
        }}
      >
        <div className="d-field">
          <label className="d-field-label" htmlFor="data-folder-path">
            Carpeta de datos
          </label>
          <input
            className="d-input d-input-lg"
            id="data-folder-path"
            ref={inputRef}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={defaultPath}
          />
          {fieldError && (
            <p className="d-field-error" role="alert">
              {errorMessage(choose.error)}
            </p>
          )}
        </div>
        <div style={stackStyle}>
          {/* The client cannot tell whether the typed path exists, so the
              warning is unconditional and honest: the endpoint creates a
              missing folder (T7, hallazgo 10). */}
          <p className="d-field-hint">
            Si la carpeta no existe, Datara la crea.
          </p>
          {/* S7: with a shell the native dialog is the primary way, so nobody
              has to type an absolute path. Without one the field stays the
              primary path, exactly as before. */}
          {canPickFolder && (
            <button
              type="button"
              className="d-btn d-btn-primary d-btn-lg d-btn-block"
              disabled={choose.isPending || picking}
              onClick={() => void onPickFolder()}
            >
              Elegir carpeta…
            </button>
          )}
          <button
            type="submit"
            className={
              canPickFolder
                ? "d-btn d-btn-secondary d-btn-lg d-btn-block"
                : "d-btn d-btn-primary d-btn-lg d-btn-block"
            }
            disabled={choose.isPending}
          >
            Usar la carpeta del campo
          </button>
          {/* H7: the recommended folder is a distinct, meaningful choice -- the
              OS default -- instead of a second copy of the field action. */}
          <button
            type="button"
            className="d-btn d-btn-secondary d-btn-lg d-btn-block"
            disabled={choose.isPending}
            onClick={() => void submit(defaultPath)}
          >
            Usar la carpeta recomendada
          </button>
          {pickFailed && (
            <p className="d-field-error" role="alert">
              No se pudo abrir el diálogo de carpetas del sistema. Escribe o
              pega la ruta a mano.
            </p>
          )}
          {/* With a picker the dialog is "choose another folder"; the ghost is
              only the browser fallback that focuses the text field. */}
          {failure !== null && !canPickFolder && (
            <button
              type="button"
              className="d-btn d-btn-ghost d-btn-lg d-btn-block"
              onClick={() => inputRef.current?.focus()}
            >
              Elegir otra carpeta
            </button>
          )}
        </div>
      </form>
    </Door>
  );
}
