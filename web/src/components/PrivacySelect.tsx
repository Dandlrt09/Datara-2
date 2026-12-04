import type { ReactNode } from "react";
import {
  INHERIT_LEVEL,
  INHERIT_LEVEL_LABEL,
  PRIVACY_LEVELS,
  PRIVACY_LEVEL_LABELS,
} from "../lib/privacy";
import type { PrivacyLevel } from "../lib/privacy";
import {
  useSessionPrivacy,
  useUpdateFilePrivacy,
} from "../queries/usePrivacy";
import { palette, space } from "../design/tokens";

/**
 * Opt-in skin for the privacy selects. Absent, the components render the
 * historical bare `<select>` (no wrapper, no chevron, no inline style), which
 * is what the legacy light screens still consume. Only surfaces that have
 * already adopted Dark Cockpit pass `"cockpit"`.
 */
export type PrivacySelectVariant = "cockpit";

/**
 * Dark Cockpit select shell: positions the system chevron over the control.
 * The control's own chrome (including its `:hover` and focus border) comes
 * from the `.d-select` class, because a class is the only place a pseudo-class
 * can live.
 */
function CockpitSelectFrame({
  fullWidth,
  children,
}: {
  fullWidth?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      style={{
        position: "relative",
        display: fullWidth ? "block" : "inline-block",
        width: fullWidth ? "100%" : undefined,
        minWidth: fullWidth ? undefined : 170,
      }}
    >
      {children}
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{
          position: "absolute",
          right: space.md,
          top: "50%",
          width: 16,
          height: 16,
          marginTop: -8,
          pointerEvents: "none",
          color: palette.inkDim,
        }}
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </span>
  );
}

/** Select over the four levels. Used by the session control (no inherit). */
export function PrivacyLevelSelect({
  value,
  onChange,
  disabled,
  label,
  variant,
}: {
  value: PrivacyLevel;
  onChange: (level: PrivacyLevel) => void;
  disabled?: boolean;
  label: string;
  variant?: PrivacySelectVariant;
}) {
  const select = (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as PrivacyLevel)}
      className={variant === "cockpit" ? "d-select" : undefined}
    >
      {PRIVACY_LEVELS.map((level) => (
        <option key={level} value={level}>
          {PRIVACY_LEVEL_LABELS[level]}
        </option>
      ))}
    </select>
  );
  if (variant === "cockpit") {
    return <CockpitSelectFrame fullWidth>{select}</CockpitSelectFrame>;
  }
  return select;
}

/**
 * Per-file override. `null` means the file inherits its session's level; the
 * row reads its own entry from the session privacy query (shared cache) to
 * show the current value.
 */
export function FilePrivacySelect({
  fileId,
  sessionId,
  filename,
  disabled,
  variant,
}: {
  fileId: number;
  sessionId: string | null;
  filename: string;
  disabled?: boolean;
  variant?: PrivacySelectVariant;
}) {
  const privacy = useSessionPrivacy(sessionId);
  const update = useUpdateFilePrivacy();
  const entry = privacy.data?.files.find((f) => f.file_id === fileId);
  const value = entry?.privacy_level ?? INHERIT_LEVEL;

  const select = (
    <select
      aria-label={`Privacidad de ${filename}`}
      value={value}
      disabled={disabled || privacy.isLoading || update.isPending}
      onChange={(e) => {
        const raw = e.target.value;
        update.mutate({
          fileId,
          privacyLevel: raw === INHERIT_LEVEL ? null : (raw as PrivacyLevel),
        });
      }}
      className={variant === "cockpit" ? "d-select" : undefined}
    >
      <option value={INHERIT_LEVEL}>{INHERIT_LEVEL_LABEL}</option>
      {PRIVACY_LEVELS.map((level) => (
        <option key={level} value={level}>
          {PRIVACY_LEVEL_LABELS[level]}
        </option>
      ))}
    </select>
  );
  if (variant === "cockpit") {
    return <CockpitSelectFrame>{select}</CockpitSelectFrame>;
  }
  return select;
}
