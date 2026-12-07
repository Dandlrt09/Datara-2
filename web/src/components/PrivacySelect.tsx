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
import { SelectFrame } from "./SelectFrame";
import { ExposureMeter } from "./ExposureMeter";

/**
 * Opt-in skin for the privacy selects. Absent, the components render the
 * historical bare `<select>` (no wrapper, no chevron, no inline style), which
 * is what the legacy light screens still consume. Only surfaces that have
 * already adopted Dark Cockpit pass `"cockpit"`.
 */
export type PrivacySelectVariant = "cockpit";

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
    return <SelectFrame fullWidth>{select}</SelectFrame>;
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
  meter,
}: {
  fileId: number;
  sessionId: string | null;
  filename: string;
  disabled?: boolean;
  variant?: PrivacySelectVariant;
  /** Opt-in: render the exposure meter as the select's prefix, fused at 4px.
   * The privacy panel's own rows keep the bare cockpit frame. */
  meter?: boolean;
}) {
  const privacy = useSessionPrivacy(sessionId);
  const update = useUpdateFilePrivacy();
  const entry = privacy.data?.files.find((f) => f.file_id === fileId);
  const value = entry?.privacy_level ?? INHERIT_LEVEL;
  // The meter shows the EFFECTIVE level: a row that inherits reads its
  // session's level, not the literal "inherit" option.
  const effectiveLevel = entry?.effective_level as PrivacyLevel | undefined;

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
    const frame = <SelectFrame>{select}</SelectFrame>;
    if (!meter) return frame;
    return (
      <span className="d-privacy-lane">
        {effectiveLevel && <ExposureMeter level={effectiveLevel} />}
        {frame}
      </span>
    );
  }
  return select;
}
