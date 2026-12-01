import type { ReactNode } from "react";
import { colors, radii, spacing } from "../design/tokens";

export interface EmptyStateProps {
  /** Headline: what is empty. Neutral Spanish, tuteo. */
  title: string;
  /** Optional second line: what the user can do about it. */
  message?: string;
  /** Optional action label; rendered only together with `onAction`. */
  actionLabel?: string;
  /** Optional action handler. */
  onAction?: () => void;
  /** Optional richer content (a form, a link, a list of steps). */
  children?: ReactNode;
}

/**
 * F7 (S3): the single empty state for the in-session screens.
 *
 * It renders only when a query succeeded and the result is legitimately
 * empty. A failed query renders an `ErrorCard`, never this: telling someone
 * "there is nothing here" when the truth is "the query failed" is the defect
 * this front exists to remove (D3).
 */
export function EmptyState({
  title,
  message,
  actionLabel,
  onAction,
  children,
}: EmptyStateProps) {
  return (
    <div
      style={{
        border: `1px dashed ${colors.borderLight}`,
        borderRadius: radii.lg,
        padding: spacing.xxl + spacing.md,
        textAlign: "center",
      }}
    >
      <p style={{ margin: 0, color: colors.textPrimary, fontWeight: 600 }}>
        {title}
      </p>
      {message && (
        <p style={{ margin: `${spacing.md}px 0 0`, color: colors.textMuted }}>
          {message}
        </p>
      )}
      {children}
      {actionLabel && onAction && (
        <p style={{ margin: `${spacing.xl}px 0 0` }}>
          <button
            type="button"
            onClick={onAction}
            style={{ padding: "6px 16px" }}
          >
            {actionLabel}
          </button>
        </p>
      )}
    </div>
  );
}
