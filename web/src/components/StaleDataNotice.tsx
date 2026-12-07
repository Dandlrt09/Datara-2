import { colors, radii, spacing, typography } from "../design/tokens";

export interface StaleDataNoticeProps {
  /** Re-runs the read that failed. */
  onRetry: () => void;
}

/**
 * F7-advisories (T7 / D2): the honest answer for a failed revalidation over
 * data that is already on screen.
 *
 * A failed FIRST read is an `ErrorCard`: there is nothing to show. A failed
 * REVALIDATION is a different answer: the screen already resolved once, so
 * replacing the result with an error card would throw away data the analyst can
 * still use. The old data stays and this one line says it is old, with the
 * retry. It also renders over an empty result, because "nothing here" and "we
 * could not check" are different answers and this marker is what tells them
 * apart.
 */
export function StaleDataNotice({ onRetry }: StaleDataNoticeProps) {
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        gap: spacing.md,
        margin: `${spacing.xl}px 0`,
        padding: `${spacing.md}px ${spacing.xl}px`,
        border: `1px solid ${colors.warning}`,
        borderRadius: radii.md,
        background: colors.warningSurface,
        color: colors.warningText,
        fontSize: typography.fontSize.sm,
      }}
    >
      <span style={{ flex: 1 }}>
        Sin actualizar: no se pudieron consultar datos nuevos.
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="d-btn d-btn-secondary d-btn-sm"
      >
        Reintentar
      </button>
    </div>
  );
}
