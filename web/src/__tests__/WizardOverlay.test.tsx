import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from './test-utils';

// Mock with vi.fn() directly
vi.mock('react-router-dom', async (importOriginal: () => Promise<typeof import('react-router-dom')>) => {
  const mod = await importOriginal();
  return {
    ...mod,
    useNavigate: () => vi.fn(),
  };
});

const { setEngagedMock, wizardRuntime } = vi.hoisted(() => ({
  setEngagedMock: vi.fn(),
  // Minimal shared runtime backing the mocked store: tests inspect the latch the
  // same way production does, through useWizardStore.getState().engaged.
  wizardRuntime: { engaged: false },
}));

type WizardHook = ((selector?: (s: Record<string, unknown>) => unknown) => unknown) & {
  getState: () => { engaged: boolean };
};

vi.mock('../stores/useWizardStore', () => {
  const useWizardStore = ((selector?: (s: Record<string, unknown>) => unknown) => {
    const state = {
      open: true,
      engaged: wizardRuntime.engaged,
      manual: false,
      dismissed: false,
      openWizard: vi.fn(),
      closeWizard: vi.fn(),
      setEngaged: () => {
        wizardRuntime.engaged = true;
        setEngagedMock();
      },
    };
    return selector ? selector(state) : state;
  }) as WizardHook;
  useWizardStore.getState = () => ({ engaged: wizardRuntime.engaged });
  return { useWizardStore };
});

vi.mock('../lib/wizardStorage', () => ({
  writeWizardFlags: vi.fn(),
}));

// Session-creation harness: lets a test defer session creation so it can leave
// the sheet while the request is still in flight. When `deferred` is null the
// mutation resolves immediately (default behaviour, keeps existing tests green).
const { createSessionHarness, engagedAtCreateSessionStart } = vi.hoisted(() => ({
  createSessionHarness: {
    deferred: null as null | {
      promise: Promise<{ id: string }>;
      resolve: (v: { id: string }) => void;
    },
  },
  // Captured at the instant the session-creation mutation is invoked: proves the
  // engagement latch was flipped synchronously on drop, BEFORE the first await.
  engagedAtCreateSessionStart: { value: false as boolean },
}));

vi.mock('../queries/useSessions', async () => {
  const { useWizardStore } = await import('../stores/useWizardStore');
  return {
    useCreateSession: () => ({
      mutateAsync: vi.fn(() => {
        engagedAtCreateSessionStart.value = useWizardStore.getState().engaged;
        return createSessionHarness.deferred
          ? createSessionHarness.deferred.promise
          : Promise.resolve({ id: 'ses-123' });
      }),
      isPending: false,
    }),
  };
});

// Upload harness: the mocked mutation returns a promise we control, captures the
// AbortSignal handed to it, and flips isPending so the dropzone reflects a real
// in-flight upload. Assertions read the signal's `aborted` flag — the receipt the
// component can actually observe through the hook.
// By default the upload promise NEVER settles (tests drive the abort). A test can
// opt into a resolved upload by setting `resolvedValue`, which drives the sheet
// past Upload into Question; `profileCalls` then records every fileId handed to
// useProfile so the propagation assertion can distinguish 42 from null.
const uploadHarness = vi.hoisted(() => ({
  signals: [] as AbortSignal[],
  calls: 0,
  resolvedValue: null as null | {
    id: number;
    sheets?: string[] | null;
    sheet_name?: string | null;
    row_count?: number | null;
  },
  // Opt-in late resolution (R4-001): a promise the test settles by hand, so an
  // upload can resolve AFTER the user already left step 2.
  deferred: null as null | {
    promise: Promise<{
      id: number;
      sheets?: string[] | null;
      sheet_name?: string | null;
      row_count?: number | null;
    }>;
  },
  // What the mocked sheet switch resolves with (S15): the picker hands the
  // chosen sheet's file id to `onUploaded`, not the upload's.
  selectSheetResult: null as null | {
    file_id: number;
    sheet_name: string | null;
    row_count: number | null;
  },
  profileCalls: [] as Array<number | null>,
  // Profile the mocked `useProfile` hands back. `null` with `profileLoading`
  // false is "no profile"; `profileLoading` true is the in-flight window. T3
  // reads both the rail card and the step-4 summary from this same query.
  profile: null as null | {
    file_id: number;
    schema: { columns: Array<{ name: string; dtype: string }> };
    stats: Record<string, unknown>;
    sample: unknown[];
  },
  profileLoading: false,
  // S18: the profile query failed. The sheet must show the failure line and a
  // `Reintentar` action instead of the counts, and `Reintentar` must call the
  // query's own `refetch` (the spy below).
  profileError: false,
  profileRefetch: vi.fn(),
}));

