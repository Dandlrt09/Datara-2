import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { useWizardStore } from '../../stores/useWizardStore';
import { writeWizardFlags } from '../../lib/wizardStorage';
import { formatNumberEs } from '../../lib/formatNumbers';
import { useProfile, type ProfileSummary } from '../../queries/useFiles';
import { WelcomeStep } from './WelcomeStep';
import { UploadStep, type UploadedFileDetails } from './UploadStep';
import { QuestionStep } from './QuestionStep';
import { FinishStep, PROFILE_ERROR_COPY } from './FinishStep';

type WizardStep = 'welcome' | 'upload' | 'question' | 'finish';

/**
 * `N filas · M columnas` from the values we actually hold. Only the parts that
 * exist are printed; a null row count leaves `M columnas` alone rather than
 * inventing a number (S11/S13).
 *
 * Known gap (recorded as T4 in the feature document): these counts use
 * `formatNumberEs`, not the `numberFormat` preference every other surface
 * honours through `formatNumber` (`web/src/lib/formatNumbers.ts`). The sheet is a
 * four-step first-run flow, so a count reads the same until the analyst picks a
 * different format elsewhere; closing it means reading `usePreferences` here and
 * threading the format down to the rail card and the step-4 summary.
 */
function formatFileCounts(
  rowCount: number | null,
  columnCount: number | null,
): string | null {
  const parts: string[] = [];
  if (rowCount !== null) parts.push(`${formatNumberEs(rowCount)} filas`);
  if (columnCount !== null) parts.push(`${formatNumberEs(columnCount)} columnas`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * The file profile reaches both consumers (the rail card and the step-4
 * summary) through this context, and its provider is mounted only once a file
 * exists. That keeps the query single and, more importantly, keeps the sheet
 * from calling `useProfile` before there is anything to profile.
 *
 * S18: the context carries the query's failure and its `refetch` too, so the
 * card can offer a retry and the summary can say the profile could not be read
 * instead of silently printing nothing.
 */
type FileProfileState = {
  profile: ProfileSummary | null;
  isError: boolean;
  refetch: () => void;
};

const FileProfileContext = createContext<FileProfileState | null>(null);

/**
 * Holds the current file's profile. It is mounted with `key={fileId}` by the
 * sheet (S18), so a new file mounts a fresh provider and its consumers never
 * read the previous file's data.
 */
function FileProfileProvider({
  fileId,
  children,
}: {
  fileId: number;
  children: ReactNode;
}) {
  const { data, isError, refetch } = useProfile(fileId);
  return (
    <FileProfileContext.Provider
      value={{ profile: data ?? null, isError, refetch }}
    >
      {children}
    </FileProfileContext.Provider>
  );
}

/** `N filas · M columnas` for the current file, or null while the profile has
 * not resolved — no surface prints a count it does not have (S11/S13). */
function useFileCounts(rowCount: number | null): string | null {
  const profile = useContext(FileProfileContext)?.profile ?? null;
  if (profile == null) return null;
  return formatFileCounts(rowCount, profile.schema?.columns?.length ?? null);
}

/** S18: the profile query failed, so no surface may print counts or
 * `Perfil listo` for the file it names. */
function useProfileFailed(): boolean {
  return useContext(FileProfileContext)?.isError ?? false;
}

/** The rail's file card (S13): the name plus, once the profile resolved, the
 * real counts and `Perfil listo`. While it loads the card shows the name only;
 * when the query failed it shows the failure line and a `Reintentar` action
 * instead of the counts (S18). */
function RailFileCard({
  fileName,
  rowCount,
}: {
  fileName: string | null;
  rowCount: number | null;
}) {
  const profileState = useContext(FileProfileContext);
  const profileFailed = profileState?.isError ?? false;
  const profileResolved = profileState?.profile != null;
  const fileMeta = useFileCounts(rowCount);
  return (
    <div className="d-wizard-file-card">
      <span className="d-wizard-file-name">{fileName}</span>
      {profileFailed ? (
        <>
          <span className="d-wizard-status">{PROFILE_ERROR_COPY}</span>
          <button
            type="button"
            className="d-btn d-btn-ghost"
            onClick={() => profileState?.refetch()}
          >
            Reintentar
          </button>
        </>
      ) : (
        <>
          {fileMeta && <span className="d-wizard-file-meta">{fileMeta}</span>}
          {profileResolved && (
            <span className="d-wizard-file-ok">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m5 13 4 4L19 7" />
              </svg>
              Perfil listo
            </span>
          )}
        </>
      )}
    </div>
  );
}

/** Step 4 body with the profile-derived counts filled in (S11). When the
 * profile failed the counts are replaced by the failure line (S18). */
function FinishBody({
  fileName,
  rowCount,
  question,
}: {
  fileName: string | null;
  rowCount: number | null;
  question: string | null;
}) {
  const profileFailed = useProfileFailed();
  const fileMeta = useFileCounts(rowCount);
  return (
    <FinishStep
      fileName={fileName}
      fileMeta={fileMeta}
      question={question}
      profileError={profileFailed}
    />
  );
}

const STEP_ORDER: WizardStep[] = ['welcome', 'upload', 'question', 'finish'];

/** Rail titles (S2), one per step, in order. */
const STEP_TITLES: Record<WizardStep, string> = {
  welcome: 'Empieza',
  upload: 'Sube tu archivo',
  question: 'Qué quieres saber',
  finish: 'Todo listo',
};

/** Body header copy (S4/S5/S6/S7/S11): the eyebrow is derived from the index. */
const STEP_COPY: Record<WizardStep, { h1: string; lede: string }> = {
  welcome: {
    h1: 'Empieza con tus datos',
    lede: 'Datara analiza tus archivos conversando. Sube uno y pregúntale lo que quieras saber.',
  },
  upload: {
    h1: 'Sube tu archivo',
    lede: 'CSV, XLSX, JSON o TSV. Te abrimos la conversación con el archivo ya cargado.',
  },
  question: {
    h1: '¿Qué quieres saber?',
    lede: 'Elige una pregunta de partida. Queda escrita en el chat y la puedes editar antes de enviarla.',
  },
  finish: {
    h1: 'Todo listo',
    lede: 'Tu archivo está cargado y tu pregunta escrita. Al continuar te dejo en el chat para enviarla.',
  },
};

/** Primary action label per step (S12): step 2 has none — the upload advances. */
const STEP_PRIMARY: Record<WizardStep, string | null> = {
  welcome: 'Empezar',
  upload: null,
  question: 'Continuar',
  finish: 'Ir al chat',
};

/**
 * The analysis onboarding sheet (direction A, S1–S16).
 *
 * It is NOT a modal: no overlay, no scrim, no focus trap, and it renders inside
 * the Chat view's main area. The shell (`AppShell`) still owns *when* it opens;
 * this component owns the flow itself: the rail with its four step states, the
 * body header (`Paso {n} de 4` + `h1` + lede), the step bodies and the single
 * footer that never moves. On every step change focus moves to the heading so a
 * keyboard or screen-reader user is told where they landed; `Escape` means
 * `Omitir`.
 *
 * The step components render only their body: the container owns the padding,
 * the header and the footer. Keep every advance/cancel path here so no step can
 * invent a second footer.
 */
export function WizardOverlay() {
  const navigate = useNavigate();
  const closeWizard = useWizardStore((state) => state.closeWizard);
  const setEngaged = useWizardStore((state) => state.setEngaged);

  const [currentStep, setCurrentStep] = useState<WizardStep>('welcome');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [fileId, setFileId] = useState<number | null>(null);
  // Rail label for step 2 once a file exists: the chosen sheet name (preferred)
  // or the uploaded file name. Null while there is no file (S2).
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  // S11/S13: the file name and row count threaded from the upload response,
  // so neither the rail card nor the summary fetches or invents them.
  const [fileName, setFileName] = useState<string | null>(null);
  const [rowCount, setRowCount] = useState<number | null>(null);
  const [selectedQuestion, setSelectedQuestion] = useState<string | null>(null);
  // S17: which suggestion the user actually pressed, or null when the value is
  // their own. It lives here, not in `QuestionStep`, so it survives that step
  // unmounting: `Atrás` from a later step must not turn a typed question that
  // happens to equal a suggestion into a pick.
  const [pickedQuestion, setPickedQuestion] = useState<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement>(null);
  // Shared abort channel owned by the container and handed to the upload step,
  // so Omitir / Escape / leaving the step / unmount can abort a request the
  // child started (S15).
  const uploadAbortRef = useRef<AbortController | null>(null);
  // The step as of the last user action, readable from a callback that may
  // arrive afterwards: an upload resolving after `Atrás` must not drag the user
  // forward to a step they already left (R4-001). It is written synchronously,
  // before React commits, so it also covers a resolution in the same tick.
  const currentStepRef = useRef<WizardStep>('welcome');

  const currentIndex = STEP_ORDER.indexOf(currentStep);

  /** The single step transition: the ref and the state never disagree. */
  const goToStep = useCallback((step: WizardStep) => {
    currentStepRef.current = step;
    setCurrentStep(step);
  }, []);

  const handleSkip = useCallback(() => {
    // Abort any in-flight upload.
    uploadAbortRef.current?.abort();
    // Persist skipped state (S15).
    writeWizardFlags({ wizardSkipped: true });
    closeWizard(true);
  }, [closeWizard]);

  // Abort any in-flight upload when the sheet unmounts (e.g. external close).
  useEffect(() => () => {
    uploadAbortRef.current?.abort();
  }, []);

  // Leaving step 2 abandons the upload it started (R4-001): unmounting
  // `UploadStep` on its own leaves the request running, and its late resolution
  // would advance the sheet from a step the user had already left.
  useEffect(() => {
    if (currentStep !== 'upload') uploadAbortRef.current?.abort();
  }, [currentStep]);

  // S14: focus travels to the step heading on every step change (including the
  // first mount) so the user is told where they landed.
  useEffect(() => {
    headingRef.current?.focus();
  }, [currentStep]);

  const handleUploaded = useCallback(
    (details: UploadedFileDetails) => {
      // The abort can arrive too late to stop a promise that already resolved,
      // so only the step the user is standing on may accept its result
      // (R4-001). Anything else is an answer to a question nobody is asking.
      if (currentStepRef.current !== 'upload') return;
      setSessionId(details.sessionId);
      setFileId(details.fileId);
      setFileLabel(details.label);
      setFileName(details.fileName);
      setRowCount(details.rowCount);
      goToStep('question');
    },
    [goToStep],
  );

  // S9: picking writes the one value and says where it came from (S17).
  const handlePickQuestion = useCallback((question: string) => {
    setPickedQuestion(question);
    setSelectedQuestion(question);
  }, []);

  // S9: typing writes the same single value a pick writes. An empty field is
  // "no question", not an empty question — otherwise `Continuar` would open on
  // a blank prompt. Whitespace-only counts as empty for the same reason. Any
  // keystroke makes the value the user's own, so it stops being a pick no matter
  // what the text says (S17).
  const handleQuestionChange = useCallback((value: string) => {
    setPickedQuestion(null);
    setSelectedQuestion(value.trim() === '' ? null : value);
  }, []);

  const handleBack = useCallback(() => {
    const index = STEP_ORDER.indexOf(currentStepRef.current);
    if (index > 0) goToStep(STEP_ORDER[index - 1]);
  }, [goToStep]);

  const handleFinish = useCallback(() => {
    // Persist completed state (S15).
    writeWizardFlags({ wizardComplete: true });
    closeWizard(true);
    if (sessionId) {
      navigate(`/app/chat/${sessionId}`, {
        state: { suggestedQuestion: selectedQuestion },
      });
    }
  }, [sessionId, selectedQuestion, closeWizard, navigate]);

  const handlePrimary = useCallback(() => {
    if (currentStep === 'welcome') {
      // Advancing past step 1 engages the latch (S15).
      setEngaged();
      goToStep('upload');
    } else if (currentStep === 'upload') {
      // Only reachable after `Atrás` from a later step, when a file already
      // exists: without this the sheet dead-ends on step 2 with no way forward
      // (the first upload advances by itself, see S6a).
      if (fileId) goToStep('question');
    } else if (currentStep === 'question') {
      if (selectedQuestion) goToStep('finish');
    } else if (currentStep === 'finish') {
      handleFinish();
    }
  }, [currentStep, selectedQuestion, fileId, setEngaged, handleFinish, goToStep]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleSkip();
      }
    },
    [handleSkip],
  );

  const subtitleFor = (
    step: WizardStep,
    state: 'done' | 'current' | 'next',
  ): string => {
    switch (step) {
      case 'welcome':
        return 'Qué hace Datara';
      case 'upload':
        // While step 2 is the active one there is no file yet: it says what the
        // user is doing. As an upcoming row it says what is still missing.
        return (
          fileLabel ??
          (state === 'current' ? 'Eligiendo archivo' : 'Sin archivo todavía')
        );
      case 'question':
        return selectedQuestion ? 'Pregunta elegida' : 'Eligiendo pregunta';
      case 'finish':
        return 'Ir al chat';
    }
  };

  const renderStepBody = () => {
    switch (currentStep) {
      case 'welcome':
        return <WelcomeStep />;
      case 'upload':
        return (
          <UploadStep onUploaded={handleUploaded} abortRef={uploadAbortRef} />
        );
      case 'question':
        return (
          <QuestionStep
            fileId={fileId}
            selectedQuestion={selectedQuestion}
            pickedQuestion={pickedQuestion}
            onSelect={handlePickQuestion}
            onQuestionChange={handleQuestionChange}
          />
        );
      case 'finish':
        return (
          <FinishBody
            fileName={fileName}
            rowCount={rowCount}
            question={selectedQuestion}
          />
        );
    }
  };

  // S6a: step 2 has no primary while there is nothing uploaded, because the
  // upload advances by itself. Once a file exists — after `Atrás` — it needs one
  // again or the sheet cannot move forward.
  const primaryLabel =
    currentStep === 'upload'
      ? fileId
        ? 'Continuar'
        : null
      : STEP_PRIMARY[currentStep];
  const primaryDisabled = currentStep === 'question' && !selectedQuestion;

  const sheet = (
      <section
        className="d-wizard"
        aria-label="Análisis nuevo"
        onKeyDown={handleKeyDown}
      >
        <div className="d-wizard-rail">
          <p className="d-wizard-eyebrow">Análisis nuevo</p>
          <ol className="d-wizard-steps">
            {STEP_ORDER.map((step, index) => {
              const state =
                index < currentIndex
                  ? 'done'
                  : index === currentIndex
                    ? 'current'
                    : 'next';
              return (
                <li
                  key={step}
                  className="d-wizard-step"
                  data-state={state}
                  aria-current={state === 'current' ? 'step' : undefined}
                >
                  <span className="d-wizard-step-num">{index + 1}</span>
                  <span className="d-wizard-step-txt">
                    <span className="d-wizard-step-title">
                      {STEP_TITLES[step]}
                    </span>
                    <span className="d-wizard-step-sub">
                      {subtitleFor(step, state)}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
          {fileId != null ? (
            <RailFileCard fileName={fileName} rowCount={rowCount} />
          ) : (
            <p className="d-wizard-rail-note">
              El archivo aparece aquí apenas termine de subir.
            </p>
          )}
        </div>

        <div className="d-wizard-body">
          <p className="d-wizard-eyebrow">Paso {currentIndex + 1} de 4</p>
          <h1 ref={headingRef} tabIndex={-1} className="d-wizard-h1">
            {STEP_COPY[currentStep].h1}
          </h1>
          <p className="d-wizard-lede">{STEP_COPY[currentStep].lede}</p>

          <div className="d-wizard-step-body">{renderStepBody()}</div>

          <div className="d-wizard-actions">
            <button
              type="button"
              className="d-btn d-btn-ghost"
              onClick={handleSkip}
            >
              Omitir
            </button>
            <span className="d-wizard-spacer" />
            {currentStep !== 'welcome' && (
              <button
                type="button"
                className="d-btn d-btn-secondary"
                onClick={handleBack}
              >
                Atrás
              </button>
            )}
            {currentStep === 'upload' && !fileId && (
              <span className="d-wizard-status">Sin archivo todavía</span>
            )}
            {primaryLabel && (
              <button
                type="button"
                className="d-btn d-btn-primary"
                onClick={handlePrimary}
                disabled={primaryDisabled}
              >
                {primaryLabel}
              </button>
            )}
          </div>
        </div>
      </section>
  );

  return (
    <div className="d-wizard-frame">
      {fileId != null ? (
        <FileProfileProvider key={fileId} fileId={fileId}>
          {sheet}
        </FileProfileProvider>
      ) : (
        sheet
      )}
    </div>
  );
}
