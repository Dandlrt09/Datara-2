// Spanish user-facing copy for the provider setup wizard.
// Exact byte-exact strings from the spec table.

/**
 * The onboarding ladder (S9 / H4): the steps that actually happen inside the
 * app, in the order the analyst lives them. This list is the single source of
 * the (current, total) pair every counter renders — a screen resolves its own
 * position here instead of writing a number, so two screens can never claim the
 * same step and inserting a step moves every number after it.
 *
 * The data-folder decision is deliberately absent: the server resolves it at
 * boot, before the app exists, so it is not a step of this ladder — it is the
 * decision that comes before the wizard, with its own restart language.
 */
export const ONBOARDING_STEPS = ["Perfil", "Bloqueo", "Proveedor"] as const;

/** A step of the onboarding ladder. */
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/**
 * The 1-based position of `step` in the ladder, plus the total, ready for the
 * counter. An unknown step throws instead of silently rendering "Paso 0 de N":
 * a typo must fail loudly, not miscount the analyst's place.
 */
export function onboardingPosition(step: OnboardingStep): {
  current: number;
  total: number;
} {
  const index = ONBOARDING_STEPS.indexOf(step);
  if (index === -1) throw new Error(`Unknown onboarding step: ${step}`);
  return { current: index + 1, total: ONBOARDING_STEPS.length };
}