vi.mock('../queries/useFiles', async () => {
  const React = await import('react');
  return {
    useUploadFile: () => {
      const [isPending, setIsPending] = React.useState(false);
      const mutateAsync = React.useCallback((args: { signal?: AbortSignal }) => {
        if (args.signal) uploadHarness.signals.push(args.signal);
        uploadHarness.calls += 1;
        if (uploadHarness.deferred) {
          setIsPending(true);
          return uploadHarness.deferred.promise;
        }
        if (uploadHarness.resolvedValue) {
          // Opt-in path: resolve with the uploaded file so UploadStep advances.
          return Promise.resolve(uploadHarness.resolvedValue);
        }
        setIsPending(true);
        return new Promise<Record<string, never>>(() => {
          // Intentionally never settles: the test drives the abort.
        });
      }, []);
      return { mutateAsync, isPending, isError: false, error: null };
    },
    useSelectFileSheet: () => ({
      mutateAsync: vi.fn(() => Promise.resolve(uploadHarness.selectSheetResult)),
      isPending: false,
      isError: false,
    }),
    // Both the sheet (rail card / step-4 summary) and QuestionStep read the
    // same `useProfile`; the harness records every id and serves the profile
    // the current test configured.
    //
    // A single, un-keyed provider instance keeps serving the previous key's
    // data while the next key loads — the transient both reviewers reported
    // (R3-stale-profile). `FileProfileProvider` is keyed by `fileId` so a new
    // file mounts a fresh hook whose retained value starts empty; the ref
    // below models that per-instance retention.
    useProfile: (fileId: number | null) => {
      uploadHarness.profileCalls.push(fileId);
      const retained = React.useRef<{
        id: number | null;
        data: typeof uploadHarness.profile;
      }>({ id: fileId, data: uploadHarness.profile });
      let data = uploadHarness.profile;
      if (retained.current.id !== fileId) {
        // The key changed: keep the previous file's data until this file's
        // profile resolves. A fresh (keyed) mount never reaches this branch.
        if (uploadHarness.profile == null) data = retained.current.data;
        else retained.current = { id: fileId, data: uploadHarness.profile };
      }
      return {
        data,
        isLoading: uploadHarness.profileLoading,
        isError: uploadHarness.profileError,
        refetch: uploadHarness.profileRefetch,
      };
    },
  };
});

// Import after mocking
import { WizardOverlay } from '../components/WizardOverlay';
import { writeWizardFlags } from '../lib/wizardStorage';

function makeFile(name = 'data.csv') {
  return new File(['a,b\n1,2'], name, { type: 'text/csv' });
}

/** A resolved five-column profile: the rail card's `5 columnas` and the
 * step-4 summary's counts read from here, never from a hardcoded example. */
const PROFILE_FIVE_COLUMNS = {
  file_id: 42,
  schema: {
    columns: [
      { name: 'fecha', dtype: 'datetime64[ns]' },
      { name: 'sucursal', dtype: 'object' },
      { name: 'producto', dtype: 'object' },
      { name: 'unidades', dtype: 'int64' },
      { name: 'total', dtype: 'float64' },
    ],
  },
  stats: {},
  sample: [],
};

function getSheet(): HTMLElement {
  return screen.getByRole('region', { name: 'Análisis nuevo' });
}

function getDropzone(container: HTMLElement): HTMLElement {
  return container.querySelector('.d-wizard-dropzone') as HTMLElement;
}

function fireDrop(dropzone: HTMLElement, file = makeFile()) {
  fireEvent.drop(dropzone, { dataTransfer: { files: [file], types: ['Files'] } });
}

function primary(name: string): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

/** The suggestion list, scoped: the echo repeats the question once it is set. */
function suggestionsGroup(): HTMLElement {
  return screen.getByRole('group', { name: 'Preguntas sugeridas' });
}

function suggestionButton(question: string): HTMLButtonElement {
  return within(suggestionsGroup())
    .getByText(question)
    .closest('button') as HTMLButtonElement;
}

/** The first suggestion's question text, without assuming which one it is. */
function firstSuggestionQuestion(): string {
  const button = suggestionsGroup().querySelector('button') as HTMLButtonElement;
  return button.querySelector('.d-wizard-sug-q')?.textContent ?? '';
}

