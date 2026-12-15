import type { ReactNode } from "react";

/**
 * Decorative stroke icons for the profile console's index (T7b.1).
 *
 * Copied path-for-path from the approved board `design/perfil/04-tu-cuenta.html`;
 * they only ever inherit `currentColor`, so the active/danger item states colour
 * them without a second source. They are `aria-hidden`: the index button's own
 * label is the accessible name.
 */
export type ProfileSectionIconName =
  | "user"
  | "lock"
  | "devices"
  | "sliders"
  | "activity"
  | "bars"
  | "export"
  | "trash";

const PATHS: Record<ProfileSectionIconName, ReactNode> = {
  user: (
    <>
      <circle cx="10" cy="7" r="3.2" />
      <path d="M4 16c0-3.1 2.7-5 6-5s6 1.9 6 5" />
    </>
  ),
  lock: (
    <>
      <path d="M6 9V7a4 4 0 0 1 8 0v2" />
      <rect x="4" y="9" width="12" height="8" rx="2" />
    </>
  ),
  devices: (
    <>
      <rect x="2.5" y="4" width="15" height="9" rx="1.6" />
      <path d="M7 16h6M10 13v3" />
    </>
  ),
  sliders: <path d="M4 6h12M4 10h12M4 14h8" />,
  activity: <path d="M2 11h4l2-5 3 9 2-4h5" />,
  bars: <path d="M4 16V9M10 16V4M16 16v-4" />,
  export: (
    <>
      <path d="M10 3v9M7 9.5 10 12.5l3-3" />
      <path d="M4 14v2.5h12V14" />
    </>
  ),
  trash: <path d="M4 6h12M8 6V4h4v2M6 6l.7 11h6.6L14 6" />,
};

export function ProfileSectionIcon({ name }: { name: ProfileSectionIconName }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={17}
      height={17}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ flex: "none" }}
    >
      {PATHS[name]}
    </svg>
  );
}