export const COPY = {
  // Step labels of the fused guided flow (provider -> credentials -> model).
  // The connection test and the confirmation are no longer steps: they are the
  // result of saving, which is what the user can actually observe.
  GUIDED_STEPS: ["Proveedor", "Credenciales", "Modelo", "Resultado"],

  // One question per screen (design/setup/): the wizard asks, it does not just
  // label a form. Neutral Spanish, tuteo.
  GUIDED: {
    STEP: (current: number, total: number) => `Paso ${current} de ${total}`,
    TITLES: [
      "¿Con qué proveedor quieres trabajar?",
      "Conecta tu cuenta",
      "Elige el modelo que va a leer tus archivos",
      "Todo listo",
    ],
    LEDES: [
      "Datara usa un modelo para leer tus archivos y responder. El proveedor es quién te da ese modelo.",
      "La clave se guarda en tu servidor y nunca vuelve al navegador.",
      "Puedes cambiarlo cuando quieras desde Ajustes.",
      "El proveedor respondió con el modelo que elegiste. Ya puedes analizar tus archivos.",
    ],
    NO_PROVIDER: "Este proveedor no tiene un panel propio: la guía es todo lo que hay.",
    // The result step tells the truth about what happened: a saved row that
    // the provider rejects is not "todo listo".
    FAILED_TITLE: "Guardado, pero falló la conexión",
    FAILED_LEDE:
      "Los ajustes quedaron guardados. Lo que no respondió es el proveedor con esa clave.",
    // A credential the provider rejected is never written: the previous
    // configuration stays exactly as it was.
    BLOCKED_TITLE: "No se guardó nada",
    BLOCKED_LEDE:
      "El proveedor no respondió con esa clave, así que tu configuración anterior sigue intacta.",
  },

  // The onboarding counter (S9 / H4). `STEPS` is the ladder the rail draws and
  // `position` is the step each screen resolves; `STEP` only formats the pair,
  // so no screen writes its own number or total.
  ONBOARDING: {
    STEPS: ONBOARDING_STEPS,
    position: onboardingPosition,
    STEP: (current: number, total: number) => `Paso ${current} de ${total}`,
  },

  // The data-folder decision (S9 / H4): it is resolved at boot, before the
  // wizard, so its eyebrow names what it is instead of a ladder position. Its
  // own copy keeps the restart honesty (the folder applies at the next boot).
  DATA_FOLDER: {
    EYEBROW: "Antes de empezar",
  },

  // What each provider is for, in one line: the name alone says nothing to
  // someone configuring Datara for the first time.
  PROVIDER_NOTES: {
    openrouter: "Muchos modelos con una sola clave.",
    groq: "Respuestas rápidas y baratas.",
    ollama: "Corre en tu computadora; nada sale de tu máquina.",
    lmstudio: "Otro servidor local, con interfaz propia.",
    custom: "Cualquier servidor que hable el formato de OpenAI.",
  } as Record<string, string>,

  // Provider step (shared by every screen since the fusion).
  PROVIDER_REQUIRED: "Selecciona un proveedor",
  // A stored provider that no shipped preset carries is offered, never
  // dropped: the label keeps the raw id visible so it can be recognized.
  LEGACY_PROVIDER_LABEL: (id: string) => `Otro (${id})`,
  LEGACY_PROVIDER_HINT:
    "Este proveedor quedó guardado por una versión anterior de Datara. Al guardar, revisa que la URL base sea la correcta.",

  // Honest save lifecycle copy: a successful PUT is not enough to claim
  // "Connected" — the probe has the last word.
  STATUS: {
    SAVED: "Ajustes guardados",
    CONNECTED: "Guardado · Conectado",
    UNVERIFIED: (detail: string) => `Guardado, pero falló la conexión: ${detail}`,
    SAVE_ERROR: (detail: string) => `No se pudieron guardar los ajustes: ${detail}`,
    /** Nothing was persisted: the credential was rejected before the save. */
    BLOCKED: (detail: string) => `No se guardó nada: ${detail}`,
    SAVING: "Guardando...",
    CHECKING: "Comprobando...",
  },

  // Buttons
  BUTTONS: {
    PREVIOUS: "Anterior",
    NEXT: "Siguiente",
    FINISH: "Finalizar",
    EXIT: "Salir",
    RETRY: "Reintentar",
    SAVE: "Guardar",
    /** The Ajustes save bar: the action that applies the edits on screen. */
    SAVE_CHANGES: "Guardar cambios",
    LOAD_MODELS: "Cargar modelos",
    REVIEW_CREDENTIALS: "Revisar credenciales",
    SAVE_ANYWAY: "Guardar de todas formas",
  },

  // Validation messages
  KEY_REQUIRED: "Introduce una clave de API para continuar.",
  BASE_URL_REQUIRED: "Introduce la URL base del proveedor.",
  SSRF_REJECTION:
    "La URL base debe usar HTTPS y apuntar a un host público. No se permiten direcciones locales ni privadas.",
  MODEL_LIST_FALLBACK:
    "No se pudo obtener la lista de modelos. Escribe el identificador del modelo manualmente.",
  MODEL_REQUIRED: "Selecciona un modelo o escribe su identificador.",
  MODEL_SEARCH_PLACEHOLDER: "Buscar modelo (nombre o id)...",
  MODEL_SEARCH_NO_RESULTS: "Sin resultados para",
  MODEL_NOT_ALLOWED: "Ese modelo no está permitido. Selecciona uno de la lista permitida.",

  // Provider-specific placeholder for the free-text / fallback model entry.
  // The generic value is the historical default and the OpenRouter fallback.
  MODEL_PLACEHOLDER_DEFAULT: "gpt-4o, llama3.2:latest, etc.",
  MODEL_PLACEHOLDERS: {
    openrouter: "gpt-4o, llama3.2:latest, etc.",
    ollama: "llama3.2, qwen2.5, etc.",
    lmstudio: "nombre-del-modelo",
    groq: "openai/gpt-oss-120b",
    custom: "gpt-4o, llama3.2:latest, etc.",
  } as Record<string, string>,

  // Keyless provider (Ollama / LM Studio) hint when the model fetch failed or
  // returned an empty list: the local server is the likely missing piece.
  MODEL_LOCAL_SERVER_HINT: (label: string) =>
    `¿«${label}» está corriendo en tu máquina?`,

  // Keyless provider (Ollama / LM Studio) credentials-step info block.
  KEYLESS_NO_KEY_REQUIRED: (label: string) => `«${label}» no requiere clave de API.`,
  KEYLESS_ENDPOINT_LABEL: "Endpoint que usará Datara:",
  KEYLESS_SERVER_HINT: (label: string) =>
    `Asegúrate de tener «${label}» corriendo en tu máquina.`,

  // Local-account start-over (odd/tasks/local-account-start-over.md, S1/S2/S5).
  // The way out of a locked profile whose password and rescue key are both
  // lost: the entry button is labelled exactly "Crear nueva cuenta" (S1), and
  // the warning states, before anything is removed, exactly what goes and that
  // it cannot be undone (S2). The rescue/start-over path stays reachable even
  // when the database also holds email accounts (S5).
  FIRST_RUN: {
    START_OVER_BUTTON: "Crear nueva cuenta",
    RESET_TITLE: "Crear una cuenta nueva",
    RESET_WARNING:
      "Se eliminará tu cuenta local y todo lo que tenga que ver con ella: las " +
      "sesiones, las conversaciones y los archivos que subiste. Esta acción no " +
      "se puede deshacer. Las cuentas con correo no se ven afectadas.",
    RESET_CONFIRM_LABEL: "Escribe ELIMINAR para confirmar",
    RESET_CONFIRM_PLACEHOLDER: "ELIMINAR",
    RESET_CONFIRM_WORD: "ELIMINAR",
    RESET_CANCEL: "Cancelar",
    RESET_CONFIRM: "Eliminar y crear cuenta nueva",
    RESET_PENDING: "Eliminando...",
    // The one-time rescue-key reveal (H8 / S1). The secret is shown once and is
    // the only way back in if the password is lost, so the screen must make it
    // copyable and report the real outcome in both directions.
    RESCUE: {
      COPY_BUTTON: "Copiar",
      COPY_OK: "Clave copiada al portapapeles.",
      COPY_FAILED:
        "No se pudo copiar. Puedes seleccionar la clave con el mouse y " +
        "copiarla a mano.",
    },
    // The old dead-end sentence promised "empezar de cero" with no way to do
    // it; it now names the button that actually does it (S5).
    DEAD_END:
      "Si olvidas la contraseña y pierdes la clave de rescate, usa «Crear " +
      "nueva cuenta» para empezar de cero.",
  },

  // Local lock guard (odd/tasks/local-lock-guard.md, S1/S2/S3). A profile with
  // no lock has no logout semantics, so the Perfil screen refuses the sign-out
  // and points at the lock section; closing the desktop window is caught by the
  // shell, which shows the same truth in-app. The warning states what is really
  // at stake (S3): the data is not deleted on close, it is simply unprotected.
  PROFILE: {
    NO_LOCK_LOGOUT_NOTICE:
      "Sin contraseña, cerrar sesión no protege nada: volverías a entrar " +
      "directo. Activa el bloqueo para proteger tu perfil.",
    CLOSE_GUARD_TITLE: "Tu perfil no está protegido",
    CLOSE_GUARD_BODY:
      "Todavía no le pusiste una contraseña a tu perfil. El candado del " +
      "servidor impide que cualquiera entre directo a tus datos; el riesgo que " +
      "queda es otro: quien abra Datara y llegue al paso del bloqueo puede " +
      "terminarlo, poner una contraseña y quedarse con el perfil. Lo que " +
      "hiciste no se borra al cerrar; lo que falta es protegerlo.",
    CLOSE_GUARD_CONFIRM: "Cerrar igual",
    CLOSE_GUARD_CANCEL: "Poner una contraseña",
    // The close guard with a restart pending (H2 / S5). The data-folder screen
    // picked a folder that only applies on the next boot, so closing and
    // reopening is the safe path; "Poner una contraseña" resolves nothing
    // there and the wizard would ask for it again anyway.
    CLOSE_GUARD_RESTART_TITLE: "Elegiste una carpeta nueva",
    CLOSE_GUARD_RESTART_BODY:
      "La carpeta nueva se aplica en el próximo arranque, así que cerrar y " +
      "volver a abrir Datara es el camino seguro. Poner una contraseña ahora " +
      "no aplica la carpeta; quien abra Datara igual puede terminar el setup y " +
      "quedarse con el perfil. Lo que hiciste no se borra al cerrar.",
    CLOSE_GUARD_RESTART_SAFE: "Cerrar y volver a abrir",
    CLOSE_GUARD_RESTART_STAY: "Seguir aquí",
  },

  // The restart button (S6 / H3). Wherever the app asks the analyst to close
  // and reopen Datara, the desktop build offers the action itself; a browser
  // tab only keeps the manual instruction. When the shell refuses (or is
  // missing), the failure line is shown and the manual instruction stays: the
  // app never implies a restart happened.
  RESTART: {
    BUTTON: "Reiniciar Datara",
    PENDING: "Reiniciando…",
    FAILED:
      "No se pudo reiniciar Datara desde la app. Cierra la ventana y vuelve " +
      "a abrirla a mano.",
    // A request that never got an answer may still be a restart the shell is
    // completing, so the app cannot call it a failure. It says exactly what it
    // knows and keeps the manual instruction; the control itself stays off for
    // this boot, because a retry could open a second copy on the same database.
    UNCONFIRMED:
      "Pedimos el reinicio, pero la app no pudo confirmar que haya empezado. " +
      "No vuelvas a intentarlo desde la app: podrías abrir una segunda copia. " +
      "Cierra la ventana y vuelve a abrirla a mano.",
  },
} as const;
