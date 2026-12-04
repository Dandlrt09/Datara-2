import type { ReactNode } from "react";

export interface SelectFrameProps {
  /**
   * Full-width mode: a stacked field (for example the privacy panel's session
   * select). Absent, the frame is inline — a control inside a row, minimum
   * width 170px, matching the board's `.file-row .select-wrap`.
   */
  fullWidth?: boolean;
  children: ReactNode;
}

/**
 * Shared frame for a cockpit `<select>`: positions the system chevron over the
 * control and owns the outer geometry. The chrome itself stays on `.d-select`,
 * because a class is the only place `:hover` and `:focus-visible` can live; a
 * wrapper class is what lets every surface share the same positioning instead
 * of solving it locally.
 */
export function SelectFrame({ fullWidth, children }: SelectFrameProps) {
  return (
    <span
      className={
        fullWidth ? "d-select-wrap" : "d-select-wrap d-select-wrap-inline"
      }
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
        className="d-select-chev"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </span>
  );
}
