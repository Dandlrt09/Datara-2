import { useEffect, useId, useRef, useState } from "react";
import { colors, radii, spacing, typography } from "../design/tokens";
import { usePreferences, formatCost } from "../lib/preferences";
import PlotlyChart from "./PlotlyChart";
import DataFrameTable from "./DataFrameTable";
import { ArtifactDialog } from "./ArtifactDialog";

interface ChatMessageProps {
  role: string;
  content: string;
  /** Exact Python the sandbox executed for this turn (assistant messages only). */
  code?: string | null;
  artifacts?: { kind: string; name: string; payload: unknown }[] | null;
  /** LLM token usage for this turn (assistant messages only; null for user
   * messages and rows persisted before usage capture existed). */
  tokensIn?: number | null;
  tokensOut?: number | null;
  costUsd?: number | null;
  /** Server id of this message; required for the user-edit affordance. */
  messageId?: number;
  /** Enables the inline "Editar" affordance. The parent passes it ONLY when a
   * turn can actually start (session present and not streaming). */
  onEdit?: (messageId: number, newText: string) => void;
  /** Enables the "Regenerar" affordance for assistant messages. The parent
   * owns which question is re-run (the last one) and passes this ONLY when a
   * turn can actually start. It takes no arguments on purpose. */
  onRegenerate?: () => void;
  /** True when later user questions exist: editing truncates their turns. */
  hasLaterMessages?: boolean;
  /** True for the live streaming message: when no text has arrived yet the
   * bubble shows the labelled live status instead of rendering blank. */
  liveStatus?: boolean;
}

type ArtifactItem = { kind: string; name: string; payload: unknown };

/**
 * Labeled live status for an assistant turn that has not produced text yet.
 * Rendered standalone before any turn output and inside the streaming bubble
 * once an artifact has arrived, so the bubble is never blank.
 */
export function StreamingStatus() {
  return (
    <p className="d-status" role="status" aria-live="polite">
      <span className="d-thinking" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      Respuesta en curso
    </p>
  );
}

/** Unwrap a table artifact payload, defaulting missing pieces to empty. */
function tableArtifactProps(payload: unknown) {
  const p = payload as {
    columns?: string[];
    rows?: unknown[][];
    total_rows?: number | null;
  };
  return {
    columns: p.columns ?? [],
    rows: p.rows ?? [],
    totalRows: p.total_rows ?? null,
  };
}

/**
 * The artifact body shared by the inline message card and the expanded dialog:
 * `onExpand` is present inline (it opens the dialog) and omitted once the
 * artifact already fills the dialog. One render path means the two can never
 * diverge.
 */
function ArtifactBody({
  artifact,
  onExpand,
}: {
  artifact: ArtifactItem;
  onExpand?: () => void;
}) {
  if (artifact.kind === "figure") {
    return (
      <PlotlyChart
        plotlyJson={artifact.payload as Record<string, unknown>}
        onExpand={onExpand}
      />
    );
  }
  if (artifact.kind === "text") {
    const p = artifact.payload as { text?: string };
    return (
      <pre
        style={{
          marginTop: spacing.md,
          padding: `${spacing.md}px ${spacing.lg}px`,
          background: colors.surfaceSubtle,
          border: `1px solid ${colors.borderLight}`,
          borderRadius: radii.md,
          whiteSpace: "pre-wrap",
          fontFamily: "inherit",
          fontSize: typography.fontSize.sm,
          overflowX: "auto",
        }}
      >
        {p.text ?? ""}
      </pre>
    );
  }
  if (artifact.kind === "table") {
    return <DataFrameTable {...tableArtifactProps(artifact.payload)} onExpand={onExpand} />;
  }
  return null;
}

/** Group an integer with Spanish-style dot thousands separators (1234567 →
 * "1.234.567"). Regex-based so the output is identical across runtimes,
 * independent of their ICU data. */
