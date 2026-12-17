import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, act, waitFor } from '@testing-library/react';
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
  },
  profileCalls: [] as Array<number | null>,
}));

vi.mock('../queries/useFiles', async () => {
  const React = await import('react');
  return {
    useUploadFile: () => {
      const [isPending, setIsPending] = React.useState(false);
      const mutateAsync = React.useCallback((args: { signal?: AbortSignal }) => {
        if (args.signal) uploadHarness.signals.push(args.signal);
        uploadHarness.calls += 1;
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
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
    }),
    // QuestionStep calls useProfile once the sheet reaches the Question step.
    useProfile: (fileId: number | null) => {
      uploadHarness.profileCalls.push(fileId);
      return { data: null, isLoading: false, isError: false };
    },
  };
});

// Import after mocking
import { WizardOverlay } from '../components/WizardOverlay';

function makeFile(name = 'data.csv') {
  return new File(['a,b\n1,2'], name, { type: 'text/csv' });
}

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
  uploadHarness.resolvedValue = { id: 42, sheets: undefined };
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
  uploadHarness.profileCalls.length = 0;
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
    // useProfile. A regression passing fileId={null} would make this list
    // `[null]` and fail both expectations.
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

    fireEvent.click(screen.getByText('Summarize this dataset'));

    // Selecting fills the single value: the rail reports it and the primary opens.
    expect(screen.getByText('Pregunta elegida')).toBeTruthy();
    expect(primary('Continuar').disabled).toBe(false);

    fireEvent.click(primary('Continuar'));

    expect(screen.getByRole('heading', { name: 'Todo listo' })).toBeTruthy();
    expect(screen.getByText('Paso 4 de 4')).toBeTruthy();
    expect(primary('Ir al chat')).toBeTruthy();
  });
});
