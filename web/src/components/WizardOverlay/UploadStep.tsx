import { useCallback, useState, type MutableRefObject } from 'react';
import { useDropzone } from 'react-dropzone';
import { useCreateSession } from '../../queries/useSessions';
import { useUploadFile } from '../../queries/useFiles';
import { useWizardStore } from '../../stores/useWizardStore';
import { SheetPicker } from '../SheetPicker';
import { UPLOAD_ACCEPT_MAP } from '../../lib/uploadFormats';

interface UploadStepProps {
  /**
   * Advance the sheet once the upload resolves (S6): step 2 has no primary
   * action, so this is the only way out of the step. It carries everything the
   * rail card and the step-4 summary need, so neither re-fetches or invents a
   * value (S11/S13).
   */
  onUploaded: (details: UploadedFileDetails) => void;
  /** Shared abort channel owned by the parent sheet. */
  abortRef: MutableRefObject<AbortController | null>;
}

/** Everything the sheet needs once an upload resolves. */
export interface UploadedFileDetails {
  sessionId: string;
  fileId: number;
  /** Rail subtitle for step 2: the chosen sheet name, else the file name. */
  label: string | null;
  /** Uploaded file name, from the browser `File` this step received. */
  fileName: string;
  /** Row count the upload response reported, or null when it did not. */
  rowCount: number | null;
}

/**
 * Step 2 body (S6): the dropzone with its three states and a `Cancelar` action
 * for the in-flight upload. The header, the rail note and the footer (status
 * `Sin archivo todavía`, no primary) live in `WizardOverlay`.
 */
export function UploadStep({ onUploaded, abortRef }: UploadStepProps) {
  const [createdSessionId, setCreatedSessionId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Set when the upload resolved to a multi-sheet workbook: the picker is
  // shown before advancing so the first sheet never silently wins (S15).
  const [pendingSheets, setPendingSheets] = useState<{
    fileId: number;
    sheets: string[];
    sheetName: string | null;
    fileName: string;
  } | null>(null);

  const createSessionMut = useCreateSession();
  const uploadFileMut = useUploadFile();
  const setEngaged = useWizardStore((s) => s.setEngaged);

  const isUploadPending = uploadFileMut.isPending || createSessionMut.isPending;

  const handleCancelUpload = useCallback(() => {
    abortRef.current?.abort();
  }, [abortRef]);

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      if (!acceptedFiles.length || isUploadPending) return;

      // Flip the engagement latch synchronously on drop, before the first await
      // (S15): setting it after the create-session await would leave the
      // un-engaged auto-close window open while session creation is in flight.
      setEngaged();

      const file = acceptedFiles[0];
      setUploadError(null);

      // Create the controller synchronously, before the first await, so an
      // Omitir / Escape / unmount during session creation still has something
      // to abort.
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        // Create session if not already created in this wizard run.
        let sessionId = createdSessionId;
        if (!sessionId) {
          try {
            const result = await createSessionMut.mutateAsync(undefined);
            if (controller.signal.aborted) return; // sheet left during creation
            sessionId = result.id;
            setCreatedSessionId(sessionId);
          } catch (err) {
            setUploadError(
              `No se pudo crear la sesión: ${err instanceof Error ? err.message : 'Error desconocido'}`,
            );
            return;
          }
        }

        // Upload file
        if (sessionId && !controller.signal.aborted) {
          try {
            const result = await uploadFileMut.mutateAsync({
              sessionId,
              file,
              signal: controller.signal,
            });

            if (result?.sheets && result.sheets.length > 1) {
              // Multi-sheet workbook: surface the picker before advancing.
              setPendingSheets({
                fileId: result.id,
                sheets: result.sheets,
                sheetName: result.sheet_name ?? null,
                fileName: file.name,
              });
            } else {
              // Success - move to the next step and let the rail name the sheet.
              onUploaded({
                sessionId,
                fileId: result.id,
                label: result.sheet_name ?? file.name,
                fileName: file.name,
                rowCount: result.row_count ?? null,
              });
            }
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') {
              // Upload cancelled - don't show error
              return;
            }
            setUploadError(
              `No se pudo subir el archivo: ${err instanceof Error ? err.message : 'Error desconocido'}`,
            );
          }
        }
      } finally {
        // Only clear if this is still the current controller (never clobber a newer one).
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [createdSessionId, createSessionMut, uploadFileMut, onUploaded, isUploadPending, abortRef, setEngaged]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    disabled: isUploadPending,
    accept: UPLOAD_ACCEPT_MAP,
    maxFiles: 1,
  });

  const uploadAborted = uploadFileMut.isError && uploadFileMut.error instanceof Error && 
    uploadFileMut.error.name === 'AbortError';

  const dropTitle = isUploadPending
    ? 'Subiendo…'
    : isDragActive
      ? 'Suéltalo aquí'
      : 'Arrastra un archivo aquí o haz clic para elegirlo';

  return (
    <>
      <div
        {...getRootProps({
          className: 'd-wizard-dropzone',
          'data-drag': isDragActive ? 'true' : undefined,
          'data-disabled': isUploadPending ? 'true' : undefined,
        })}
      >
        <input {...getInputProps()} />
        <span className="d-wizard-dropzone-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M12 16V4M7 9l5-5 5 5" />
            <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
        <span className="d-wizard-dropzone-title">{dropTitle}</span>
        <span className="d-wizard-dropzone-hint">CSV, XLSX, JSON o TSV</span>
      </div>

      {/* Cancel the in-flight upload (S6). */}
      {isUploadPending && (
        <div className="d-wizard-upload-row" role="status">
          <button
            type="button"
            className="d-btn d-btn-ghost"
            onClick={handleCancelUpload}
          >
            Cancelar
          </button>
        </div>
      )}

      {/* Upload error */}
      {uploadError && (
        <div role="alert" className="d-wizard-error">
          <p>{uploadError}</p>
          <button
            type="button"
            className="d-btn d-btn-secondary"
            onClick={() => setUploadError(null)}
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Cancelled upload message */}
      {uploadAborted && (
        <p className="d-wizard-status">Carga cancelada.</p>
      )}

      {/* Multi-sheet workbook: pick a sheet, then advance. */}
      {pendingSheets && (
        <SheetPicker
          fileId={pendingSheets.fileId}
          sheets={pendingSheets.sheets}
          currentSheet={pendingSheets.sheetName}
          onSelected={(result) => {
            const selectedFileId = result.file_id;
            // The browser `File` this step received, kept across the picker.
            const fileName = pendingSheets.fileName;
            setPendingSheets(null);
            if (createdSessionId) {
              onUploaded({
                sessionId: createdSessionId,
                fileId: selectedFileId,
                label: result.sheet_name,
                fileName,
                rowCount: result.row_count ?? null,
              });
            }
          }}
        />
      )}
    </>
  );
}