/** The free-text field, found the way a person does: through its label (S8). */
function ownInput(): HTMLInputElement {
  return screen.getByLabelText('O escribe la tuya') as HTMLInputElement;
}

function echoQuestion(): string | null {
  return document.querySelector('.d-wizard-echo-q')?.textContent ?? null;
}

async function goToUpload() {
  const rendered = renderWithProviders(<WizardOverlay />);
  fireEvent.click(primary('Empezar'));
  await waitFor(() =>
    expect(screen.getByRole('heading', { name: 'Sube tu archivo' })).toBeTruthy(),
  );
  return { ...rendered, dropzone: getDropzone(rendered.container) };
}

async function goToUploadWithPendingUpload() {
  const rendered = await goToUpload();
  await act(async () => {
    fireDrop(rendered.dropzone);
  });
  await waitFor(() => expect(uploadHarness.calls).toBe(1));
  await waitFor(() => expect(screen.getByText('Subiendo…')).toBeTruthy());
  expect(uploadHarness.signals[0].aborted).toBe(false);
  return rendered;
}

/** Drive a resolved upload all the way to the Question step. */
async function goToQuestion(fileName = 'data.csv') {
  uploadHarness.resolvedValue = { id: 42, sheets: undefined, row_count: 12480 };
  const rendered = renderWithProviders(<WizardOverlay />);
  fireEvent.click(primary('Empezar'));
  const dropzone = getDropzone(rendered.container);
  await act(async () => {
    fireDrop(dropzone, makeFile(fileName));
  });
  await waitFor(() =>
    expect(screen.getByRole('heading', { name: '¿Qué quieres saber?' })).toBeTruthy(),
  );
  return rendered;
}

beforeEach(() => {
  uploadHarness.signals.length = 0;
  uploadHarness.calls = 0;
  uploadHarness.resolvedValue = null;
  uploadHarness.deferred = null;
  uploadHarness.selectSheetResult = null;
  uploadHarness.profileCalls.length = 0;
  vi.mocked(writeWizardFlags).mockClear();
  uploadHarness.profile = null;
  uploadHarness.profileLoading = false;
  uploadHarness.profileError = false;
  uploadHarness.profileRefetch.mockClear();
  createSessionHarness.deferred = null;
  engagedAtCreateSessionStart.value = false;
  wizardRuntime.engaged = false;
  setEngagedMock.mockClear();
});

