import { colors, spacing } from "../design/tokens";

export interface LoadingProps {
  /** Message shown while the data is on its way. Neutral Spanish, tuteo. */
  label: string;
}

/**
 * F7 (S3/D4): the single loading state for the in-session screens.
 *
 * Text only on purpose: no skeletons, no animation. It is announced as a
 * `status` region, so a slow query says "I am fetching" instead of rendering
 * a screen that looks empty.
 */
export function Loading({ label }: LoadingProps) {
  return (
    <p
      role="status"
      style={{
        margin: 0,
        padding: `${spacing.xxl}px 0`,
        color: colors.textMuted,
        fontSize: "0.9em",
      }}
    >
      {label}
    </p>
  );
}