function formatThousands(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

type CopyState = "idle" | "copied" | "error";

/** Code block for the assistant's executed Python: a header row (language
 * label + copy button) above a monospace <pre><code> surface. Long lines
 * scroll horizontally; whitespace is preserved verbatim.
 *
 * The code panel starts collapsed (S9): the header stays visible with a real
 * toggle button carrying `aria-expanded`/`aria-controls`, and the panel is
 * hidden with the `hidden` attribute so a collapsed block is not reachable by
 * a screen reader. The copy button keeps its idle/copied/error states. */
function CodeBlock({ code }: { code: string }) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const [isOpen, setIsOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelId = useId();

  // Clear the pending feedback timer on unmount so a stale timeout never
  // touches state after the message is gone.
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
    } catch {
      // Clipboard can fail (permission denied, insecure context): surface a
      // brief error state instead of a false "Copiado".
      setCopyState("error");
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopyState("idle"), 2000);
  };

  return (
    <div
      style={{
        marginTop: spacing.md,
        borderRadius: radii.lg,
        overflow: "hidden",
        border: `1px solid ${colors.codeBorder}`,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          background: colors.codeHeaderSurface,
          padding: `${spacing.sm}px ${spacing.lg}px`,
        }}
      >
        <span
          style={{
            color: colors.codeHeaderText,
            fontSize: typography.fontSize.xs,
            fontFamily: typography.fontMono,
          }}
        >
          Python
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: spacing.sm }}>
          <button
            type="button"
            onClick={() => setIsOpen((open) => !open)}
            aria-expanded={isOpen}
            aria-controls={panelId}
            style={{
              background: colors.codeButtonSurface,
              color: colors.codeButtonText,
              border: "none",
              borderRadius: radii.sm,
              cursor: "pointer",
              fontSize: typography.fontSize.xs,
              padding: `${spacing.xs}px ${spacing.md}px`,
            }}
          >
            {isOpen ? "Ocultar código" : "Ver código"}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            style={{
              background:
                copyState === "error"
                  ? colors.codeButtonSurfaceError
                  : colors.codeButtonSurface,
              color: colors.codeButtonText,
              border: "none",
              borderRadius: radii.sm,
              cursor: "pointer",
              fontSize: typography.fontSize.xs,
              padding: `${spacing.xs}px ${spacing.md}px`,
            }}
            title={
              copyState === "error"
                ? "No se pudo copiar el código al portapapeles"
                : undefined
            }
          >
            {copyState === "copied" ? "Copiado" : copyState === "error" ? "Error" : "Copiar"}
          </button>
        </span>
      </div>
      <pre
        id={panelId}
        hidden={!isOpen}
        style={{
          margin: 0,
          padding: `${spacing.lg}px ${spacing.xl}px`,
          background: colors.codeSurface,
          color: colors.codeText,
          overflowX: "auto",
          whiteSpace: "pre",
        }}
      >
        <code
          style={{
            fontFamily: typography.fontMono,
            fontSize: typography.fontSize.sm,
          }}
        >
          {code}
        </code>
      </pre>
    </div>
  );
}

/** Render **bold** pairs from model output as real <strong> elements.
 * The prompt forbids Markdown, but flash models leak `**` anyway and the
 * raw asterisks read as noise. Pairs become bold; unmatched `**` stay. */
function renderBold(text: string) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return parts.map((part, i) =>
    i % 2 === 1 ? <strong key={i}>{part}</strong> : part,
  );
}

