import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../lib/api";
import { setRestartPending } from "../lib/restartPending";
import { useChooseDataFolder } from "../queries/useDataFolder";

interface DataFolderScreenProps {
  /** The folder the server would use right now (`GET path`). */
  currentPath: string;
  /** The recommended folder, the OS default (`GET default_path`). */
  defaultPath: string;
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

  if (decision) {
    return (
      <Door>
        <p className="d-entry-eyebrow">Paso 2 de 3</p>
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
        <button
          type="button"
          className="d-btn d-btn-primary d-btn-lg d-btn-block"
          onClick={onContinue}
        >
          Continuar
        </button>
      </Door>
    );
  }

  const failure = folderFailure(choose.error);
  const fieldError = choose.error != null && failure === null;

  return (
    <Door>
      <p className="d-entry-eyebrow">Paso 2 de 3</p>
      <h1 className="d-entry-title d-entry-title--sm">
        ¿Dónde guardamos tus datos?
      </h1>
      <p className="d-entry-lede">
        Datara crea una carpeta con la base de datos y los archivos que subas.
        Elige una carpeta de este equipo.
      </p>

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
        y, después, solo desde Ajustes con un reinicio.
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
          <button
            type="submit"
            className="d-btn d-btn-primary d-btn-lg d-btn-block"
            disabled={choose.isPending}
          >
            Usar esta carpeta
          </button>
          <button
            type="button"
            className="d-btn d-btn-secondary d-btn-lg d-btn-block"
            disabled={choose.isPending}
            onClick={() => void submit(defaultPath)}
          >
            Usar la carpeta recomendada
          </button>
          {failure !== null && (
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