describe('WizardOverlay (the analysis sheet, direction A)', () => {
  it('renders step 1 with the rail, the body header and the plan', () => {
    renderWithProviders(<WizardOverlay />);

    // S14: a labeled region, never a dialog.
    expect(screen.getByRole('region', { name: 'Análisis nuevo' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();

    // S1: rail eyebrow.
    expect(screen.getAllByText('Análisis nuevo').length).toBeGreaterThan(0);
    // S4: the progress eyebrow.
    expect(screen.getByText('Paso 1 de 4')).toBeTruthy();
    // S5: h1 and lede.
    expect(screen.getByRole('heading', { name: 'Empieza con tus datos' })).toBeTruthy();
    expect(
      screen.getByText(
        'Datara analiza tus archivos conversando. Sube uno y pregúntale lo que quieras saber.',
      ),
    ).toBeTruthy();
    expect(primary('Empezar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Omitir' })).toBeTruthy();
    // S12: no `Atrás` on step 1.
    expect(screen.queryByRole('button', { name: 'Atrás' })).toBeNull();
  });

  it('renders the four rail steps with exactly one current (S2/S3)', () => {
    renderWithProviders(<WizardOverlay />);

    const steps = document.querySelectorAll('.d-wizard-step');
    expect(steps.length).toBe(4);
    expect([...steps].map((s) => s.getAttribute('data-state'))).toEqual([
      'current',
      'next',
      'next',
      'next',
    ]);
    expect(document.querySelectorAll('[aria-current="step"]').length).toBe(1);
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain(
      'Empieza',
    );

    // S2 copy for each row.
    expect(screen.getByText('Sube tu archivo', { selector: '.d-wizard-step-title' })).toBeTruthy();
    expect(screen.getByText('Qué quieres saber', { selector: '.d-wizard-step-title' })).toBeTruthy();
    expect(screen.getByText('Todo listo', { selector: '.d-wizard-step-title' })).toBeTruthy();
    expect(screen.getByText('Qué hace Datara')).toBeTruthy();
    expect(screen.getByText('Eligiendo pregunta')).toBeTruthy();
    expect(screen.getByText('Ir al chat', { selector: '.d-wizard-step-sub' })).toBeTruthy();
  });

  it('advances to step 2 on Empezar, engaging the latch (S15)', async () => {
    renderWithProviders(<WizardOverlay />);

    fireEvent.click(primary('Empezar'));

    expect(screen.getByRole('heading', { name: 'Sube tu archivo' })).toBeTruthy();
    expect(screen.getByText('Paso 2 de 4')).toBeTruthy();
    expect(setEngagedMock).toHaveBeenCalled();
  });

  it('moves focus to the step heading on every step change (S14)', async () => {
    renderWithProviders(<WizardOverlay />);

    fireEvent.click(primary('Empezar'));

    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Sube tu archivo' }),
    );
  });

  it('matches S6 on step 2: no primary, status and rail note, and a Cancelar action (S6/S12)', async () => {
    const { container } = renderWithProviders(<WizardOverlay />);
    fireEvent.click(primary('Empezar'));

    // No primary action on step 2: the upload advances by itself.
    expect(screen.queryByRole('button', { name: 'Empezar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ir al chat' })).toBeNull();
    // Footer status.
    expect(
      screen.getByText('Sin archivo todavía', { selector: '.d-wizard-status' }),
    ).toBeTruthy();
    // Empty rail note.
    expect(
      screen.getByText('El archivo aparece aquí apenas termine de subir.'),
    ).toBeTruthy();
    // Dropzone default copy.
    expect(
      screen.getByText('Arrastra un archivo aquí o haz clic para elegirlo'),
    ).toBeTruthy();

    await act(async () => {
      fireDrop(getDropzone(container));
    });

    // While uploading the dropzone says `Subiendo…` and `Cancelar` is offered.
    await waitFor(() => expect(screen.getByText('Subiendo…')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy();
  });

  it('goes back with Atrás (S12)', async () => {
    renderWithProviders(<WizardOverlay />);
    fireEvent.click(primary('Empezar'));

    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));

    expect(screen.getByRole('heading', { name: 'Empieza con tus datos' })).toBeTruthy();
    expect(screen.getByText('Paso 1 de 4')).toBeTruthy();
  });

  it('keeps a way forward on step 2 after Atrás with a file already uploaded (S6a)', async () => {
    await goToQuestion();

    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));

    // Step 2 again, but the file is already there: the upload will not fire by
    // itself a second time, so the footer must offer `Continuar` instead of the
    // empty status. Without it the sheet dead-ends with no primary at all.
    expect(screen.getByRole('heading', { name: 'Sube tu archivo' })).toBeTruthy();
    expect(
      screen.queryByText('Sin archivo todavía', { selector: '.d-wizard-status' }),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));

    expect(
      screen.getByRole('heading', { name: '¿Qué quieres saber?' }),
    ).toBeTruthy();
  });

  it('engages the latch when a file is dropped on step 2 (S15)', async () => {
    const { dropzone } = await goToUpload();

    // Reset both the spy and the store latch so the drop handler is the only
    // thing that can flip engagement. Production already engaged on step 1, but
    // this isolates the "or drops a file" clause.
    setEngagedMock.mockClear();
    wizardRuntime.engaged = false;

    await act(async () => {
      fireDrop(dropzone);
    });

    expect(setEngagedMock).toHaveBeenCalledTimes(1);
    // Discriminating assertion: at the moment the session-creation mutation is
    // invoked, the latch must already be engaged — i.e. setEngaged() ran BEFORE
    // the first await. Moving it after `await createSessionMut.mutateAsync(...)`
    // leaves this false and fails the test.
    expect(engagedAtCreateSessionStart.value).toBe(true);
  });

  it('aborts an in-flight upload when Omitir is pressed (S15)', async () => {
    await goToUploadWithPendingUpload();

    fireEvent.click(screen.getByRole('button', { name: 'Omitir' }));

    expect(uploadHarness.signals[0].aborted).toBe(true);
  });

  it('aborts an in-flight upload when Escape is pressed (S14)', async () => {
    await goToUploadWithPendingUpload();

    fireEvent.keyDown(getSheet(), { key: 'Escape' });

    expect(uploadHarness.signals[0].aborted).toBe(true);
  });

  it('aborts an in-flight upload when the sheet unmounts (S15)', async () => {
    const { unmount } = await goToUploadWithPendingUpload();

    unmount();

    expect(uploadHarness.signals[0].aborted).toBe(true);
  });

  it('aborts the in-flight upload on Atrás and ignores its late result (R4-001)', async () => {
    const rendered = await goToUpload();

    // A drop whose upload settles only when this test says so.
    let resolveUpload!: (value: {
      id: number;
      sheet_name?: string | null;
      row_count?: number | null;
    }) => void;
    uploadHarness.deferred = {
      promise: new Promise((resolve) => {
        resolveUpload = resolve;
      }),
    };

    await act(async () => {
      fireDrop(rendered.dropzone, makeFile('ventas.csv'));
    });
    await waitFor(() => expect(uploadHarness.calls).toBe(1));

    // Leaving step 2 abandons the upload it started: unmounting `UploadStep`
    // alone leaves the request running on a step the user has left.
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));

    expect(uploadHarness.signals[0].aborted).toBe(true);
    expect(
      screen.getByRole('heading', { name: 'Empieza con tus datos' }),
    ).toBeTruthy();

    // The upload resolves anyway — the abort reached it too late. Its result may
    // not drag the user forward from the step they chose.
    await act(async () => {
      resolveUpload({ id: 42, sheet_name: 'Ventas', row_count: 120 });
      await Promise.resolve();
    });

    expect(
      screen.getByRole('heading', { name: 'Empieza con tus datos' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: '¿Qué quieres saber?' }),
    ).toBeNull();

    rendered.unmount();
  });

  it('holds step 2 for a multi-sheet workbook until a sheet is picked (S15)', async () => {
    uploadHarness.resolvedValue = {
      id: 7,
      sheets: ['Enero', 'Febrero'],
      sheet_name: 'Enero',
      row_count: 90,
    };
    const rendered = renderWithProviders(<WizardOverlay />);
    fireEvent.click(primary('Empezar'));
    const dropzone = getDropzone(rendered.container);

    await act(async () => {
      fireDrop(dropzone, makeFile('anual.xlsx'));
    });

    // The first sheet must never win silently: the sheet stays on step 2 with
    // the picker on screen until the user chooses.
    await waitFor(() =>
      expect(screen.getByText('Este libro tiene 2 hojas')).toBeTruthy(),
    );
    expect(
      screen.getByRole('heading', { name: 'Sube tu archivo' }),
    ).toBeTruthy();

    uploadHarness.selectSheetResult = {
      file_id: 8,
      sheet_name: 'Febrero',
      row_count: 120,
    };
    fireEvent.change(screen.getByLabelText(/Hoja/), {
      target: { value: 'Febrero' },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Analizar esta hoja' }),
      );
    });

    // Picking advances, and it carries the chosen sheet's file id — the profile
    // is then read for 8, never for the upload's 7.
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: '¿Qué quieres saber?' }),
      ).toBeTruthy(),
    );
    expect(uploadHarness.profileCalls).toContain(8);
    expect(uploadHarness.profileCalls).not.toContain(7);
  });

  it('writes the skipped flag when the sheet is omitted (S15)', async () => {
    await goToUpload();

    fireEvent.click(screen.getByRole('button', { name: 'Omitir' }));

    expect(vi.mocked(writeWizardFlags)).toHaveBeenCalledWith({
      wizardSkipped: true,
    });
  });

  it('writes the completed flag when the sheet finishes (S15)', async () => {
    await goToQuestion();

    fireEvent.click(suggestionButton(firstSuggestionQuestion()));
    fireEvent.click(primary('Continuar'));
    fireEvent.click(primary('Ir al chat'));

    expect(vi.mocked(writeWizardFlags)).toHaveBeenCalledWith({
      wizardComplete: true,
    });
  });

  it('ignores a second drop while an upload is pending', async () => {
    const { dropzone } = await goToUploadWithPendingUpload();

    fireDrop(dropzone, makeFile('second.csv'));

    await waitFor(() => expect(uploadHarness.calls).toBe(1));
    expect(uploadHarness.signals.length).toBe(1);
  });

  it('still aborts an in-flight upload from the in-step Cancelar button (S6)', async () => {
    await goToUploadWithPendingUpload();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(uploadHarness.signals[0].aborted).toBe(true);
  });

  it('does not start the upload when the sheet is left during session creation', async () => {
    const rendered = await goToUpload();

    // Defer session creation so the sheet can be left while it is in flight.
    let resolveSession!: (v: { id: string }) => void;
    createSessionHarness.deferred = {
      promise: new Promise<{ id: string }>((resolve) => {
        resolveSession = resolve;
      }),
      resolve: (v) => resolveSession(v),
    };

    await act(async () => {
      fireDrop(rendered.dropzone);
    });

    // Leave the sheet while session creation is still pending.
    fireEvent.click(screen.getByRole('button', { name: 'Omitir' }));

    // Session creation now resolves late; the upload must NOT start.
    await act(async () => {
      createSessionHarness.deferred!.resolve({ id: 'ses-late' });
      await Promise.resolve();
    });

    expect(uploadHarness.calls).toBe(0);
    rendered.unmount();
  });

  it('renders an upload input whose accept list excludes .tab (F6)', async () => {
    const { container } = await goToUpload();

    const input = container.querySelector('input[type="file"]') as HTMLInputElement | null;

    expect(input).toBeTruthy();
    const accept = input?.getAttribute('accept') ?? '';
    expect(accept).not.toContain('.tab');
    expect(accept).toContain('.tsv');
  });

  it('fetches the profile for the uploaded file id once step 3 is reached (S15)', async () => {
    // A single-sheet result (no `sheets`) takes the direct path with the uploaded id.
    await goToQuestion();

    // Discriminating assertion: the id threaded through the upload must reach
    // useProfile. The profile provider only mounts once a file exists, so a
    // regression passing fileId={null} would make this list `[null]` and fail
    // both expectations.
    expect(uploadHarness.profileCalls).toContain(42);
    expect(uploadHarness.profileCalls).not.toContain(null);
  });

  it('names the uploaded file in the rail once step 3 is reached (S2)', async () => {
    await goToQuestion('ventas.csv');

    expect(
      screen.getByText('ventas.csv', { selector: '.d-wizard-step-sub' }),
    ).toBeTruthy();
    // The empty rail note is gone.
    expect(screen.queryByText('El archivo aparece aquí apenas termine de subir.')).toBeNull();
    // The rail's step-2 row is done, step 3 is current.
    const steps = document.querySelectorAll('.d-wizard-step');
    expect([...steps].map((s) => s.getAttribute('data-state'))).toEqual([
      'done',
      'done',
      'current',
      'next',
    ]);
  });

  it('keeps step 3 a single question and advances with Continuar (S4/S12)', async () => {
    await goToQuestion();

    // The primary starts disabled: nothing is chosen yet (S9).
    expect(primary('Continuar').disabled).toBe(true);

    fireEvent.click(suggestionButton('Resume este archivo'));

    // Selecting fills the single value: the rail reports it and the primary opens.
    expect(screen.getByText('Pregunta elegida')).toBeTruthy();
    expect(primary('Continuar').disabled).toBe(false);

    fireEvent.click(primary('Continuar'));

    expect(screen.getByRole('heading', { name: 'Todo listo' })).toBeTruthy();
    expect(screen.getByText('Paso 4 de 4')).toBeTruthy();
    expect(primary('Ir al chat')).toBeTruthy();
  });

  it('renders the free-text field and the echo only once a question exists (S8/S10)', async () => {
    await goToQuestion();

    // S8: the field is there, labelled and described, from the start.
    expect(ownInput().placeholder).toBe(
      'Ej.: ¿qué depósito tuvo más movimiento en marzo?',
    );
    expect(screen.getByText('O escribe la tuya')).toBeTruthy();
    expect(
      screen.getByText('Si escribes, se desmarca la sugerencia elegida.'),
    ).toBeTruthy();

    // S10: with nothing chosen the sheet does not claim a question.
    expect(document.querySelector('.d-wizard-echo')).toBeNull();
    expect(screen.queryByText('Se escribirá en tu chat')).toBeNull();

    fireEvent.change(ownInput(), { target: { value: 'mi propia pregunta' } });

    expect(screen.getByText('Se escribirá en tu chat')).toBeTruthy();
    expect(echoQuestion()).toBe('mi propia pregunta');
  });

  it('typing clears the pressed suggestion and writes the one value (S9)', async () => {
    await goToQuestion();

    fireEvent.click(suggestionButton('Resume este archivo'));
    expect(
      suggestionButton('Resume este archivo').getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.change(ownInput(), { target: { value: 'mi propia pregunta' } });

    // One value, no concatenation: typing unpresses the suggestion instead of
    // keeping a second hidden source.
    expect(suggestionsGroup().querySelectorAll('[aria-pressed="true"]').length).toBe(0);
    expect(primary('Continuar').disabled).toBe(false);
    expect(echoQuestion()).toBe('mi propia pregunta');
  });

  it('picking a suggestion clears whatever was typed (S9)', async () => {
    await goToQuestion();

    fireEvent.change(ownInput(), { target: { value: 'mi propia pregunta' } });
    expect(ownInput().value).toBe('mi propia pregunta');

    fireEvent.click(suggestionButton('Resume este archivo'));

    // The field carries only what the user wrote. A pick is told by the pressed
    // suggestion and by the echo; mirroring it in the field would print the same
    // sentence twice and leave the placeholder unreachable.
    expect(ownInput().value).toBe('');
    expect(ownInput().placeholder).toBe(
      'Ej.: ¿qué depósito tuvo más movimiento en marzo?',
    );
    expect(echoQuestion()).toBe('Resume este archivo');
    expect(
      suggestionButton('Resume este archivo').getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('keeps a typed question in the field after Atrás back to step 3 (S17)', async () => {
    await goToQuestion();
    // Exactly a suggestion's text, so any value-only reading of "picked" would
    // call this a pick the moment the step mounts again.
    const typed = firstSuggestionQuestion();

    fireEvent.change(ownInput(), { target: { value: typed } });
    fireEvent.click(primary('Continuar'));
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));

    // Step 3 mounted again: the field still shows what the user wrote, and the
    // suggestion it happens to equal is not pressed, because nobody pressed it.
    expect(ownInput().value).toBe(typed);
    expect(suggestionButton(typed).getAttribute('aria-pressed')).toBe('false');
    expect(echoQuestion()).toBe(typed);
  });

  it('blocks the advance again when the field is emptied (S9/S12)', async () => {
    await goToQuestion();

    fireEvent.change(ownInput(), { target: { value: 'mi propia pregunta' } });
    expect(primary('Continuar').disabled).toBe(false);

    fireEvent.change(ownInput(), { target: { value: '' } });

    // An empty field is no question: the rail goes back to choosing and the
    // primary closes, exactly as before anything was chosen.
    expect(primary('Continuar').disabled).toBe(true);
    expect(screen.getByText('Eligiendo pregunta')).toBeTruthy();
    expect(document.querySelector('.d-wizard-echo')).toBeNull();
  });

  it('replaces the rail note with a file card once a file exists (S13)', async () => {
    await goToQuestion('ventas.csv');

    expect(document.querySelector('.d-wizard-file-card')).toBeTruthy();
    expect(
      screen.queryByText('El archivo aparece aquí apenas termine de subir.'),
    ).toBeNull();
    expect(document.querySelector('.d-wizard-file-name')?.textContent).toBe(
      'ventas.csv',
    );
  });

  it('shows only the file name in the rail card while the profile loads (S13)', async () => {
    uploadHarness.profileLoading = true;
    await goToQuestion('ventas.csv');

    const card = document.querySelector('.d-wizard-file-card') as HTMLElement;
    expect(card.querySelector('.d-wizard-file-name')?.textContent).toBe('ventas.csv');
    // Nothing we do not have yet: no counts, and no `Perfil listo`.
    expect(card.querySelector('.d-wizard-file-meta')).toBeNull();
    expect(screen.queryByText('Perfil listo')).toBeNull();
  });

  it('fills the rail card with the real counts and Perfil listo once the profile resolves (S13)', async () => {
    uploadHarness.profile = PROFILE_FIVE_COLUMNS;
    await goToQuestion('ventas-2026-q1.xlsx');

    const card = document.querySelector('.d-wizard-file-card') as HTMLElement;
    expect(card.querySelector('.d-wizard-file-name')?.textContent).toBe(
      'ventas-2026-q1.xlsx',
    );
    expect(card.querySelector('.d-wizard-file-meta')?.textContent).toBe(
      '12.480 filas · 5 columnas',
    );
    expect(within(card).getByText('Perfil listo')).toBeTruthy();
  });

  it('summarizes the real file and the chosen question on step 4 (S11)', async () => {
    uploadHarness.profile = PROFILE_FIVE_COLUMNS;
    await goToQuestion('ventas-2026-q1.xlsx');

    const chosen = firstSuggestionQuestion();
    fireEvent.click(suggestionButton(chosen));
    fireEvent.click(primary('Continuar'));

    expect(screen.getByRole('heading', { name: 'Todo listo' })).toBeTruthy();
    expect(document.querySelector('.d-wizard-summary-file')?.textContent).toBe(
      'ventas-2026-q1.xlsx',
    );
    expect(document.querySelector('.d-wizard-summary-meta')?.textContent).toBe(
      '12.480 filas · 5 columnas',
    );
    expect(document.querySelector('.d-wizard-summary-q')?.textContent).toBe(chosen);
    // The step-4 placeholder note is gone: the summary is the real content.
    expect(screen.queryByText(/Puedes volver a abrir este asistente/)).toBeNull();
  });

  it('writes the typed question into the step-4 summary (S9/S11)', async () => {
    uploadHarness.profile = PROFILE_FIVE_COLUMNS;
    await goToQuestion('ventas.csv');

    fireEvent.change(ownInput(), { target: { value: 'mi propia pregunta' } });
    fireEvent.click(primary('Continuar'));

    expect(document.querySelector('.d-wizard-summary-q')?.textContent).toBe(
      'mi propia pregunta',
    );
  });

  it('shows the profile failure and a Reintentar action on the rail card (S18/S13)', async () => {
    uploadHarness.profileError = true;
    await goToQuestion('ventas.csv');

    const card = document.querySelector('.d-wizard-file-card') as HTMLElement;
    // The file name stays visible.
    expect(card.querySelector('.d-wizard-file-name')?.textContent).toBe(
      'ventas.csv',
    );
    // The failure line replaces the counts.
    expect(within(card).getByText('No pudimos leer el perfil')).toBeTruthy();
    expect(
      within(card).getByRole('button', { name: 'Reintentar' }),
    ).toBeTruthy();
    // Nothing invented: no counts and no `Perfil listo` while failed.
    expect(card.querySelector('.d-wizard-file-meta')).toBeNull();
    expect(within(card).queryByText('Perfil listo')).toBeNull();
  });

  it('shows the profile failure in the step-4 summary in place of the counts (S18/S11)', async () => {
    uploadHarness.profileError = true;
    await goToQuestion('ventas.csv');

    fireEvent.click(suggestionButton(firstSuggestionQuestion()));
    fireEvent.click(primary('Continuar'));

    expect(screen.getByRole('heading', { name: 'Todo listo' })).toBeTruthy();
    const summary = document.querySelector('.d-wizard-summary') as HTMLElement;
    expect(within(summary).getByText('No pudimos leer el perfil')).toBeTruthy();
    // The counts row is replaced, not accompanied.
    expect(summary.querySelector('.d-wizard-summary-meta')).toBeNull();
  });

  it('calls the profile refetch once when Reintentar is pressed (S18)', async () => {
    uploadHarness.profileError = true;
    await goToQuestion('ventas.csv');

    const card = document.querySelector('.d-wizard-file-card') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Reintentar' }));

    expect(uploadHarness.profileRefetch).toHaveBeenCalledTimes(1);
  });

  it('reads the profile for the file it names, never the previous file (S18)', async () => {
    uploadHarness.profile = PROFILE_FIVE_COLUMNS;
    const rendered = await goToQuestion('primero.csv');

    // The first file resolved: its counts are on the card.
    const firstCard = document.querySelector('.d-wizard-file-card') as HTMLElement;
    expect(firstCard.querySelector('.d-wizard-file-meta')?.textContent).toBe(
      '12.480 filas · 5 columnas',
    );

    // A second file in the same session, with a new id whose profile has not
    // resolved yet. Its card must show its own name and nothing from the first
    // file's profile: a stale provider would keep the old counts.
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    uploadHarness.profile = null;
    uploadHarness.resolvedValue = { id: 43, row_count: 300 };
    await act(async () => {
      fireDrop(getDropzone(rendered.container), makeFile('segundo.csv'));
    });
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: '¿Qué quieres saber?' }),
      ).toBeTruthy(),
    );

    const secondCard = document.querySelector('.d-wizard-file-card') as HTMLElement;
    expect(secondCard.querySelector('.d-wizard-file-name')?.textContent).toBe(
      'segundo.csv',
    );
    // No counts from the first file, and no `Perfil listo` for unresolved data.
    expect(secondCard.querySelector('.d-wizard-file-meta')).toBeNull();
    expect(secondCard.textContent).not.toContain('12.480');
    expect(within(secondCard).queryByText('Perfil listo')).toBeNull();
    // The query was re-read for the new id, not left on the first file's.
    expect(uploadHarness.profileCalls).toContain(42);
    expect(uploadHarness.profileCalls).toContain(43);
    expect(
      uploadHarness.profileCalls[uploadHarness.profileCalls.length - 1],
    ).toBe(43);
  });
});