export default function ChatMessage({
  role,
  content,
  code,
  artifacts,
  tokensIn,
  tokensOut,
  costUsd,
  messageId,
  onEdit,
  onRegenerate,
  hasLaterMessages,
  liveStatus,
}: ChatMessageProps) {
  const isUser = role === "user";
  const { currencySymbol } = usePreferences();
  // Regenerate is an assistant-only affordance, parent-gated exactly like
  // onEdit: without onRegenerate (not the last answer, or a turn is already
  // streaming) nothing renders.
  const canRegenerate = !isUser && onRegenerate != null;
  // Inline edit state for user questions. Availability is controlled by the
  // parent: without onEdit (e.g. while a turn streams) no Edit affordance is
  // rendered at all.
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  // Index of the artifact currently open in the full-width dialog. Only table
  // and figure artifacts get an Expandir control, so only they can open here.
  const [expandedArtifact, setExpandedArtifact] = useState<number | null>(null);
  const canEdit = isUser && onEdit != null && messageId != null;
  const trimmedDraft = draft.trim();
  // Saving requires a non-empty question that actually changed.
  const canSave = trimmedDraft.length > 0 && trimmedDraft !== content.trim();

  const startEditing = () => {
    setDraft(content);
    setIsEditing(true);
  };

  const cancelEditing = () => {
    setDraft(content);
    setIsEditing(false);
  };

  const saveEditing = () => {
    if (onEdit == null || messageId == null || !canSave) return;
    onEdit(messageId, trimmedDraft);
    setIsEditing(false);
  };

  const handleEditKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancelEditing();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      // Plain Enter inserts a newline (multi-line questions); Ctrl/Cmd+Enter
      // submits, mirroring the rename editor's explicit-save pattern.
      e.preventDefault();
      saveEditing();
    }
  };
  // Usage meta line (assistant turns only): total tokens plus the estimated
  // cost when one was computed. User messages and pre-usage rows (null
  // tokens) render nothing at all. A row WITH tokens but a null cost means
  // the model has no price entry — show "costo no disponible" instead of a
  // guessed number.
  const showTokenMeta = !isUser && (tokensIn != null || tokensOut != null);
  const tokenMeta = showTokenMeta
    ? [
        `${formatThousands((tokensIn ?? 0) + (tokensOut ?? 0))} tokens`,
        costUsd == null
          ? "costo no disponible"
          : costUsd > 0
            ? formatCost(costUsd, currencySymbol)
            : null,
      ]
        .filter((part): part is string => part !== null)
        .join(" · ")
    : null;

  const expandedArt =
    expandedArtifact !== null && artifacts ? artifacts[expandedArtifact] : null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: isUser ? "flex-end" : "flex-start",
        marginBottom: spacing.xxl,
      }}
    >
      <div
        style={{
          maxWidth: "80%",
          background: isUser ? colors.accent : colors.surfaceBubble,
          color: isUser ? colors.onAccent : colors.textPrimary,
          borderRadius: radii.xl,
          padding: `${spacing.xl}px ${spacing.xxl}px`,
        }}
      >
        {canEdit && isEditing ? (
          <div>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleEditKeyDown}
              autoFocus
              aria-label="Editar pregunta"
              style={{
                width: "100%",
                boxSizing: "border-box",
                minHeight: 60,
                padding: spacing.md,
                background: colors.onAccent,
                color: colors.textPrimary,
                border: `1px solid ${colors.borderLight}`,
                borderRadius: radii.md,
                fontFamily: "inherit",
                fontSize: "inherit",
                resize: "vertical",
              }}
            />
            {hasLaterMessages && (
              <p
                style={{
                  margin: `${spacing.sm}px 0 0`,
                  color: colors.warningText,
                  fontSize: typography.fontSize.xs,
                }}
              >
                Se van a eliminar las preguntas y respuestas posteriores a esta.
              </p>
            )}
            <div style={{ display: "flex", gap: spacing.sm, marginTop: spacing.sm }}>
              <button
                onClick={saveEditing}
                disabled={!canSave}
                style={{
                  background: colors.surfaceSubtle,
                  color: colors.textPrimary,
                  border: `1px solid ${colors.borderLight}`,
                  borderRadius: radii.sm,
                  padding: `${spacing.xs}px ${spacing.md}px`,
                  cursor: canSave ? "pointer" : "default",
                  fontSize: typography.fontSize.xs,
                }}
              >
                Guardar
              </button>
              <button
                onClick={cancelEditing}
                style={{
                  background: colors.surfaceSubtle,
                  color: colors.textPrimary,
                  border: `1px solid ${colors.borderLight}`,
                  borderRadius: radii.sm,
                  padding: `${spacing.xs}px ${spacing.md}px`,
                  cursor: "pointer",
                  fontSize: typography.fontSize.xs,
                }}
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : liveStatus && content.length === 0 ? (
          <StreamingStatus />
        ) : (
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{renderBold(content)}</p>
        )}
        {canEdit && !isEditing && (
          <button
            onClick={startEditing}
            style={{
              marginTop: spacing.sm,
              background: "transparent",
              border: "none",
              padding: 0,
              cursor: "pointer",
              color: colors.onAccent,
              opacity: 0.85,
              fontSize: typography.fontSize.xs,
              textDecoration: "underline",
            }}
          >
            Editar
          </button>
        )}
        {tokenMeta !== null && (
          <p
            style={{
              margin: `${spacing.sm}px 0 0`,
              color: colors.textMuted,
              fontSize: typography.fontSize.xs,
            }}
          >
            {tokenMeta}
          </p>
        )}
        {/* Executed Python, only for assistant messages with a non-empty
            payload; whitespace-only column values render nothing. */}
        {!isUser && typeof code === "string" && code.trim().length > 0 && (
          <CodeBlock code={code} />
        )}
        {artifacts?.map((art, i) => (
          <ArtifactBody
            key={i}
            artifact={art}
            onExpand={() => setExpandedArtifact(i)}
          />
        ))}
      </div>
      {/* Expanded artifact dialog: the table or chart leaves the 760px column
          and takes the full width of the content area, over a plain scrim.
          It renders the real artifact component, so the genuine Descargar
          action stays inside the dialog too. The dialog title is the
          artifact's own name (S10); nothing is invented. */}
      {expandedArt && (
        <ArtifactDialog
          title={expandedArt.name ?? ""}
          kind={expandedArt.kind === "figure" ? "figure" : "table"}
          onClose={() => setExpandedArtifact(null)}
        >
          <ArtifactBody artifact={expandedArt} />
        </ArtifactDialog>
      )}
      {/* Regenerate lives BELOW the bubble, outside the styled surface, so the
          bubble stays pure content. Assistant-only and parent-gated. */}
      {canRegenerate && (
        <button
          onClick={onRegenerate}
          title="Volver a generar la respuesta"
          aria-label="Volver a generar la respuesta"
          style={{
            marginTop: spacing.sm,
            background: "transparent",
            border: "none",
            padding: 0,
            cursor: "pointer",
            color: colors.textMuted,
            fontSize: typography.fontSize.xs,
            textDecoration: "underline",
          }}
        >
          Regenerar
        </button>
      )}
    </div>
  );
}
